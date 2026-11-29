# Proposal: make the Privilege desktop agent's MFA failure recoverable by users

- **Date:** 2026-11-29
- **Author:** field incident on this machine (AI-DEMO2 work, tenant `Pingid_Privillege`, agent build as shipped 2026-11)
- **Status:** proposal for the PingOne Privilege desktop-agent / console team
- **Audience:** Privilege desktop agent engineers and console product owners

## What happened (one-line version)

The local desktop agent got into a state where it reports `AgentState: disabled`, its
local console API (port 8643) never comes up, and every attempt to sign in ends with
**"Failed to initiate MFA"** — HTTP 500 from the agent's own MFA handler. Relaunching
the app does not fix it, and the wedged agent process cannot be killed without sudo.
This is a support call today; it should be a self-service recovery.

## The incident, as observed

Reconstructed from `~/Library/Logs/PingOne Privilege/main.log` and local state:

1. The agent had been running since 24 Nov. Its control endpoint
   (`http://127.0.0.1:8008/status`) reported `AgentState: "disabled"`,
   `ControllerConnectionStatus: "not connected"` while five tenants remained listed as
   onboarded.
2. The local console API (`https://local.procyon.ai:8643`, served by the agent) stopped
   listening. Every console and automation call failed.
3. The app UI offered MFA sign-in; choosing it produced **"Failed to initiate MFA"**.
   The log shows the agent's own IPC handler throwing:
   `Error initiating MFA: Request failed with status code 500` — the agent could not
   reach the backend to start the MFA ceremony, because it was not connected to the
   controller.
4. Relaunching the app did not re-pair the agent; the new process came up disabled
   again. The controller connection was never re-established on its own.
5. The stuck agent process ran as **root**, so a standard user could not kill it to
   force a clean restart; `kill` returned "operation not permitted".

### Why this is bad for users

- **The error message is a lie.** "Failed to initiate MFA" sounds like a code problem
  or a bad device. The real cause is upstream: the agent is disabled/disconnected and
  cannot reach the controller at all. The user is told to fix MFA when MFA is fine.
- **The fix is invisible.** Recovery exists (re-enable the agent against the
  controller, re-pin the preferred tenant) but is only discoverable by reading agent
  logs and knowing an undocumented local control API (`POST /enable`,
  `POST /setpreftenant` on port 8008). Nothing in the UI points at it.
- **The failure is sticky.** A relaunch — the one thing every user tries first —
  does not change the state. The user needs a shell command they have never heard of,
  or support.
- **A wrong move makes it worse.** The documented recovery includes re-pinning the
  preferred tenant, because after a re-enable the agent can fall back to an old
  onboarded tenant that demands its own MFA. A user who just clicks through the first
  tenant offered ends up locked out in a different way.
- **There is no off-ramp.** A user who only wants the prompts to stop has no "disable
  for now" control in the UI either; they have to quit the app blind or kill a
  root-owned process.

## What good looks like

The user-facing rule: **a failure the user can fix in the app should never surface as
a lower-level error they cannot.**

1. **Diagnose before MFA.** When the user attempts sign-in, the agent should first
   check controller connectivity. If the agent is disabled or disconnected, show that,
   with a recovery action — never "Failed to initiate MFA". Suggested copy:
   *"The agent is not connected to your PingOne Privilege service. Reconnect below,
   then sign in again."*
2. **One-click reconnect.** Put the re-pair flow (what `POST /enable` +
   `POST /setpreftenant` do) behind a **Reconnect** button in the app: pick the tenant
   from a list (the onboarded-tenant list is already known to the agent), confirm,
   connect. No terminal, no undocumented API.
3. **Make relaunch recover.** On startup, if the agent was last seen disabled or
   disconnected, attempt re-enable + preferred-tenant reconnect automatically (or at
   minimum show the Reconnect state above instead of silently starting disabled).
4. **Never require sudo to recover.** The agent process runs as root; the UI part
   (Electron) runs as the user. Provide a user-space restart/recover path — a
   privileged helper the UI can ask to restart the agent — so a wedged agent does not
   need support or admin rights.
5. **Preserve the preferred tenant across reconnect.** The agent knows its preferred
   tenant; a re-enable should keep it (or ask the user to confirm it), not fall back
   to an arbitrary old onboarded tenant. The fallback is the trap that turns a
   reconnect into a lockout.
6. **An honest status surface.** The status the UI shows should be the same state the
   logs and control endpoint know: connected / disabled / reconnecting / MFA-required,
   per tenant, with the reason for the last failure. Today "Failed to initiate MFA" is
   the only thing many users ever see.
7. **A documented off-switch.** A visible "Pause agent" control, and documented
   behavior for what a paused agent does (no prompts, no console API, resumes on
   relaunch or re-enable).

## Minimum change we would accept

If the full list is too much, the two changes that remove most of the pain:

- **(A)** Detect `disabled`/`not connected` at sign-in and show a reconnect flow
  (items 1 + 2 above). This converts every occurrence of today's "Failed to initiate
  MFA" into a self-service fix.
- **(B)** Keep the preferred tenant across reconnect (item 5). Without this, the fix
  in (A) can still lock the user out of a different tenant.

## Repro notes for engineering

- Environment: macOS agent (Electron app + root `cyonagent_mac`), controller
  `https://privilege.pingone.com/`, five onboarded tenants, MFA enabled on the
  preferred tenant.
- State at failure: `POST /status` →
  `{"AgentState":"disabled","ControllerConnectionStatus":"not connected","MFAEnabled":true}`
  with onboarded tenants listed.
- Sign-in attempt → UI "Failed to initiate MFA"; log
  `Error initiating MFA: Request failed with status code 500` from the
  `mfa:initiate` IPC handler.
- Recovery that worked before (control API, not exposed in UI):
  `POST /enable {"ControllerURL":...}` then
  `POST /setpreftenant {"Tenant":"<preferred env id>"}`; success is
  `AgentState: connected`.
- Also observed the same day: the agent process wedged at 100%-class CPU and stopped
  listening on 8643 while `nc 127.0.0.1 8643` still reported the port open earlier in
  the incident; `kill` as the user was denied (root-owned process).
