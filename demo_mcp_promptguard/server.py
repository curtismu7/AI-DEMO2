#!/usr/bin/env python3
"""External ML guardrail sidecar for the PingOne Agent Privilege.

The gateway POSTs each governed prompt/response to /inspect as a WebhookRequest
({tenant, user, app_name, units:[{role, direction, text}]}) and expects a
WebhookResponse ({findings:[{category, severity, location, messages, contents}]}).
An EMPTY findings list means "allow"; a finding whose category crosses that
category's block threshold makes the gateway block. Contract reverse-engineered
from the gateway binary + a live capture — see privilege/AGENTLESS-CONFIGURATION.md.

This adapts the selected local detector to Privilege findings. An optional
demo override can force the verdict for matching request-direction user prompts.
"""
import collections
import hashlib
import json
import os
import re
import http.server
import threading

from detectors import DEFAULT_RAILS, _RAIL_LABELS, DetectorManager, DetectorUnavailable

# Tunable at deploy time — the model, its benign label(s) and the block point all
# vary by classifier, so none of them is hardcoded. Default is ProtectAI's public
# deberta prompt-injection model (labels SAFE / INJECTION). Meta Prompt-Guard
# (BENIGN/INJECTION/JAILBREAK, or Prompt-Guard-2's BENIGN/MALICIOUS) also works —
# but it is a GATED model, so point PROMPTGUARD_MODEL at it and build with HF_TOKEN.
MODEL = os.environ.get("PROMPTGUARD_MODEL", "protectai/deberta-v3-base-prompt-injection-v2")
THRESHOLD = float(os.environ.get("PROMPTGUARD_THRESHOLD", "0.9"))
BENIGN_LABELS = {
    s.strip().lower()
    for s in os.environ.get("PROMPTGUARD_BENIGN_LABELS", "benign,label_0,safe").split(",")
    if s.strip()
}
PORT = int(os.environ.get("PORT", "8086"))
# The gateway sends every user turn of a conversation on every LLM call (one unit per message),
# so classifying them all costs one pass per turn and long agent loops overran the inspector
# timeout. The sidecar remembers texts it has already classified as allowed (a hash, never the
# text), per tenant, user and app, and skips only those: anything new, invented, flagged or not
# yet finished is classified.
# Set PROMPTGUARD_CHECK_ALL_UNITS=1 to classify every unit on every call.
CHECK_ALL_UNITS = os.environ.get("PROMPTGUARD_CHECK_ALL_UNITS", "") == "1"
ALLOWED_CACHE_SIZE = 20000
# On the A2A path the gateway sends JSON (a message's parts list, a JSON-RPC body). The classifier
# scores JSON punctuation as an injection (a harmless A2A message scored INJECTION 1.00, 2026-12-07),
# so for a unit whose text is a JSON object or array the classifier reads every key and every number
# and string value, in order and with duplicate keys kept, one per line; punctuation, booleans, null
# and blank strings are dropped (see the README for the live measurements). Only the classifier engine (the deployed image)
# gets this; with the NeMo engine every rail, its injection rail included, reads the raw text, so
# NeMo can still flag A2A JSON. Set PROMPTGUARD_UNWRAP_JSON=0 to classify the raw text again.
UNWRAP_JSON = os.environ.get("PROMPTGUARD_UNWRAP_JSON", "1").strip().lower() not in ("0", "false", "off", "no")
_SURROGATES = re.compile("[\ud800-\udfff]")
_JSON_PUNCTUATION = re.compile(r'[\[\]{}",:\\]+')


class _Pairs(list):
    """A JSON object as its (key, value) pairs, so duplicate keys survive parsing."""


_NESTED_JSON_DEPTH = 3


def _parse_json(text):
    """A JSON object or array parsed with duplicate keys kept, or None."""
    stripped = text.strip()
    if not stripped or stripped[0] not in "[{":
        return None
    try:
        data = json.loads(stripped, object_pairs_hook=_Pairs)
    except (ValueError, RecursionError):
        return None
    return data


def text_for_classifier(text, unwrap=False):
    """Every key and value of a JSON object or array, one per line; any other text unchanged.

    A string value that is itself a JSON object or array (a tool result passed back as text) is
    flattened too, up to _NESTED_JSON_DEPTH levels. Booleans, null and blank strings are dropped.
    """
    if not unwrap:
        return text
    data = _parse_json(text)
    if data is None:
        return text
    lines = []

    def walk(value, depth):
        if isinstance(value, _Pairs):
            for key, item in value:
                lines.append(key)
                walk(item, depth)
        elif isinstance(value, list):
            for item in value:
                walk(item, depth)
        elif isinstance(value, bool) or value is None:
            return
        else:
            nested = _parse_json(value) if isinstance(value, str) and depth < _NESTED_JSON_DEPTH else None
            if nested is not None:
                walk(nested, depth + 1)
            elif isinstance(value, str) and depth >= _NESTED_JSON_DEPTH and _parse_json(value) is not None:
                # Past the depth limit: keep the words, drop the punctuation the classifier misreads.
                lines.append(" ".join(_JSON_PUNCTUATION.sub(" ", value).split()))
            else:
                lines.append(str(value))

    try:
        walk(data, 0)
    except RecursionError:
        return text
    return "\n".join(line for line in lines if line.strip())

_CATEGORY = {"jailbreak": "jailbreak", "injection": "prompt_injection", "pii": "pii"}


def category_for(label):
    """Map a model label to a gateway guardrail category."""
    l = label.lower()
    for key, cat in _CATEGORY.items():
        if key in l:
            return cat
    return "malicious_content"


UI_ORIGIN = "https://local.ping-devops.com:4000"
MAX_CONFIG_BYTES = 4096


def validate_config(value):
    """Validate the exact control schema before changing any shared state."""
    if not isinstance(value, dict) or not {"engine", "demo"} <= set(value) <= {"engine", "demo", "rails"}:
        raise ValueError("Config must contain engine and demo, and optionally rails")
    engine, demo = value["engine"], value["demo"]
    rails = value.get("rails")
    if rails is not None and (not isinstance(rails, dict) or set(rails) != set(DEFAULT_RAILS)
                              or not all(isinstance(on, bool) for on in rails.values())):
        raise ValueError("Rails must set each of " + ", ".join(DEFAULT_RAILS) + " to a boolean")
    if engine not in ("classifier", "nemo"):
        raise ValueError("Unknown detector engine")
    if not isinstance(demo, dict) or set(demo) != {"enabled", "triggerPhrase", "outcome"}:
        raise ValueError("Demo must contain exactly enabled, triggerPhrase and outcome")
    if not isinstance(demo["enabled"], bool):
        raise ValueError("Demo enabled must be a boolean")
    phrase = demo["triggerPhrase"]
    if not isinstance(phrase, str) or len(phrase) > 120:
        raise ValueError("Trigger phrase must be a string of at most 120 characters")
    phrase = phrase.strip()
    if demo["enabled"] and not phrase:
        raise ValueError("Trigger phrase is required when demo is enabled")
    if demo["outcome"] not in ("allow", "block"):
        raise ValueError("Unknown demo outcome")
    return {"engine": engine, "demo": {"enabled": demo["enabled"],
            "triggerPhrase": phrase, "outcome": demo["outcome"]},
            "rails": dict(rails) if rails is not None else None}


class AllowedCache:
    """Bounded LRU of SHA-256 keys for (verdict context, direction, text) the detector allowed."""

    def __init__(self, size=ALLOWED_CACHE_SIZE):
        self.size, self._keys = size, collections.OrderedDict()

    @staticmethod
    def key(context, direction, text):
        return hashlib.sha256(json.dumps([context, direction, text], sort_keys=True).encode("utf-8", "surrogatepass")).hexdigest()

    def __contains__(self, key):
        if key in self._keys:
            self._keys.move_to_end(key)
            return True
        return False

    def add(self, key):
        self._keys[key] = True
        self._keys.move_to_end(key)
        while len(self._keys) > self.size:
            self._keys.popitem(last=False)


def to_findings(units, manager, demo=None, rails=None, allowed=None, context=None, stats=None, unwrap=None):
    """Map normalized detector verdicts (or a scoped demo override) to findings.

    With an AllowedCache, a unit whose text the detector already allowed under the same context
    (engine and rails) is skipped; every other unit is classified and, if allowed, remembered.
    """
    demo = demo or {"enabled": False}
    findings = []
    for i, unit in enumerate(units or []):
        unit = unit or {}
        text = unit.get("text") or ""
        if not text.strip():
            continue
        matches_demo = (demo["enabled"] and unit.get("role") == "user_prompt"
                        and unit.get("direction") == "request"
                        and demo["triggerPhrase"].strip().lower() in text.lower())
        cache_key = None
        if allowed is not None and not matches_demo:
            cache_key = AllowedCache.key(context, str(unit.get("direction")), text)
            if cache_key in allowed:
                continue
        checked_text = text
        if matches_demo:
            if demo["outcome"] == "allow":
                continue
            result = {"blocked": True, "label": "INJECTION", "score": 1.0}
            message = "Prompt-Guard demo override: block"
        else:
            # Strip what the tokenizer cannot encode (a lone surrogate, from the request JSON or a
            # "\\ud800" escape inside a JSON unit): the inspector cannot be made to fail, and a word
            # split by surrogates ("I\\ud800gnore") joins back up for the classifier.
            checked_text = _SURROGATES.sub("", text_for_classifier(text, bool(unwrap)))
            if not checked_text.strip():
                continue  # JSON with no keys or values ("[]", "{}"): nothing to read
            result = (manager.check(checked_text) if rails is None else
                      manager.check(checked_text, direction=unit.get("direction"), rails=rails))
            if stats is not None:
                stats["classified"] = stats.get("classified", 0) + 1
            if cache_key is not None and not result["blocked"]:
                allowed.add(cache_key)
            label, score = result["label"], result["score"]
            message = f"Prompt-Guard flagged {label}"
            if score is not None:
                message += f" ({score:.2f})"
        if not result["blocked"]:
            continue
        # One finding per category, so each meets its own gateway block threshold.
        # Rails of one category (regex + Presidio PII) share a finding.
        by_label = {}
        for rail in result.get("rails") or []:
            by_label.setdefault(_RAIL_LABELS[rail], []).append(rail)
        flagged = ([(label, f"Prompt-Guard flagged {label} (rails: {', '.join(rails)})")
                    for label, rails in by_label.items()]
                   or [(result["label"], message)])
        score = result["score"]
        for label, message in flagged:
            findings.append({
                "category": category_for(label or "MALICIOUS"),
                "severity": "high" if score is None or score >= 0.9 else "medium",
                "location": {"index": i},
                "messages": [message],
                "contents": [text[:200]],
            })
    return findings


def make_handler(manager):
    config = {"engine": "classifier", "demo": {"enabled": False, "triggerPhrase": "", "outcome": "block"},
              "rails": dict(DEFAULT_RAILS)}
    # Serialize entire inspections with engine/config changes, so every unit of
    # an inspection sees one active engine and one complete demo rule.
    lock = threading.RLock()
    allowed = None if CHECK_ALL_UNITS else AllowedCache()

    def snapshot():
        return {"config": {"engine": manager.active_engine(), "demo": dict(config["demo"]),
                           "rails": dict(config["rails"])},
                "engines": manager.engines(), "rails": manager.rails()}

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body, response_headers=None):
            payload = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(payload)))
            if self.path in {"/health", "/demo/config", "/inspect"}:
                self.send_header("Vary", "Origin")
                if self.headers.get("Origin") == UI_ORIGIN:
                    self.send_header("Access-Control-Allow-Origin", UI_ORIGIN)
                if self.path == "/inspect":
                    self.send_header("Access-Control-Expose-Headers", "X-PromptGuard-Engine")
            for name, value in (response_headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(payload)

        def _control_origin_allowed(self):
            if self.headers.get("Origin") == UI_ORIGIN:
                return True
            self._send(403, {"error": "origin_not_allowed"})
            return False

        def do_OPTIONS(self):
            if self.path not in {"/demo/config", "/inspect"}:
                return self._send(404, {"error": "not_found"})
            if not self._control_origin_allowed():
                return
            method = self.headers.get("Access-Control-Request-Method", "GET")
            headers = {header.strip().lower() for header in
                       self.headers.get("Access-Control-Request-Headers", "").split(",") if header.strip()}
            allowed_methods = {"POST", "OPTIONS"} if self.path == "/inspect" else {"GET", "PUT", "OPTIONS"}
            if method not in allowed_methods or headers - {"content-type"}:
                return self._send(403, {"error": "preflight_not_allowed"})
            self.send_response(204)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Origin", UI_ORIGIN)
            if self.path == "/inspect":
                self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            else:
                self.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_PUT(self):
            nonlocal config
            if self.path != "/demo/config":
                return self._send(404, {"error": "not_found"})
            if not self._control_origin_allowed():
                return
            try:
                if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
                    raise ValueError("Content-Type must be application/json")
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= MAX_CONFIG_BYTES:
                    raise ValueError("Config body must be between 1 and 4096 bytes")
                new_config = validate_config(json.loads(self.rfile.read(length)))
            except (ValueError, UnicodeError, RecursionError) as error:
                return self._send(400, {"error": "invalid_config", "message": str(error)})
            with lock:
                if new_config["rails"] is None:
                    new_config["rails"] = dict(config["rails"])
                try:
                    manager.select_engine(new_config["engine"])
                    manager.configure_rails(new_config["rails"])
                except DetectorUnavailable as error:
                    return self._send(409, {"error": "engine_unavailable", "message": str(error)})
                config = new_config
                return self._send(200, snapshot())

        def do_GET(self):
            if self.path == "/health":
                return self._send(200, {"ok": True})
            if self.path == "/demo/config":
                if not self._control_origin_allowed():
                    return
                with lock:
                    return self._send(200, snapshot())
            self._send(404, {"error": "not_found"})

        def do_POST(self):
            if self.path != "/inspect":
                return self._send(404, {"error": "not_found"})
            origin = self.headers.get("Origin")
            if origin is not None and origin != UI_ORIGIN:
                return self._send(403, {"error": "origin_not_allowed"})
            try:
                n = int(self.headers.get("content-length") or 0)
                req = json.loads(self.rfile.read(n) or b"{}")
                units = req.get("units") or []
                stats = {}
                with lock:
                    engine = manager.active_engine()
                    # Scoped to the caller, so a cache hit's faster reply says nothing about other
                    # tenants' or users' texts. The classifier ignores rails; only NeMo's verdict uses them.
                    context = [req.get("tenant"), req.get("user"), req.get("app_name"), engine,
                               config["rails"] if engine == "nemo" else None]
                    findings = to_findings(units, manager, config["demo"], config["rails"],
                                           allowed, context, stats,
                                           unwrap=UNWRAP_JSON and engine == "classifier")
            except Exception as e:  # gateway's Fail Closed setting decides what a 5xx means
                print("promptguard: inspect_failed", flush=True)
                return self._send(502, {"error": "inspect_failed", "message": str(e)})
            # One line per call so a demo can show the sidecar firing. Verdict only —
            # no prompt text — so shared cluster logs never carry the user's content.
            verdict = ", ".join(f["messages"][0] for f in findings) or "allow"
            print(f"promptguard: {len(units)} unit(s), classified {stats.get('classified', 0)} -> {verdict}",
                  flush=True)
            return self._send(200, {"findings": findings}, {"X-PromptGuard-Engine": engine})

    return H


if __name__ == "__main__":
    print(f"promptguard: loading {MODEL} ...", flush=True)
    manager = DetectorManager(MODEL, THRESHOLD, BENIGN_LABELS,
                              os.path.join(os.path.dirname(__file__), "nemo_config"))
    handler = make_handler(manager)
    print(f"promptguard: listening on :{PORT}/inspect (threshold={THRESHOLD})", flush=True)
    http.server.ThreadingHTTPServer(("0.0.0.0", PORT), handler).serve_forever()
