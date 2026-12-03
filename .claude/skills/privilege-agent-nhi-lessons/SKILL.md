---
name: privilege-agent-nhi-lessons
description: Compatibility entry point for PingOne Privilege agent identity setup and troubleshooting, including agent access keys, Federated Identity (formerly NHI), custodians, grants, guardrails, workload identity, key rotation and 401/403/429 refusals. Use whenever this skill is named explicitly or an older document refers to "agent NHI lessons"; then follow privilege-nhi-setup, the single maintained runbook, rather than keeping a second copy of the instructions.
---

# Agent NHI lessons — maintained location

**Load `privilege-nhi-setup` and use it as the detailed runbook.** This compatibility skill preserves the old name used by existing notes; it deliberately contains no second copy of operational instructions.

The maintained runbook covers:

- agent access keys, custodians, scopes, grants and guardrails;
- console and API setup, refusal triage and gateway auth-mode traps;
- rotation, revocation, expiry and secrets hygiene;
- external-issuer workload federation and `NonHumanIdentity` API terminology;
- Docker sensor signing-key persistence and recovery;
- wiring an external issuer, NHI, grant and agent key together.

## Companion routing

- Use `privilege-env-rebuild` to build or recover a Privilege demo environment.
- Use `agent-workload-identity` for the standalone JWT, SPIFFE, certificate and WIMSE labs.
- Use `delegated-agent-authorization` for user delegation, OBO, CIBA and `act` chains.
- Use `privilege-aws-bedrock-agentcore` when the path ends at AWS Bedrock or AgentCore.

For AI-DEMO2-specific console API or gateway deployment procedures, read its local skills in `~/Development/AI-DEMO2/.claude/skills/` if needed; they are not installed globally.

Follow `~/Development/AI-DEMO2/privilege/NAMING-CONVENTION.md` before creating, renaming or referencing Privilege apps, keys or grants. Live tenant writes are owner-run. New credentials must be reported for Bitwarden storage without printing their values.
