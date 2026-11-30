# How To Set Up the Shared Privilege Demo (SE1)

Shared PingOne Privilege stays online for all SEs. Demo Engineering hosts the multi-tenant environment; you bring local Admin and End User machines (or Windows 11 VMs), complete onboarding once, snapshot, then run the script from the in-app hub.

**In-app hub:** `/privilege-demo` (Setup checklist + Script acts)

## Prerequisites

- PingIdentity SE mailbox (`{seemail}@pingidentity.com`) — reset and MFA codes land here
- Dedicated Chrome profile (passkeys / MFA are profile-bound)
- Two machines or local Windows 11 VMs: **Privilege Admin** and **Privilege End User**
- Client tools on those machines (or your Mac if used as one persona): SSH, Windows App (RDP), MySQL client, PostgreSQL client, kubectl, AWS CLI, GCloud CLI, Azure CLI, Git (agent install includes Git)

**Available today:** Agent-based Admin and End User  
**Coming soon:** SSO / agentless Admin and End User

AWS target configuration is already done for you (Demo Engineering videos). GCP TBD. AIC WF → Privilege (HRLite hire / provision / certify) is coming.

## Accounts and environments

Replace `{seemail}` with your prefix (example: `david.lee`).

| Role | Username | Environment |
|------|----------|-------------|
| Platform Admin | `{seemail}+p1privilege@pingone.com` | [Admin](https://console.pingone.com/?env=88d79a9c-0dfe-4817-97aa-905bad9ca502) |
| Privilege Admin | `{seemail}+AgentAdmin@pingone.com` | [Agent](https://console.pingone.com/?env=a32ebaed-d454-4f5a-9575-697cfcb6f822) |
| Privilege End User | `{seemail}+AgentEndUser@pingone.com` | Same Agent env |

**Groups (already created):** `AgentPrivilege` (app access), `Approver` (approve in User view). Dynamic groups were not supported as of 2026-06-01 — members must be static.

---

## Steps

### 1. Reset Platform Admin password

1. Open a **new Chrome profile**.
2. Open the [Admin environment](https://console.pingone.com/?env=88d79a9c-0dfe-4817-97aa-905bad9ca502).
3. Click **Forgot Password**.
4. Enter `{seemail}+p1privilege@pingone.com` → **Submit**.
5. From email, paste the recovery code, set a memorable password → **Save**.

### 2. Enroll MFA for Platform Admin

1. When prompted, **Begin MFA Enrollment**.
2. Prefer **email** MFA if you switch browsers often (passkeys stay on one profile).

### 3. Open the Agent environment

1. Open [Agent environment](https://console.pingone.com/?env=a32ebaed-d454-4f5a-9575-697cfcb6f822) (or Manage it from Admin).
2. Confirm **Services → Privilege** is present (Agent mode — onboard via onboarding links).

### 4. Grant Privilege Administrator to AgentAdmin

1. As Platform Admin in the Agent env, open user `{seemail}+AgentAdmin@pingone.com`.
2. **Grant Roles** → **PingOne Privilege Administrator** on the Agent environment.

Without this role, AgentAdmin only sees User view.

### 5. Generate onboarding links

For `{seemail}+AgentAdmin@pingone.com`, then `{seemail}+AgentEndUser@pingone.com`:

1. **Services → Privilege → Generate Onboarding Link**.
2. Copy the link and open it **on the VM for that persona**.
3. Do **not** open Privilege in the browser until the agent is installed.

An install email is also sent. MDM offline generation is roadmap.

### 6. Install the Privilege Agent (each VM)

1. Choose **Download for Windows** or **Download for Apple macOS (Arm64)**.
2. Install (elevate to Administrator on Windows).
3. Wait until status shows Connecting and Key Store is **Key Ring** (Windows) or **Secure Enclave** (Mac).
4. In the browser: **Launch Agent** → **Always Allow** → **Open** (do not press Return — that cancels).
5. Confirm **User Onboarded Successfully**.

Open Console from the tray icon when Connected. Switch Admin ↔ User view in the top right when the Privilege Administrator role is present.

### 7. MFA for AgentAdmin and AgentEndUser

For each persona (as Platform Admin in Agent env):

1. **Users** → user → **Reset Password** (show and copy).
2. Self Service URL for the Agent env → sign in with the temp password → change password.
3. **Authentication → Add Method → PingID Mobile App** → scan QR.
4. Optional PingID labels: Issuer `BXShared`, Account Name `BX`.

### 8. Sync clocks and snapshot

1. On each VM: Adjust date and time → **Sync now** (skewed clocks break demos).
2. Shut down → take a snapshot with a clear description.
3. After boot, start **PingOne Privilege** from the desktop before presenting.

---

## After setup

Use **`/privilege-demo`** → **Script** for the AWS AppRole, four-eyes approve, S3, VPC bundle, kill switch / sudo, and optional Kubernetes acts.

## Shared-demo layout (the hosted side)

> **Source and status.** This section describes the layout of the hosted shared demo as given in Ping's internal release deck of 2026-11-23, in our own words. Every statement here is a **Ping claim, UNVERIFIED on our tenant**: we have not seen this VM, its ports or its personas. Hosts, addresses and tenant details are deliberately left as placeholders (`<hosted-vm>`, `<gateway-host>`). It differs from our own SE cluster setup ([A2A demo and setup](A2A-DEMO-AND-SETUP-OUR-ENVIRONMENT.md)), which runs the gateway on Kubernetes.

### What runs on the hosted VM

One Linux VM in a public subnet carries everything the demo needs on the server side:

| Piece | Port | What it is |
|---|---|---|
| AI Gateway | 8623 | The Privilege AI gateway, run in Docker. The one door every hop below passes through. On our own gateways 8623 is the MCP and OAuth listener ([local Docker notes](GATEWAY-LOCAL-DOCKER.md)) |
| Node sensor | - | The workload sensor for the box itself ([Kubernetes sensor guide](SENSOR-KUBERNETES-GUIDE.md) is the nearest doc we own) |
| ollama | - | Local model runtime (our reading: gives the demo a model with no cloud account) |
| Main agent | 3001 | The user-facing agent. Our reading: the only agent port exposed to the outside |
| Worker agent | 4001 | Our reading: a second agent the main agent calls (agent-to-agent) |
| MCP demo server | 4002, path `/mcp` | The tool server the agents call |

Inbound ports opened on the VM's security group, per the deck: **8623** (gateway), **8680** (labelled "Controller" in the deck) and **3001** (the hosted main agent). The worker agent and the MCP demo server are not in that list, so our reading is that they are reached from inside the VM or through the gateway. **Open question:** the deck labels 8680 "Controller", which could be read as the Endpoint Controller. Our own notes list 8680 as a gateway mesh and proxy port ([Ping configuration reference](PingOne-Privilege-MCP-Gateway-Configuration.md)). We have not established that the two are the same thing, so do not tell a customer which component answers on 8680 until you have asked the Demo Engineering owners.

### The two personas and their endpoint pieces

The deck uses the same two personas as the setup steps above (`AgentEndUser` and `AgentAdmin`). Each persona's machine (Mac, Windows or Linux) carries five pieces: a coding agent, an LLM client, an MCP client, the **Endpoint Controller** (the workstation component of Personal Agents, see the act below) and the **browser extension**. The Privilege Agent from step 6 is not on the deck's list of persona pieces. How it sits next to the Controller on the same machine is not stated and is **UNVERIFIED**.

### The PingOne environment shape

- A group set that drives who may do what: approvers, accountants, developers, sales, and a group used to deny one named assistant. The groups from this guide (`AgentPrivilege`, `Approver`) are the ones we have seen; the rest are named in the deck only.
- PingOne MFA for the workforce users (our step 7 uses PingID for the same purpose).
- PingOne Privilege enabled in that environment.

### The four hops

The deck says the agents hold **no provider keys** because the gateway injects the real credential on the way out, so the two model hops (2 and 3) pass the gateway. Whether hops 1 and 4 also do is our reading, not the deck's ([LLM routing and virtual keys](GATEWAY-LLM-ROUTING-AND-VIRTUAL-KEYS.md) is how we show this on our tenant).

```text
 persona machine ----> main agent (3001, hosted)
                           |  1. agent-to-agent   --> worker agent (4001)
                           |  2. main-to-model    --> model (ollama or a provider)
                           |  4. agent-to-tools   --> MCP demo (4002/mcp)
                      worker agent
                           |  3. worker-to-model  --> model
                (our reading: every arrow passes the AI Gateway on 8623)
```

| Hop | What to show | Where we already document it |
|---|---|---|
| 1. agent to agent | The main agent calls the worker. On our own gateway the call is authenticated and logged | [A2A through the gateway](GATEWAY-AGENT-TO-AGENT-A2A.md) |
| 2. main agent to model | A model call with a virtual key; no provider key in the agent | [LLM routing and virtual keys](GATEWAY-LLM-ROUTING-AND-VIRTUAL-KEYS.md) |
| 3. worker agent to model | The same, from the worker (our reading: with its own key and policy) | same |
| 4. agent to tools | A tool call to the MCP demo; the policy decides which tools are listed | [Connecting an MCP client](GATEWAY-CONNECTING-AN-MCP-CLIENT.md) |

Which hops use the gateway's agent-to-agent feature and which go direct is **UNVERIFIED**; the diagram is our reading of the deck's list of four.

## Build your own demo (enablement variant)

> Same status as above: the shape is a Ping claim, UNVERIFIED on our tenant. The steps that are done and observed are in the linked docs.

A colleague who wants a private copy of this layout instead of the shared one needs:

- **Their own PingOne environment** with PingOne Privilege.
- **Docker** (the deck names Docker Desktop; any Docker runtime that runs the gateway image should do, which we have not tested).
- **ollama**, with a small model pulled.
- **Their own gateway node**, enrolled to their environment and published under a hostname they control (`<gateway-host>`). Enrolling is in [New demo environment](NEW-DEMO-ENVIRONMENT.md), step 3, including the Host IP trap. That doc is written for a Kubernetes chart install; a gateway run in plain Docker on a VM uses the console's Docker command instead, which we have not tested.
- **Postman** (or another MCP client) to call the MCP demo through the gateway ([Connecting an MCP client](GATEWAY-CONNECTING-AN-MCP-CLIENT.md)).

**Enabling Privilege in a brand-new PingOne environment is not documented here, and we have not done it.** [New demo environment](NEW-DEMO-ENVIRONMENT.md) states the same gap (its status table marks this row "Not documented anywhere in this repository, and not done by us"). Ask Ping or your Privilege contact first; everything above assumes the environment already has Privilege and a console you can sign in to.

## Act: Personal Agents (Endpoint Controller needed)

> **Needs the Endpoint Controller on a real machine.** Our own tenant has none, so nothing in this act has been run by us. Every product statement is a **Ping claim, UNVERIFIED on our tenant**, from the 2026-11-23 deck, in our words. Do not present it as measured.

**What it is.** Personal Agents are the AI tools people install and run themselves (desktop assistants, IDE extensions, local models, MCP servers, browser AI sites), as opposed to agents your platform team deploys. Ping claims one product view covers them with discovery first and enforcement second, using the Endpoint Controller on workstations and the browser extension, plus a node sensor for Kubernetes and Docker hosts.

**What to show on a Mac that has the Controller:**

1. **Zero-touch onboarding.** Ping claims a device-management tool (Jamf or Intune) can hand the Mac a one-time onboarding link and the Controller registers itself at startup, with nobody clicking through. Contrast with step 5 above, where a person opens a per-persona onboarding link by hand.
2. **Discovery.** Ping claims six sensors, each answering a different question:
   - network behaviour: which AI service a connection belongs to
   - local model runtimes: what is listening and which process owns it, found on the machine itself
   - endpoint inventory: installed AI apps, IDE extensions, processes, and whether a provider key is present
   - MCP servers: configuration files, local runtime probes and localhost MCP responses, correlated
   - browser activity: AI sites used, API calls, embedded AI extensions and consent grants
   - Kubernetes workloads: a per-node sensor ties a process to its pod
   - Platform and browser coverage claimed: macOS, Windows, Linux; Chrome, Edge, Firefox, Safari. The Mac walk-through only proves macOS.
3. **Artifact scanning.** Ping claims the scan reads agent skills, plugins, instruction files and hooks, not only running processes. Show one of each if the Mac has them.
4. **Audit, then enforce.** Ping claims enforcement is opt-in, begins in audit mode, and can be scoped to a group of machines. Modes: off, audit, enforce. Actions: warn, allow, monitor, deny. Show a finding in audit mode first and say what would have been denied; only then switch a scoped group to enforce. Claimed enforcement surfaces: Windows (blocking process start and filtering traffic), macOS (policy through a system network extension), browsers (requests to denied AI destinations, including AI embedded in a workspace), Kubernetes (ending disallowed processes, only in namespaces you name). On a Mac, only the macOS and browser surfaces are in play.

**What this act does not prove.** It does not show our tenant enforcing anything. It does not confirm the counts or signature numbers in the deck (we do not quote them). How the Controller relates to the Privilege Agent on the same Mac is unknown to us; check before installing both on a snapshot you care about.

**Related.** The design behind it for a customer audience: [On users' personal agent design](../docs/personal-agent/On-Users-Personal-Agent-Design.md). The closest thing we have run is the Kubernetes sensor ([Sensor enforcement](../docs/privilege-agent-features.md), row 21), which is the workload half, not the workstation half.

**Standalone lab (planned).** A mock-first lab, `personal-agents-LAB`, is planned to let a presenter walk this act without a Controller. It is being built and **is not published yet**; there is no repository to link. When it ships, replace this paragraph with its link.

## Troubleshooting

| Issue | Fix |
|-------|-----|
| Sessions fail oddly | Sync VM clock |
| No Admin view | Missing Privilege Administrator role on AgentAdmin |
| Launch cancels | Mouse-click Open; Enter selects Cancel |
| Passkey missing elsewhere | Same Chrome profile |
| Policy gone after approve | Do not click Close after creating auto-approve policy |

## Source

Adapted from Demo Engineering **SE1 — Privilege Shared Demo** (shared MT, agent-based personas).
