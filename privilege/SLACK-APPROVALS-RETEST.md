# Slack approval delivery: owner retest runbook

November 30, 2026 · runbook, **run 2026-12-07: outcome C (partial)**

Status: drafted 2026-11-30 from our own records only, then exercised on 2026-12-07. Audience: the owner, at the keyboard, console first. No secret, tenant id, workspace URL or channel id belongs in this file or in the repo.

## Retest result — 2026-12-07: native HITL direct-message reference recorded

**Outcome C.** Within seconds of a real held MCP call on the current tenant, the native integration recorded an `ApproverNotifications` entry containing a Slack DM channel id and message id. `SlackMessageTs` is the literal string `notified`, not a Slack timestamp. This is evidence about the request object, not observed delivery to the intended Slack recipient: the signed-in Slack account could not read that DM and there was no channel message.

**Separate October's `approvalreqs` silence from today's `agentapprovals` reference evidence.** The earlier result applies to the October `approvalreqs` matrix on the old tenant; this run does not independently establish what the native integration sent to Slack.

### Setup actually exposed by this console

1. **Infrastructure → Integrations → All Integrations → Slack Bot**. Create a named integration and choose Continue. Privilege starts Slack OAuth; the owner selects/signs in to the personal workspace and authorizes the requested bot scopes. Completion redirects to Ping's product-information page. Return to **Integrations → Active** and verify `Status: Success`; that landing page is not itself evidence of authorization.
2. The active integration screen shows **Channel-Account linking** for AWS/GCP/Azure. Do not link a cloud account for an MCP/HITL notification test.
3. Turn on **Enable HITL — applies to every linked channel**. Verify that it still says Enabled after reloading. In this test the integration spec had `Hitl: true` on its first read-back.
4. The OAuth flow automatically registered the personal workspace's `#general` and `#random` channels. There was no channel picker to operate. No channel bot invitation or channel notification was needed for the observed direct-message reference; the workspace owner saw PingOne Privilege under Apps in Slack.
5. The request object recorded a **Slack DM channel and message reference**, not a message in either registered public channel. The current Slack account could not open it, and the approver-to-Slack recipient mapping was not established. Do not equate the stored reference with verified receipt by an approver or guess the recipient-match rule.

### Held-call measurements

- Before this run: the console showed three healthy **PrivateAIGw** nodes. A read-only `proxycontrollers` collection query returned an empty collection, not October's named controller with an empty `MedusaNodes` field. No proxy/egress controller was added. Tenant MFA remained Enabled; no MFA or approver-object setting was changed.
- `lab-banking-hitl` already had its `transfer_funds` grants on all three AI Gateway nodes (`gw-policy-check.sh`). Its AI policy `lab-banking-hitl-hold:1` was Active and selected its approver group.
- At **16:18:07Z** one MCP `tools/call transfer_funds`, carrying only invented account labels and amount `1`, returned HTTP **403** with `status: pending_approval`, `lab-banking-hitl-hold:1`, an instruction id and a five-minute request TTL. No transfer executed.
- The corresponding `agentapprovals` object recorded one `Slack` `ApproverNotifications` entry immediately, with a DM channel and message id. Its event list was empty while pending and `SlackMessageTs` was `notified`.
- Slack could not show that DM to the current account (`You do not have access to this channel`); `#general` had no request message. This is why the result is C, not A.
- A second `agentapprovals` request at 14:58:23Z, created before the integration, had `SlackMessageTs: notified`, an empty notification list and expired unacted. That alone was not used as evidence of delivery.
- At **16:19:11Z** the owner approved the test request in the console. The record is terminal `Approved`; the audit event names the signed-in approver. The owner had selected **Reject** in the assistant's question, so this UI outcome is explicitly reported as inconsistent rather than rewritten. **No approved retry was sent; the transfer never executed.** Slack-button behavior remains untested.
- A separate credential troubleshooting attempt preceded this call; it is outside this evidence-focused result. No credential was created, rotated or printed.

### What this does and does not establish

- **Established:** native Slack authorization, the HITL toggle persisting, automatic channel registration, a genuine held `agentapprovals` request, and a Slack DM channel/message reference on that request.
- **Not established:** that the intended human saw the DM, that all group members were notified, that channel notifications occur, or that Slack buttons authenticate/bind/consume a decision correctly. Console approval remains the verified decision surface.
- **Next experiment, only with the owner's go:** select a single test approver whose Privilege email matches a Slack account the owner controls, generate one synthetic hold, verify that exact account's DM and its request binding. Do not change a shared production approver's email merely to force a match.
- **Not tried:** API-created `approvalreqs`, October's subscription variants, Mattermost, Teams, new Privilege doors/keys/policies, API edits to integration objects, a second workspace, channel posts, or any Slack-button decision.

The original runbook follows, including steps that this version of the console does not expose. Treat it as historical procedure, not an instruction to add channel wiring. Its unknowns about the HITL toggle and integration path are resolved by the measured setup above; its expected public-channel shape was not observed.

---

How to read the tags on each claim:

| Tag | Meaning |
|---|---|
| **[measured YYYY-MM-DD]** | Observed by us on a live tenant on that date (sources named) |
| **[read 2026-11-30]** | Read from a file we hold (swagger baseline, repo doc); not exercised |
| **[Ping claim, UNVERIFIED]** | Said by Ping (deck, release notes); we have not reproduced it |
| **[unknown]** | Nobody has measured it; the retest exists to find out |
| **WRITE** | Changes the tenant or the Slack workspace. Needs the owner's explicit go for that step, in the conversation, before it is run |

Companion records: [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) (the October failure and the console fallback demo), [features row 8](../docs/privilege-agent-features.md) (the one-line status of this feature), [NAMING-CONVENTION.md](NAMING-CONVENTION.md) (names of anything you create).

---

## 1. The question this retest answers

The Ping deck says approvals can be sent to Slack [Ping claim, UNVERIFIED; as relayed by the owner, no slide cited in our files], and the console Release Notes list Slack Bot as an approval channel from v1.7.0 [Ping claim, UNVERIFIED; [features row 8](../docs/privilege-agent-features.md)]. On 2026-10-12 and 2026-10-13 we could not make that happen: the Slack bot authorised, the channel registered, every wiring variant and request shape was tried, and **zero** deliveries followed, with no error on any object [measured 2026-10-12/13 for requests created as `approvalreqs`; the held-call path (`agentapprovals`) was shown to work as an approval flow on 2026-10-13 but its Slack delivery was not recorded, so for that path the result is **[unknown]**; [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) "What does not work"]. Our best explanation was that the then-agentless tenant had no `MedusaNodes` on its proxy controller, so notification egress never ran [measured 2026-10-13 as an empty node list; the cause itself is a candidate, not proven].

**The question:** does the Privilege console's own approval flow deliver a Slack message to a registered channel on the tenant as it is today?

Three things changed since October, and any of them could change the answer:

1. **Nodes.** The tenant now has enrolled gateway nodes (see [CURRENT-CONFIGURATION.md](CURRENT-CONFIGURATION.md)). Caution: AI gateway nodes (`PrivateAIGw`) were already enrolled in October (from 2026-10-03, [NEW-DEMO-ENVIRONMENT.md](NEW-DEMO-ENVIRONMENT.md)) while the proxy controller's `MedusaNodes` list was still empty, so "a node exists" alone does not tell us whether a node *carries notification egress* [measured 2026-10-13 for the empty list; read 2026-11-30 for the node history]. Whether any node type now does is **[unknown]**, and this retest is the experiment that decides it.
2. **A new `Hitl` flag.** The swagger baseline dated 2026-10-31 adds `Hitl` to the Slack integration spec. Its full description: it "marks this integration as an approver-facing workspace: HITL gate notifications fan out to every integration with this flag set, not just the first one that can deliver" [read 2026-11-30: absent from the 2026-10-26 baseline, the earliest we hold, present from 2026-10-31]. That wording suggests the flag widens *which* integrations are notified; it does not show the flag is a precondition for any delivery (hypothesis, **[unknown]**). The October report does not say whether our integration carried it. It is the one new setting we can control. The 2026-12-07 run observed the toggle, enabled it and read back `Hitl: true`; see the measured setup above.
3. **The tenant itself.** All October measurements are from the tenant we used then. The gateways and the console moved to a new tenant on 2026-11-24 ([CURRENT-CONFIGURATION.md](CURRENT-CONFIGURATION.md), "move done"), probably on a newer Privilege version. So the retest compares across tenants: October's result is a comparison point, not a like-for-like baseline.

| Outcome | What you see | What it means | What we do |
|---|---|---|---|
| **A. Delivery works** | A bot message in the test channel within 10 minutes of a request going Pending, the request records the Slack message timestamp, and an event appears | The deck claim holds on our tenant. Record which of nodes, `Hitl` or the Slack path made the difference | Update [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) and features row 8; the demo may then show Slack, with the console path as backup |
| **B. Still silent** | No message, no timestamp, no event after the stop rule in section 5 | Delivery is still not demonstrable. October's finding stands with one more data point (today's node list and `Hitl` state), taken on a different tenant than October's, so it is not a like-for-like confirmation | Stop. Add the evidence to the existing Ping support report. Keep the console path as the demo and retain October's support case as its old-tenant `approvalreqs` history |
| **C. Partial** | A stored Slack reference is present without recipient-visible verification, a message arrives for one request path but not the other, arrives with no timestamp recorded, or arrives late (after 10 minutes but inside the 30-minute watch; record the delay) | A reference alone proves no receipt; a verified message may show delivery on a narrower path than the deck implies | Record exactly which path; do not generalise |

## 2. Pre-checks (read-only, nothing is written)

Do these first. If a check fails, fix it or stop before any WRITE step.

1. **Privilege version.** Console, Settings, **Release Notes** (the same page the features doc cites for version-tagged claims, [features doc](../docs/privilege-agent-features.md) header). Write down the newest version listed and its date. The notes name Slack Bot and Mattermost as the approval channels in v1.7.0 and say HITL policies hold a call for a human in v1.10.0 [Ping claim, UNVERIFIED; quoted in features row 8]. Teams is not in those notes.
2. **Nodes.** Console, **Cloud > Gateways** (the page is a tree: one row per cluster, a child row per node showing its address, [GATEWAY-LOAD-BALANCER.md](GATEWAY-LOAD-BALANCER.md) section on re-enrolling). Write down, for each cluster: the node count, each node's address and status, and a node **type** if the page shows one (whether it does is **[unknown]**; our docs only record the type from the enrollment token, `PrivateAIGw`, [NEW-DEMO-ENVIRONMENT.md](NEW-DEMO-ENVIRONMENT.md) step 3). Look for any node or cluster that is not an AI gateway (a proxy or egress type). In October the AI gateway nodes were present and the proxy controller list was empty, so the node type is what matters, not the count. The console may not show proxy controllers at all **[unknown]**; if it does not, say so in your notes, and use the optional read in the next item.
3. **Optional, read-only API read of the proxy controller** (only if you want the exact October comparison): a `GET` on the `proxycontrollers` collection returns `Spec.NodeTypes` and `Spec.MedusaNodes` [read 2026-11-30: fields in the 2026-11-02 swagger baseline]. October's value was an empty `MedusaNodes` list on the controller named for our local agent [measured 2026-10-13]. Use the console-API route in the repo's `privilege-console-api` skill (`.claude/skills/privilege-console-api/`; the cookie route, since key and secret auth was recorded broken on 2026-11-19 in [CURRENT-CONFIGURATION.md](CURRENT-CONFIGURATION.md)); never paste the token into a file or chat. Skip this if the console shows nodes clearly enough.
4. **The prior failed state to compare against** (so "still silent" is a comparison, not a feeling):
   - Slack OAuth `Success`, channel registered with its real channel id, bot a member of the channel.
   - Three wirings tried: a server-level notification subscription to the channel, a node-scoped subscription, and the bot-mode channel reference on the integration's settings map.
   - Four request shapes tried, 10+ requests over about 12 hours, one older request that predated all wiring: **zero** Slack message timestamps, zero events, `Status` never touched.
   - Valid token and expired token behaved identically; Mattermost behaved identically.
   - All measured 2026-10-12/13; do not repeat these API variants, they are already known silent. The new variables are nodes and `Hitl`.
5. **Do you already have an old Slack integration object on the tenant** from October? The tenant was moved to a new one on 2026-11-24 ([CURRENT-CONFIGURATION.md](CURRENT-CONFIGURATION.md)), so it probably does not **[unknown]**. If one exists, note its name and status; do not reuse it for this test (a clean integration is the cleaner experiment) and do not delete it without the owner's go.
6. **MFA stays on.** Do not change the tenant's MFA setting for this test (owner decision 2026-11-26). A console sign-in may need a PingID tap; plan for it.
7. **A HITL door exists to test with.** The December run used the existing `lab-banking-hitl` door and `transfer_funds` policy as measured above; verify this pair for a repeat. October's OpenSearch door and `lab-opensearch-hitl-hold` are only a historical example, not a prerequisite. This retest creates **no** new door, key or policy; if you decide to, follow NAMING-CONVENTION.md and update it in the same change.

## 3. The Slack side

A free personal Slack workspace is fine. Do not use a company workspace.

1. **Create the workspace** (WRITE: Slack side only). Any name; keep the workspace URL and ids out of the repo and out of the transcript.
2. **Create one test channel** (WRITE: Slack side), public, for example `privilege-approvals-test`. Use a public channel: the scopes below include `channels:read` and no private-channel read scope [read 2026-11-30 from the October scope list].
3. **Install the Slack app.** There are two possible shapes, and which one you get is **[unknown]** until you open the console's Slack integration screen:
   - **Console-driven install (the likely shape).** In October the OAuth install completed and the integration reached `Status: Success`; the bot appeared in Slack named "PingOne Privilege NAAPP" [measured 2026-10-12, from the Ping support report; who started the flow is not recorded]. The integration spec carries `BotKey` and `RefreshToken` fields [read 2026-11-30: swagger 2026-11-02], so the console presumably stores the token and you have none to handle.
   - **Your own Slack app.** Only if the console asks you for a bot token. Create an app at the Slack developer site, **From scratch**, in the test workspace. Bot token scopes: the October integration was granted `chat:write`, `commands`, `mpim:write`, `mpim:read`, `users:read.email`, `users:read`, `team:read`, `channels:read`, `im:write`, `im:history` [measured 2026-10-12, from the Ping support report; the short form in AGENT-APPROVALS-DEMO.md is `chat:write`, `im:*`, `channels:read`]. Request what the console's screen lists; if it lists fewer, add only those. Install to the workspace. (WRITE: Slack side, for the install and for creating the app.)
4. **Add the bot to the test channel** (WRITE: Slack side): in the channel, `/invite @<bot name>`. Confirm the bot's join message is visible in the channel (October's confirmation, [measured 2026-10-12]).
5. **Store the bot token, if you have one (own-app shape only; WRITE: Bitwarden, owner).** Bitwarden item **`Slack - Privilege approvals bot (<owner login>)`**: the token in the password field; the note holds the app's admin page address (the Slack developer site, never the workspace URL), "token lives only in this item and in the console's Slack integration", and the revoke date. Never put the token in chat, a file in a repo, a screenshot or a shell history. Copy it from the Bitwarden app straight into the console field. In the console-driven shape there is nothing to store; note that in the item or skip the item.
6. **Slack user for the approver** (needed for a DM, section 6): note the email address the Slack user has, so you can match it to a Privilege user. Do not write the address down in the repo. The `users:read.email` scope suggests the match is by email [inference, **[unknown]**].

## 4. The console steps (each with what to see)

Do the steps in order; stop at the first step whose "see" does not happen and go to section 5. Each **WRITE** step needs the owner's go first.

**Step 1. Read-only baseline (no WRITE).** Console, **Access Request Approvals > HITL Requests** (`/admin/agent-approvals`). See: the tabs Awaiting, Approved, Rejected, Expired, All, Archive [measured 2026-10-12/13]. Note how many requests exist and clear nothing.

**Step 2. Register the Slack integration (WRITE).** Use **Infrastructure → Integrations → All Integrations → Slack Bot**. Complete OAuth, return to **Integrations → Active** and verify `Status: Success`, as in the measured setup above. A screen that shows a token is a finding; do not screenshot it.

**Step 3. Mark it as an approver-facing workspace (WRITE).** Turn on **Enable HITL**, save it and read back that it persists [December: `Hitl: true`; the `Hitl` boolean was present in the 2026-10-31 and later swagger baselines]. Do not set it by API in this retest.

**Step 4. Record channel registration (read-only in the December flow).** OAuth automatically registered `#general` and `#random`. If the current console offers a channel picker, use its normal console flow; **if no picker appears, do not create API wiring or stop waiting for one**. Record which channels registered automatically. Channel registration is not proof of an approver-visible DM.

**Step 5. Check for optional console subscription settings, but do not invent them.** The December console exposed no notification-subscription control, so none was configured and the request still gained a DM reference. If the current console exposes a separate HITL/approval destination, use it as the console presents it. Never repeat October's API-written subscription, webhook-mode or bot-mode variants: they are known silent for `approvalreqs` and are not needed to establish a native `agentapprovals` DM reference.

**Step 6. Create one held call with invented data (WRITE).** Use the realistic `agentapprovals` path first, exactly as in the December measurement: one synthetic `transfer_funds` through the existing `lab-banking-hitl` door. A hold must return approval required and create an Awaiting entry without executing the tool. Do not retry after a decision during this notification test.

**Historical alternative, not part of this retest:** October created `approvalreqs` through API variants and used an OpenSearch door for an earlier held-call test. Do not start by repeating those experiments; today's pending-request and DM-reference evidence comes from `agentapprovals`.

**Step 7. Watch for delivery (no WRITE).** Start a stopwatch when the request goes Pending. Watch three places:

1. **Slack**: check the intended approver's **PingOne Privilege DM**, as well as any auto-registered public channel. December's reference pointed to a DM; no public-channel request appeared, and the signed-in Slack account could not open that DM. A DM reference does not prove the intended recipient can see or decide the request. Do not test a Slack decision during this notification-only pass.
2. **The request in the console**: open it. See: an event entry for the delivery, and a status that has moved. In October there were **zero events** and the status was never touched [measured 2026-10-12/13].
3. **The Slack delivery evidence on the request** (`SlackMessageTs` on both `approvalreqs` and `agentapprovals` specs, [read 2026-11-30: swagger 2026-11-02]; also `NotifiedLevel`, `ApproverNotifications` on the agent-approval kind). The console may not show it; a read-only `GET` of the request shows it. October: empty on every `approvalreqs` request [measured 2026-10-12/13]. December's `agentapprovals` value was the literal string `notified`, **not a timestamp**; its `ApproverNotifications` entry did contain DM channel/message ids. Neither proves recipient-visible Slack delivery.

Outcome A requires recipient-visible Slack evidence within **10 minutes** (the originally measured channel shape, or a verified approver DM), plus request evidence. A stored channel/message reference alone is outcome C, even with `SlackMessageTs: notified`: that value is not a timestamp. The 10 minutes is our own threshold, not a Ping figure.

**Step 8. Decide it in the console (WRITE, by a person).** Approve (or deny) in **HITL Requests** as the approver user. Never by API: the decision belongs to a person, and our tooling refuses self-approval by design ([AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) demo script step 3). See: a terminal state and the audit showing who decided. Note whether the Slack message changes after the decision (updated, or a follow-up). Deciding from inside Slack is a separate question and **not** part of this retest: a Slack button that calls back into the tenant may need a reachable callback address **[unknown]**.

Record the finish time and write the outcome (A, B or C) at the top of your notes.

## 5. Stop rule, and the evidence if it is still silent

**Stop rule.** Stop when any of these is true: (a) outcome A or C is reached; (b) the realistic held-call path has had **30 minutes** of watching after Pending, with HITL enabled and read back in Step 3, and nothing arrived; (c) any step in section 4 errors in a way this file does not describe. Do not try further wiring variants, a second Slack workspace, Mattermost, or API edits to integration objects: October exhausted that matrix, and a longer matrix proves nothing new. Go to section 7 and clean up.

**Evidence to capture if silent** (all of it already free of secrets; strip ids and hostnames from screenshots before they leave your machine):

1. Date and time (UTC) of each request going Pending and of the end of watching.
2. Privilege version and date from Settings > Release Notes.
3. The Gateways page: node count, each node's type and status, in text (not a screenshot with addresses).
4. The proxy controller `NodeTypes` and `MedusaNodes` values if you ran the optional read (section 2, step 3), compared with October's empty list.
5. Slack integration `Status`, whether the `Hitl` setting was available in the console and whether you set it.
6. The channel registered (yes or no) and the bot's presence in the channel (yes or no).
7. For each request: kind (`approvalreqs` or `agentapprovals`), status at 30 minutes, event list (empty or not), `SlackMessageTs` (empty or not), the approver and requester roles (not their names).
8. A one-line statement of what you did **not** try, per this stop rule.

Add it to the **existing Ping support report**, titled "PingOne Privilege — HITL approval notifications never dispatch (Slack and Mattermost)", as a dated addendum "Retest 2026-MM-DD". Do not invent a path for the report; use the copy you hold. Two questions to add to its four: does notification delivery require a node of a particular type, and does the `Hitl` flag on the Slack integration change which integrations receive HITL notifications, or is it needed for a single integration to deliver at all? Filing with Ping is the owner's step.

## 6. The shared-user question from the deck (proposal, not a decision)

The deck describes a sandbox with only 8 users [Ping claim, UNVERIFIED; relayed from the deck by the owner; no source in our files]. The question: how many Privilege users does a **shared approver** need?

What we know from our own files:

- An approver in the data model is a Privilege user: `ApproverUserID` on the approver notification reference, and `Approvers` on both request kinds; `RequiredApprovals` and `RequireDistinctApprovers` exist on the `agentapprovals` kind only [read 2026-11-30: swagger 2026-11-02].
- The approver must differ from the requester in our demo (self-approval is refused by our tooling, and the demo script uses a separate approver, [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md)). Whether the product itself enforces it is **[unknown]**.
- A DM to an approver needs a Slack identity matched to that user; the match rule is **[unknown]** (the `users:read.email` scope hints at email).

Options (the owner chooses):

| Option | Privilege users used | Cost | Gain |
|---|---|---|---|
| **1. One shared approver user** | 3: requester (custodian), one shared approver, the owner's admin login | Least of the 8; one Slack account must match one user | Simplest. The audit says "the approver", not which person, so "who decided" is blurred |
| **2. One approver per demo persona** | 4 to 5 (requester, admin, two or three named approvers) | Most seats; more Slack identities | Audit names a person; supports `RequireDistinctApprovers` with two approvals (path B, `agentapprovals`, only) |
| **3. A team as the approver** | 3, plus one team object | Depends on a feature we have not seen work | Swagger shows teams gaining a `NotificationSetting` field [read 2026-11-30: swagger diff 2026-10-26 to 2026-10-31]; whether a team can be an approver or a notification target is **[unknown]** |

**Proposal:** run this retest with option 1 (fewest moving parts, three users), and in Step 6 note whether the console lets you pick an approver who is **not** a Privilege user at all; if it does, the seat question largely disappears for a Slack-only approver. Decide option 1 vs 2 for the demo itself after the retest, and only if outcome A or C.

## 7. Cleanup

Run this even when the result is silent.

| Step | Where | WRITE? |
|---|---|---|
| Remove a notification subscription **only if you configured one**; December configured none | Console, the place you set it in Step 5 | **WRITE**, owner's go |
| Remove an auto-registered channel **only if you deliberately want to disconnect it**; not required to close the completed request | Console, Slack channels | **WRITE**, owner's go |
| Remove the Slack integration (or at least turn off its `Hitl` setting) | Console, Slack integration | **WRITE**, owner's go |
| Decide or expire any open test requests; do not delete the audit trail | Console, HITL Requests | **WRITE**, by a person |
| Revoke the bot token: remove the app from the workspace, or delete the Slack app (own-app shape), so the token stops working | Slack side | **WRITE** (Slack) |
| Mark the Bitwarden item revoked with the date, or delete it if it is no longer needed | Bitwarden | owner |
| Delete the test channel and, if nobody else uses it, the free workspace | Slack side | owner |
| Verify: HITL Requests shows no Awaiting test entries; the integration list no longer shows the test integration; the old token fails when tried against Slack by the owner **[unknown, not yet run]** | Console and Slack | read-only |

Record the finish: what you removed, and the version and date, at the top of your notes. If the outcome was A and the owner wants Slack kept for the demo, **do not** clean up the integration; clean up only the requests and move the bot token into its Bitwarden item with an expiry note.

## 8. What the lab covers instead

A real Slack channel for approvals is **planned** in `ai-policies-LAB` [owner-stated plan; not yet recorded in the lab's own files, which today describe Slack rows as simulated and block outbound calls, so it needs a deliberate change there]: the lab's own approval flow posting to a real Slack channel, so a demo can show an approval arriving in Slack without depending on the Privilege console's dispatcher. It would prove the Slack leg and the human decision, **not** that Privilege's native delivery works; the retest above is the only thing that proves that. The current demo line is: **"The current tenant recorded a native approver-DM channel/message reference, but receipt by the intended recipient and Slack-button decisions are not verified; use the console"** ([AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) demo script step 5). October's open-support-case wording belongs to its old-tenant `approvalreqs` history, not to the December `agentapprovals` reference evidence. Our failed test is also recorded in [features row 29](../docs/privilege-agent-features.md).

## What this file does not do

- It does not run anything, call any API, or use any credential.
- It does not decide the seat question, whether Slack buttons can decide a request, or whether Teams is an option (Teams is not in the release notes we hold).
- It does not claim the root cause of October's silence. The empty node list is a measured fact; its being the cause is a candidate.
