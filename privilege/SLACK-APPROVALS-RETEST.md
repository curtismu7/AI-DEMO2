# Slack approval delivery: owner retest runbook

November 30, 2026 · runbook, **not yet run**

Status: drafted 2026-11-30 from our own records only. Nothing in this file was run against a tenant, a Slack workspace or any API; every step below is for the owner to run. Audience: the owner, at the keyboard, console first. No secret, tenant id, workspace URL or channel id belongs in this file or in the repo.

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
2. **A new `Hitl` flag.** The swagger baseline dated 2026-10-31 adds `Hitl` to the Slack integration spec. Its full description: it "marks this integration as an approver-facing workspace: HITL gate notifications fan out to every integration with this flag set, not just the first one that can deliver" [read 2026-11-30: absent from the 2026-10-26 baseline, the earliest we hold, present from 2026-10-31]. That wording suggests the flag widens *which* integrations are notified; it does not show the flag is a precondition for any delivery (hypothesis, **[unknown]**). The October report does not say whether our integration carried it. It is the one new setting we can control. Whether the console exposes it as a toggle is **[unknown]**.
3. **The tenant itself.** All October measurements are from the tenant we used then. The gateways and the console moved to a new tenant on 2026-11-24 ([CURRENT-CONFIGURATION.md](CURRENT-CONFIGURATION.md), "move done"), probably on a newer Privilege version. So the retest compares across tenants: October's result is a comparison point, not a like-for-like baseline.

| Outcome | What you see | What it means | What we do |
|---|---|---|---|
| **A. Delivery works** | A bot message in the test channel within 10 minutes of a request going Pending, the request records the Slack message timestamp, and an event appears | The deck claim holds on our tenant. Record which of nodes, `Hitl` or the Slack path made the difference | Update [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) and features row 8; the demo may then show Slack, with the console path as backup |
| **B. Still silent** | No message, no timestamp, no event after the stop rule in section 5 | Delivery is still not demonstrable. October's finding stands with one more data point (today's node list and `Hitl` state), taken on a different tenant than October's, so it is not a like-for-like confirmation | Stop. Add the evidence to the existing Ping support report. Keep the console path as the demo and say "delivery is an open Ping support case" |
| **C. Partial** | A message arrives for one request path but not the other, arrives with no timestamp recorded, or arrives late (after 10 minutes but inside the 30-minute watch; record the delay) | Delivery works on a narrower path than the deck implies | Record exactly which path; do not generalise |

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
7. **A HITL door exists to test with.** The October fallback demo used an OpenSearch door with a hold policy; the hold policy is named `lab-opensearch-hitl-hold` ([NAMING-CONVENTION.md](NAMING-CONVENTION.md) change log, 2026-11-28, restored and renamed then). Confirm the door and the hold policy exist in the console. This retest creates **no** new door, key or policy; if you decide to, follow NAMING-CONVENTION.md and update it in the same change.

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

**Step 2. Register the Slack integration (WRITE).** Console, the Slack integration screen. The menu label for integrations was not recorded in our docs; write down the exact path you used in your notes (this is the first thing to add back to this file). Add Slack, complete the OAuth install or paste the bot token (section 3, step 3). See: integration `Status` = `Success` [measured 2026-10-12 as the October result], the workspace name shown, **no** token shown anywhere on screen (a screen that shows the token is a finding; do not screenshot it).

**Step 3. Mark it as an approver-facing workspace (WRITE).** If the integration screen has a toggle or field for HITL, approvals or "approver workspace", turn it on [read 2026-11-30: `Hitl` boolean on the Slack integration spec, swagger 2026-10-31 and later; whether the console shows it is **[unknown]**]. See: the setting saved and shown on re-open. If there is no such control, write "no console control for Hitl" in your notes and continue; do not set it by API in this retest (October's lesson: API-only wiring is not a demoable path).

**Step 4. Register the channel (WRITE).** Choose the test channel through the console's own channel picker. See: a channel entry with the channel's name, and no error. Keep the channel id out of the notes you share.

**Step 5. Wire the notification subscription (WRITE).** Use the console's own wiring, which was the "select channel" action in October (it wrote a server-level subscription to the channel in webhook mode, [measured 2026-10-12]). If the console has a separate setting for where HITL or approval notifications go, point it at the test channel. See: the subscription or setting persisted on re-open. If the console's own flow offers a bot-mode or node-level setting for where notifications go, use it as the console presents it (October set the bot-mode channel reference by API, not through the console screens, so the console's own path may not have been exercised). Do **not** set any of these by API in this retest, and do not repeat October's API-written variants; they are known silent for `approvalreqs`.

**Step 6. Create one approval request with an invented action (WRITE).** Two paths exist; run **path A first**, and path B only if A is silent or as the second data point:

- **Path A: an access request in the HITL Requests flow** (the object kind `approvalreqs`). Use an invented action, for example `create_transfer` of an invented amount on a governed demo door (October's example used the hostile-mcp-governed app, [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md); the OpenSearch hold door in pre-check 7 is the path B door), requested by a demo user, with one approver who is **not** the requester, and a one-hour expiry (the October demo shape, [AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) step 1). Whether the console UI can create this request, or whether it needs the console API, is **[unknown]**; October created these by API with the console's own minimal payload. If it needs the API, use the `privilege-console-api` skill route and the same minimal payload. See: status moves New to Pending [measured 2026-10-12/13] and the request appears under the Awaiting tab.
- **Path B: a held call** (the object kind `agentapprovals`). Call the HITL door's search tool from an MCP client; the hold policy turns the call into an approval request instead of an answer [measured 2026-10-13: call, HOLD, approve in the console, retry, results]. This path needs no hand-built payload and is the realistic one. See: a tool result saying approval is required, then a new entry under Awaiting.

**Step 7. Watch for delivery (no WRITE).** Start a stopwatch when the request goes Pending. Watch three places:

1. **Slack**: a bot message in the test channel. See: a message naming the request, the requester and the action (exact layout **[unknown]**; the October expectation was a message with Approve and Deny actions).
2. **The request in the console**: open it. See: an event entry for the delivery, and a status that has moved. In October there were **zero events** and the status was never touched [measured 2026-10-12/13].
3. **The Slack message timestamp on the request** (`SlackMessageTs` on both `approvalreqs` and `agentapprovals` specs, [read 2026-11-30: swagger 2026-11-02]; also `NotifiedLevel`, `ApproverNotifications` on the agent-approval kind). The console may not show it; a read-only `GET` of the request shows it. See: a non-empty timestamp. October: empty on every `approvalreqs` request [measured 2026-10-12/13]; the field is called `RequestStaus.SlackMessageTs` in the October report; for `agentapprovals` no October value is recorded.

Pass is outcome A in section 1: message in channel within **10 minutes**, plus a non-empty timestamp or a console event (the 10 minutes is our own threshold, not a Ping figure). The message alone, with an empty timestamp, is outcome C.

**Step 8. Decide it in the console (WRITE, by a person).** Approve (or deny) in **HITL Requests** as the approver user. Never by API: the decision belongs to a person, and our tooling refuses self-approval by design ([AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) demo script step 3). See: a terminal state and the audit showing who decided. Note whether the Slack message changes after the decision (updated, or a follow-up). Deciding from inside Slack is a separate question and **not** part of this retest: a Slack button that calls back into the tenant may need a reachable callback address **[unknown]**.

Record the finish time and write the outcome (A, B or C) at the top of your notes.

## 5. Stop rule, and the evidence if it is still silent

**Stop rule.** Stop when any of these is true: (a) outcome A or C is reached; (b) both path A and path B have each had **30 minutes** of watching after Pending, with Step 3 done if the console offers it, and nothing arrived; (c) any step in section 4 errors in a way this file does not describe. Do not try further wiring variants, a second Slack workspace, Mattermost, or API edits to integration objects: October exhausted that matrix, and a longer matrix proves nothing new. Go to section 7 and clean up.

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
| Remove the notification subscription or setting for the test channel | Console, the place you set it in Step 5 | **WRITE**, owner's go |
| Remove the channel registration | Console, Slack channels | **WRITE**, owner's go |
| Remove the Slack integration (or at least turn off its `Hitl` setting) | Console, Slack integration | **WRITE**, owner's go |
| Decide or expire any open test requests; do not delete the audit trail | Console, HITL Requests | **WRITE**, by a person |
| Revoke the bot token: remove the app from the workspace, or delete the Slack app (own-app shape), so the token stops working | Slack side | **WRITE** (Slack) |
| Mark the Bitwarden item revoked with the date, or delete it if it is no longer needed | Bitwarden | owner |
| Delete the test channel and, if nobody else uses it, the free workspace | Slack side | owner |
| Verify: HITL Requests shows no Awaiting test entries; the integration list no longer shows the test integration; the old token fails when tried against Slack by the owner **[unknown, not yet run]** | Console and Slack | read-only |

Record the finish: what you removed, and the version and date, at the top of your notes. If the outcome was A and the owner wants Slack kept for the demo, **do not** clean up the integration; clean up only the requests and move the bot token into its Bitwarden item with an expiry note.

## 8. What the lab covers instead

A real Slack channel for approvals is **planned** in `ai-policies-LAB` [owner-stated plan; not yet recorded in the lab's own files, which today describe Slack rows as simulated and block outbound calls, so it needs a deliberate change there]: the lab's own approval flow posting to a real Slack channel, so a demo can show an approval arriving in Slack without depending on the Privilege console's dispatcher. It would prove the Slack leg and the human decision, **not** that Privilege's native delivery works; the retest above is the only thing that proves that. Until the retest returns outcome A, the demo line stays: **"Delivery is an open Ping support case; today the approver is notified in the console"** ([AGENT-APPROVALS-DEMO.md](AGENT-APPROVALS-DEMO.md) demo script step 5). Our failed test is also recorded in [features row 29](../docs/privilege-agent-features.md).

## What this file does not do

- It does not run anything, call any API, or use any credential.
- It does not decide the seat question, whether Slack buttons can decide a request, or whether Teams is an option (Teams is not in the release notes we hold).
- It does not claim the root cause of October's silence. The empty node list is a measured fact; its being the cause is a candidate.
