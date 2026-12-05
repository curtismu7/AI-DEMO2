# Cedar real-mode policies: what the owner runs

For the cedar-in-privilege lab's Real mode. The lab only CALLS the door; it never writes to the tenant. The Cedar AI policies it needs are made by you, with `privilege/scripts/provision-cedar-policies.mjs`. Written 2026-11-29. The script is tested against an in-process fake console (`demo_api_server/tests/provisionCedarPolicies.test.js`). **Run live once, 2026-12-05, for `block` only** (see "Measured 2026-12-05" below); `scope` and `actsub` have not been run live through this script, so the UNVERIFIED notes below still apply to them.

## What you get

One policy per door, shape and tool, on the door `lab-pftoken-full` (override with `--door`). Names follow `NAMING-CONVENTION.md` section 1.

| Shape | Default tool | Policy name (example) | Cedar source |
|---|---|---|---|
| `scope` | `SearchIndexTool` | `lab-pftoken-full-scope-search` | `PF-TOKEN-EXCHANGE-PASS-AGENT-TOKEN.md` part I (measured 2026-10-27, old tenant) |
| `actsub` | `ListIndexTool` | `lab-pftoken-full-actsub-list` | `PF-CLAIMS-IN-CEDAR-POLICIES.md` (measured 2026-11-16, old tenant) |
| `block` | `ClusterHealthTool` | `lab-pftoken-full-block-health` | the console builder's "Refuse the request" text; the reply wording has not been captured |
| hold | not made here | `lab-banking-hitl-hold` | `create-hitl-banking-door.py` makes it for the HITL banking door only; for any other door it is a console step |

Read-only tools only (`CountTool`, `ListIndexTool`, `SearchIndexTool`, `ClusterHealthTool`; `--tool` also takes `count`, `list`, `search`, `health`). `CountTool` is the ungated control: `--tool count` (or `CountTool`) for scope, actsub or block is refused (exit 2, nothing written) because a gate on it would remove the control; add `--allow-control-tool` only if you mean to gate it.

**One gate kind per tool.** Each kind owns a different tool so a refusal has one possible cause: act.sub on `ListIndexTool` (`CountTool` is its served control: no gate, so an allowed call proves the door works), scope on `SearchIndexTool`, block on `ClusterHealthTool`. `--apply` reads the door's policies back and refuses (exit 2, nothing written) to put a second kind on a tool that already has one; the same kind again is an update. A dry run cannot look, so it only warns.

**The door's GRANT must permit each of the four tools** (`CountTool`, `ListIndexTool`, `SearchIndexTool`, `ClusterHealthTool`). If it does not, a refusal comes from the grant, not from the policy, and the lab would show a policy working that is not. **UNVERIFIED whether the grant of `lab-pftoken-full` permits `ClusterHealthTool`**: check the grant in the console before you trust a block refusal.

**UNVERIFIED: `context.app`.** Every Cedar text here matches `context.app == "<door>"`, for example `"lab-pftoken-full"`. The naming convention says the gateway sets `context.app` to the door's name, but that was never measured for this door. The measured policies used `context.app == "pftoken"` on the old tenant. If it does not match, the policy silently never fires and the door fails OPEN (the call goes through). The script prints this line on every run; a door call that should be refused is the only check.

## Measured 2026-12-05 (block, door `lab-pftoken-full`)

- Policy writes worked from the local console with only the session id header (no API key or secret).
- **Grant:** `lab-pftoken-key-grant` is tiered by token scope. `opensearch:read` permits `ListIndexTool`, `SearchIndexTool` and `CountTool`; `ClusterHealthTool` needs `opensearch:admin`. The lab's `PF_SCOPE` is now `opensearch:read opensearch:admin`; the grant was not edited.
- **Before the policy:** `ClusterHealthTool` HTTP 200 (the lab reported fail-open, as it should).
- **After `lab-pftoken-full-block-health` went Active:** the first door call got HTTP 400, refused by policy; `CountTool` was served. So `context.app == "lab-pftoken-full"` matches on this door.
- One run each. The reply wording of a block was not recorded.

## Order

1. **Dry run each policy (no network call).** Add no `--apply`. It prints the exact Cedar and request body. Read the Cedar against the doc in the table.
   ```
   node privilege/scripts/provision-cedar-policies.mjs --shape scope  --scope opensearch:search
   node privilege/scripts/provision-cedar-policies.mjs --shape actsub --agent <the PingFederate client id>
   node privilege/scripts/provision-cedar-policies.mjs --shape block
   ```
   The `--agent` value is the `act.sub` your PingFederate token carries (for the 2026-11-16 run, the lab's PingFederate client id). Read it from the lab's own `.env` yourself; it is not in this repo. The act.sub gate refuses `ListIndexTool` for any other `act.sub`; `CountTool` stays open as the control. A dry run needs no tenant and prints a placeholder.
2. **Look first (read-only).** `--list` GETs only: `node privilege/scripts/provision-cedar-policies.mjs --list --tenant <tenant uuid> --door lab-pftoken-full`. **`--list` and `--apply` need `--tenant` (or `PRIV_TENANT`); there is no built-in tenant, and the script prints the tenant it uses.** It shows the policies whose names are exactly `<door>-(scope|actsub|block)-(count|list|search|health)` or `<door>-hold`, and each State (policies of other doors, such as `lab-pftoken-limited-*`, are not shown). It needs the console reachable and the credentials note below.
3. **Create as Candidate** (the default). Add `--apply --tenant <tenant uuid>`. The script creates (or updates by PUT), reads the policy back, and polls the controller read-back (`--poll-interval` 1 to 60 s, default 10; `--poll-ceiling` 10 to 900 s, default 300; anything else exits 2) until it shows Validation Valid and the State you planned (an empty State also counts for a planned Candidate: the docs say an API-created policy may read back `""`). It prints the State and Validation it observed. **Candidate = stored and validated, NOT enforced: the call still goes through.** **Do not re-run this step on a policy you have already enforced:** if the policy exists as Active, `--apply` with the default Candidate would turn enforcement off and the door would fail OPEN, so the script refuses (exit 1, nothing changed) unless you add `--confirm-downgrade`, which prints a loud warning first. **The read-back is the controller's view only. A door call that should be refused is the only proof of enforcement** (step 5). Exit codes: 1 refused, 2 the controller says Invalid / a bad `--poll-*` value / no tenant / a second gate kind on a tool / a gate on CountTool without `--allow-control-tool`, 3 poll ceiling reached or the controller keeps reporting a different State (stops after 3 reads; the write has already happened, so re-run with `--list` in a minute and do not re-apply), 4 console error (also: the TLS re-exec child was killed by a signal).
4. **Enforce (needs your go, in this conversation).** Re-run with `--apply --tenant <tenant uuid> --state Active --confirm <the policy name>`, or press **Enforce** on the policy in the console (AI Policies, the policy). An Active `block` refuses the tool for EVERY caller of the door, and `lab-pftoken-full` is shared with the PingFederate token labs.
5. **Wait, then prove it with a door call.** The script's poll is the controller's view only. The gateway picks a policy up later: about 7 s on one 2026-11-16 first poll, about 4 minutes in the 2026-11-23 cleanup. Nothing in the console API shows when, so a call right after setup can show a false allow. Run the lab's Real case (a refusal where you expect one, an allow where you expect one) and read the result as "matches" or "does not match" what the case expects.
6. **Hold (case 1).** Run `privilege/scripts/create-hitl-banking-door.py` (dry run first; `--apply` writes; it makes the door, permit, key, grant and Active hold `lab-banking-hitl-hold`, for the HITL banking door only; a hold on any other door is a console step). The first step needs no human; approving the held call needs you at the phone for the PingID tap (tenant MFA stays on).

## Console-only steps (the script cannot do these)

- **Delete or disable a policy.** There is **no delete mode** and no AI-policy DELETE route is documented or proven; a throwaway test should prove one before a script gets it. Until then: console, AI Policies, the policy, **Disable** (stops enforcing) or **Delete**. A deleted, disabled or principal-pinned policy fails OPEN (the call goes through), so check a call that should be refused afterwards.
- **Enforce** by button instead of `--state Active`, if you prefer to see the Cedar on screen first.
- **A PingFederate mapping** for any claim beyond `act.sub` (the `claim` policy word is reserved and no script makes it).
- **Human steps** for step-up and approval (PingID tap).

## One door, four tools, three gates (decided 2026-11-29)

The lab's cases need an act.sub pair, a scope gate and a block. Each gate kind now has its own read-only tool (act.sub on `ListIndexTool` with `CountTool` as its served control, scope on `SearchIndexTool`, block on `ClusterHealthTool`), so a refusal names one cause and no second door is needed. This depends on the door's grant permitting all four tools (see "What you get"); that is UNVERIFIED for `ClusterHealthTool`.

## Credentials (read this)

- **Where the console API key, secret or session for WRITES come from is not documented anywhere in this repo.** The older `provision-act-sub-cedar-policy.mjs` sends `x-api-key` / `x-api-secret` (the console "For Developers" key); `create-hitl-banking-door.py` and `cleanup-rename-apps.mjs` send only a session id. The local console accepts any scheme, so a 200 does not prove the credentials are right. Whether a write works with no key is UNVERIFIED.
- The new script reads `PROCYON_API_KEY` and `PROCYON_API_SECRET` from the environment only (never a flag, so they stay out of shell history and `ps`). If both are set they are sent as `x-api-key` / `x-api-secret`; if only one is set the script says "only the key is set; both are needed" (or the secret) and sends neither; if none, only the session id goes. It never prints either value and scrubs them from console error text.
- Console URL: `PROCYON_URL` (default `https://local.procyon.ai:8643`). Only `local.procyon.ai`, `localhost` and `127.0.0.1` are accepted, because the script switches TLS verification off for the console's self-signed certificate.
- **Any new key or secret you create for this goes in Bitwarden** (owner rule 14), item `Privilege console - API key for AI policy writes (<user>)`, never in chat, the repo or a log. This work created none.
