# NHI skill routing spec

**Status:** verified  **Owner:** Curtis Muir

## Goal

Keep one maintained PingOne Privilege agent-identity runbook while preserving the older `privilege-agent-nhi-lessons` entry point. Update only documentation; no tenant, gateway or credential operation is involved.

## Acceptance criteria

1. The compatibility skill points to `privilege-nhi-setup` instead of repeating its operational instructions.
2. References to AI-DEMO2-local skills resolve inside this repository.
3. Both skills have valid frontmatter, matching directory names, and local path references that exist.
4. The diff contains only the two skill files and this spec, with no unrelated checkout changes.

## Unhappy paths

- An older document names the compatibility skill: it still reaches the detailed runbook.
- A global installation lacks AI-DEMO2-local skills: the maintained source names their repository location instead of claiming they are globally installed.
- Privilege administration remains owner-run; this documentation does not authorize tenant writes or expose credentials.

## Out of scope

Product behavior changes, NHI objects, gateway configuration, tenant validation, app tests and hosted deployment. These are Markdown-only routing edits, so browser checks and a full app `ci:local` run cannot validate them.

## Protected / must not break

The dated verified/swagger provenance in the detailed runbook, the existing compatibility-skill name, Privilege naming conventions and secret-handling rules.

## Verification plan

Run focused Markdown/frontmatter/path checks and inspect the diff. Obtain an independent review before merge. After merging, copy only these two reviewed documents to their ignored global installation locations.
