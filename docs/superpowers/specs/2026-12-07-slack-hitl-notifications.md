# Slack notifications for Privilege HITL approvals spec

**Status:** measured outcome C; native DM reference recorded, recipient receipt and Slack buttons unverified  **Owner:** Curtis Muir  **Tier:** 2

## Goal

Connect the owner's personal Slack workspace to PingOne Privilege through the console's native Slack Bot integration and prove whether a real held agent action produces a verifiable Slack notification. The lab-owned Slack adapter in `ai-policies-LAB` is not evidence of native Privilege delivery.

## Acceptance criteria

1. The console Slack integration reaches an authorized, active state with no bot token exposed to the agent, screenshots, logs, or repository.
2. Record which public channels OAuth automatically registers and whether a channel picker is available; enable and read back the HITL/approver-facing workspace setting. Do not require a public channel selection when the console exposes none.
3. A controlled call on the existing `lab-banking-hitl` door, with synthetic transfer data, produces a pending request in HITL Requests, not an executed transfer.
4. The intended recipient visibly receives a Slack notification within ten minutes. A stored DM channel/message reference or the literal `SlackMessageTs: notified` alone is outcome C, not proof of receipt; otherwise the outcome is explicitly partial or failed, never described as working.
5. The owner makes any approval/rejection decision in the console. No programmatic or Slack approval is treated as valid until its identity, binding, replay protection, and callback behavior are separately verified.
6. The measured result updates the Slack retest and approvals documentation, including differences from the October agentless-tenant tests.

## Unhappy paths

- OAuth is cancelled, expires, or selects an unintended workspace: stop for owner action; do not bypass Slack authentication.
- Slack delivery fails, is late, or has no recorded timestamp/event: retain the console fallback and report outcome B or C per the retest runbook.
- The HITL call is not held: stop without retrying the tool's action and investigate the active hold policy rather than weakening it.
- Approval expires or the same request is decided twice: the action must not execute; retain the existing terminal audit record.
- Slack callbacks are not verified: notifications only; the console remains the human decision surface.
- Real customer or financial data must never appear in Slack or test inputs.

## Out of scope

No new door, agent key, policy, MFA change, Mattermost/Teams integration, lab-code change, deployment, merge, or automated approval decision. No claim that the `ai-policies-LAB` Socket Mode connector proves native Privilege delivery.

## Protected / must not break

Tenant MFA and existing policy state; requester/approver separation; call-bound, single-use approval receipts; terminal HITL decisions; credentials and private workspace identifiers kept out of shared evidence.

## Verification plan

Owner completes Slack OAuth in the open browser tab. Verify integration/config in the real console, record the current node types/status and empty approval baseline, run one synthetic `transfer_funds` hold through `lab-banking-hitl`, and observe Slack plus the request's delivery evidence. The owner decides the test request in the console. Run targeted documentation checks for the evidence update and obtain independent review before any PR is marked ready. Owner gates merge, publication, and any retained production integration.

## Measured criteria — 2026-12-07

1. **Pass:** native OAuth reached `Status: Success`; no bot token was displayed or stored by the agent.
2. **Pass, with different UI:** HITL enabled and persisted. `#general` and `#random` were auto-registered; no picker appeared. Channel–Account linking is for AWS/GCP/Azure and no account was linked. The notification is DM-shaped, so channel membership is not established as a requirement here.
3. **Pass:** synthetic transfer (invented accounts, amount 1) returned 403 `pending_approval`, enforced `lab-banking-hitl-hold:1`, and never ran.
4. **Partial (outcome C):** an `ApproverNotifications` entry of type Slack recorded a DM channel and message id; `SlackMessageTs` was `notified`. The current Slack user could not access the target DM and no channel message appeared.
5. **Partial:** the owner made a console decision and the record is terminal Approved at 16:19:11Z. No approved retry was made. The owner selected Reject in the assistant's question, so the differing UI result was disclosed, not silently rewritten. Slack buttons and cancels remain unverified.
6. **Pass:** `SLACK-APPROVALS-RETEST.md`, `AGENT-APPROVALS-DEMO.md` and feature row 8 distinguish October's old-tenant `approvalreqs` silence from today's `agentapprovals` DM evidence.

Source objects changed by the test: one Slack integration (`Personal Slack HITL`, HITL Enabled) and one terminal synthetic HITL request. Retention or integration removal requires the owner. No new door, key, policy, lab file, MFA configuration, or deployment changed. Version pre-check was not recorded; the read-only proxy-controller collection returned an empty list while three PrivateAIGw nodes were healthy.
