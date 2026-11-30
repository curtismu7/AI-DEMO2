# Cedar real-mode policies: what the owner runs

For the cedar-in-privilege lab's Real mode. The lab only CALLS the door; it never writes to the tenant. The Cedar AI policies it needs are made by you, with `privilege/scripts/provision-cedar-policies.mjs`. Written 2026-11-29. **Nothing here has been run against the live tenant**: every command below was tested only against an in-process fake console (`demo_api_server/tests/provisionCedarPolicies.test.js`).

## What you get

One policy per door, shape and tool, on the door `lab-pftoken-full` (override with `--door`). Names follow `NAMING-CONVENTION.md` section 1.

| Shape | Policy name (example) | Cedar source |
|---|---|---|
| `scope` | `lab-pftoken-full-scope-search` | `PF-TOKEN-EXCHANGE-PASS-AGENT-TOKEN.md` part I (measured 2026-10-27, old tenant) |
| `actsub` | `lab-pftoken-full-actsub-count` | `PF-CLAIMS-IN-CEDAR-POLICIES.md` (measured 2026-11-16, old tenant) |
| `block` | `lab-pftoken-full-block-list` | the console builder's "Refuse the request" text; the reply wording has not been captured |
| hold | not made here | `create-hitl-banking-door.py` makes `lab-banking-hitl-hold` on its own door |

Read-only tools only (`CountTool`, `ListIndexTool`, `SearchIndexTool`; `--tool` also takes `count`, `list`, `search`).

## Order

1. **Dry run each policy (no network call).** Add no `--apply`. It prints the exact Cedar and request body. Read the Cedar against the doc in the table.
   ```
   node privilege/scripts/provision-cedar-policies.mjs --shape scope  --tool SearchIndexTool --scope opensearch:search
   node privilege/scripts/provision-cedar-policies.mjs --shape actsub --tool CountTool --agent <the PingFederate client id>
   node privilege/scripts/provision-cedar-policies.mjs --shape actsub --tool ListIndexTool --agent some-other-agent
   node privilege/scripts/provision-cedar-policies.mjs --shape block  --tool <tool>
   ```
   The `--agent` value is the `act.sub` your PingFederate token carries (for the 2026-11-16 run, the lab's PingFederate client id). Read it from the lab's own `.env` yourself; it is not in this repo.
2. **Look first (read-only).** `--list` GETs only: `node privilege/scripts/provision-cedar-policies.mjs --list --door lab-pftoken-full`. It shows what already exists and each State. It needs the console reachable and the credentials note below.
3. **Create as Candidate** (the default). Add `--apply`. The script creates (or updates by PUT), reads the policy back, and polls the controller read-back every 10 s up to 300 s until it shows Valid and the State you asked for. **Candidate = stored and validated, NOT enforced: the call still goes through.** Exit codes: 2 the controller says Invalid, 3 poll ceiling reached, 4 console error.
4. **Enforce (needs your go, in this conversation).** Re-run with `--state Active --confirm <the policy name>`, or press **Enforce** on the policy in the console (AI Policies, the policy). An Active `block` refuses the tool for EVERY caller of the door, and `lab-pftoken-full` is shared with the PingFederate token labs.
5. **Wait, then prove it with a door call.** The script's poll is the controller's view only. The gateway picks a policy up later: about 7 s on one 2026-11-16 first poll, about 4 minutes in the 2026-11-23 cleanup. Nothing in the console API shows when, so a call right after setup can show a false allow. Run the lab's Real case (a refusal where you expect one, an allow where you expect one) and read the result as "matches" or "does not match" what the case expects.
6. **Hold (case 1).** Run `privilege/scripts/create-hitl-banking-door.py` (dry run first; `--apply` writes; it makes the door, permit, key, grant and Active hold `lab-banking-hitl-hold`). The first step needs no human; approving the held call needs you at the phone for the PingID tap (tenant MFA stays on).

## Console-only steps (the script cannot do these)

- **Delete or disable a policy.** There is **no delete mode** and no AI-policy DELETE route is documented or proven; a throwaway test should prove one before a script gets it. Until then: console, AI Policies, the policy, **Disable** (stops enforcing) or **Delete**. A deleted, disabled or principal-pinned policy fails OPEN (the call goes through), so check a call that should be refused afterwards.
- **Enforce** by button instead of `--state Active`, if you prefer to see the Cedar on screen first.
- **A PingFederate mapping** for any claim beyond `act.sub` (the `claim` policy word is reserved and no script makes it).
- **Human steps** for step-up and approval (PingID tap).

## Open question: one door, three tools, four gates

The lab's cases need an act.sub pair (CountTool allowed, ListIndexTool refused: the measured 2026-11-16 shape), a scope gate (SearchIndexTool) and a block. A block needs a tool no other case needs allowed, and all three read-only tools are taken: blocking CountTool breaks the allowed act.sub call, and blocking ListIndexTool refuses a call the act.sub policy already refuses, so only the `@reason` text tells them apart. The fix is either a second door for block (a `lab-cedar-*` trio per the convention) or accepting the overlap. Decide before step 3.

## Credentials (read this)

- **Where the console API key, secret or session for WRITES come from is not documented anywhere in this repo.** The older `provision-act-sub-cedar-policy.mjs` sends `x-api-key` / `x-api-secret` (the console "For Developers" key); `create-hitl-banking-door.py` and `cleanup-rename-apps.mjs` send only a session id. The local console accepts any scheme, so a 200 does not prove the credentials are right. Whether a write works with no key is UNVERIFIED.
- The new script reads `PROCYON_API_KEY` and `PROCYON_API_SECRET` from the environment only (never a flag, so they stay out of shell history and `ps`). If both are set they are sent as `x-api-key` / `x-api-secret`; if not, only the session id goes. It never prints either value and scrubs them from console error text.
- Console URL: `PROCYON_URL` (default `https://local.procyon.ai:8643`). Only `local.procyon.ai`, `localhost` and `127.0.0.1` are accepted, because the script switches TLS verification off for the console's self-signed certificate.
- **Any new key or secret you create for this goes in Bitwarden** (owner rule 14), item `Privilege console - API key for AI policy writes (<user>)`, never in chat, the repo or a log. This work created none.
