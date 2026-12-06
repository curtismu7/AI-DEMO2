import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import useDividerDrag from "../hooks/useDividerDrag";
import StaticFlowDiagram from "../components/StaticFlowDiagram";
import EmbeddedFlowDiagram from "../components/EmbeddedFlowDiagram";
import { NHI_ENTITY_DIAGRAM, NHI_CHECK_DIAGRAM } from "../config/privilegeNhiDiagrams";
import "./PrivilegeMcpLearningPage.css";
import PageHeader from '../components/common/PageHeader';
import { PingPage, SimBanner, PageFrame, Section, CardGrid, Card, StatusChip, KvList } from "../components/pingUi";

// The request flow, as a walkthrough: the shared Play/Step bar and movie reel
// come with StaticFlowDiagram (walk drives them). Replaces the hand-built
// three-box div chain — same story, now steppable and consistent with every
// other diagram page.
const PFL_NODES = [
  { id: "client", group: "user", label: "MCP Client", sub: ["BFF · LM Studio · Postman"], x: 40, y: 130 },
  { id: "gw", group: "gateway", label: "Load balancer + 3 gateway nodes", sub: ["sign-in · policy · audit"], x: 400, y: 130 },
  { id: "server", group: "resource", label: "Backend MCP Server", sub: ["in-cluster or sidecar"], x: 800, y: 130 },
];

const PFL_EDGES = [
  ["client", "gw", "One public URL", { detail: "Every client points at mcpgw.ai-demo.ping-devops.com — one door, three gateway nodes behind it." }],
  ["gw", "server", "Policy-gated proxy call", { detail: "The gateway signs the client in, checks policy, and only then proxies to the backend server." }],
];

const PFL_WALK = [
  {
    title: "Client connects", label: "One public URL",
    nodes: ["client", "gw"], edges: [0],
    lines: [{ who: "MCP Client", text: PFL_EDGES[0][3].detail }],
  },
  {
    title: "Gateway gates the call", label: "Policy-gated proxy call",
    nodes: ["gw", "server"], edges: [1],
    lines: [{ who: "Gateway", text: PFL_EDGES[1][3].detail }],
  },
];

const PFL_GROUPS = {
  user: { label: "User", bg: "var(--th-status-info)" },
  gateway: { label: "Gateway", bg: "var(--th-status-warning)" },
  resource: { label: "Resource server", bg: "var(--th-border-strong)" },
};

const ARCH_SECTIONS = [
  {
    id: "overview",
    label: "Overview",
    icon: "\u{1F3D7}\uFE0F",
  },
  {
    id: "demo",
    label: "How to Demo",
    icon: "\u{1F4BC}",
  },
  {
    id: "architecture",
    label: "Architecture",
    icon: "\u{1F9E9}",
  },
  {
    id: "nhi",
    label: "Non-human identity",
    icon: "\u{1F511}",
  },
  {
    id: "install",
    label: "Installation",
    icon: "\u{1F4E6}",
  },
  {
    id: "config",
    label: "Configuration",
    icon: "\u2699\uFE0F",
  },
  {
    id: "console",
    label: "Console Setup",
    icon: "\u{1F5A5}\uFE0F",
  },
  {
    id: "policies",
    label: "Policies",
    icon: "\u{1F6E1}\uFE0F",
  },
  {
    id: "troubleshooting",
    label: "Troubleshooting",
    icon: "\u{1F527}",
  },
  {
    id: "reference",
    label: "Reference",
    icon: "\u{1F4DA}",
  },
];

export default function PrivilegeMcpLearningPage({ embedded = false }) {
  const [activeSection, setActiveSection] = useState("overview");
  const navigate = useNavigate();
  const { size: navWidth, handleProps: navHandleProps } = useDividerDrag({
    min: 180,
    max: 400,
    initial: 220,
    storageKey: "plp-sidebar-width",
  });

  // Jump to a section and move focus to its heading, so Tab continues from the section instead of the nav.
  const scrollTo = (id) => {
    setActiveSection(id);
    const heading = document.getElementById(id);
    if (!heading) return;
    heading.setAttribute("tabindex", "-1");
    heading.scrollIntoView?.({ behavior: "smooth", block: "start" });
    heading.focus({ preventScroll: true });
  };

  return (
    <PingPage className={`plp-page${embedded ? " plp-page--embedded" : ""}`}>
      <SimBanner data-testid="plp-banner">
        <strong>WRITTEN GUIDE</strong> — nothing on this page calls a gateway, PingOne or the Privilege console. It is
        hand-written text about the AI Agent Gateway; the host names, release names, cluster names and tenant ID in it are
        typed in and are not read from the running gateway, so check them before you rely on them. The diagrams animate a
        scripted walk-through, not live traffic. To make real calls, use the Privilege MCP Client page.
      </SimBanner>
      <PageHeader className="plp-header" back={{ to: "/privilege-mcp-client", label: "Back to Privilege MCP Client" }} title="AI Agent Gateway" summary="Just-in-time, least-privilege access control for MCP servers — hiding backend credentials from AI agents while enforcing tool-level policies with full audit." />

      <PageFrame>
      <div className="plp-layout" style={{ "--plp-nav-w": `${navWidth}px` }}>
        <nav className="plp-sidebar" aria-label="Guide sections">
          {ARCH_SECTIONS.map((s) => (
            <button
              type="button"
              key={s.id}
              className={`plp-nav-item ${activeSection === s.id ? "plp-nav-item--active" : ""}`}
              aria-current={activeSection === s.id ? "true" : undefined}
              onClick={() => scrollTo(s.id)}
            >
              <span className="plp-nav-icon" aria-hidden="true">{s.icon}</span>
              {s.label}
            </button>
          ))}
        </nav>

        <div className="divider-drag-handle plp-divider" aria-label="Resize section navigation" {...navHandleProps} />

        <div className="plp-content">
          {/* ─── Overview ─── */}
          <Section id="overview" kicker="1 · Overview" title="Overview">
            <p>
              AI Agent Gateway is an inline security gateway that enforces
              just-in-time, least-privilege access to MCP (Model Context Protocol) servers.
              It is the recommended approach for workforce and personal-assistant MCP use
              cases where the primary requirement is <strong>MCP access governance</strong>:
              controlling which MCP servers, tools, prompts, and resources a user can access,
              under what approvals, for how long, and with what audit trail.
            </p>

            <h3 className="pu-h3">Privilege vs PingOne Agent Gateway — when to use which</h3>
            <CardGrid>
              <Card title="AI Agent Gateway">
                <div className="pu-status-line"><StatusChip tone="info">Near the agent</StatusChip></div>
                <p className="pu-note">MCP access governance, JIT approvals, time-bound access, credential
                  protection, tool-level audit. Sits near the agent/client.</p>
              </Card>
              <Card title="PingOne Agent Gateway MCP Security Gateway">
                <div className="pu-status-line"><StatusChip tone="neutral">Near the backend</StatusChip></div>
                <p className="pu-note">Downstream token mediation, introspection, transformation,
                  audience/resource handling, RFC 8693 enforcement. Sits near the backend MCP server.</p>
              </Card>
            </CardGrid>

            <h3 className="pu-h3">What it does</h3>
            <ul>
              <li>Enforces per-user, per-tool access policies on every MCP request</li>
              <li>Hides backend MCP server credentials from AI agents and clients</li>
              <li>Inserts the credentials an MCP server needs into upstream calls, without
                exposing them to the agent</li>
              <li>Provides complete audit trail: tool names, arguments, progress tokens</li>
              <li>Supports approval workflows and time-windowed access grants</li>
              <li>Works in agentless mode (SSO only, no endpoint agent required)</li>
            </ul>

            <h3 className="pu-h3">What this demo runs today</h3>
            <ul>
              <li>Three gateway nodes on Kubernetes behind one load balancer and one public URL:{" "}
                <code>{"https://mcpgw.ai-demo.ping-devops.com/<AppName>/mcp"}</code></li>
              <li>Each MCP server is registered once in the Privilege console as an Agentic App</li>
              <li>Clients sign in with PingOne through the gateway. No client ID or secret is
                configured on the client: it discovers the gateway, registers itself and runs PKCE</li>
              <li>This page&apos;s client, LM Studio and Postman all use the same URL</li>
            </ul>

            <h3 className="pu-h3">Agent-to-agent (A2A)</h3>
            <ul>
              <li>The same gateway fronts agents as well as MCP servers. An agent is registered as a
                Remote Agent app and called at <code>{"https://<gateway>/<AppName>/a2a"}</code></li>
              <li>A calling agent has no browser to sign in with, so it presents an agent key from
                Agent Privilege &gt; Agent Registry. The key carries scopes (<code>llm</code>,{" "}
                <code>mcp</code>, <code>a2a</code>), an allowed model and the apps it may reach</li>
              <li>The gateway checks the key, the scope and the policy on every hop, and its guardrail
                screens agent messages and tool results</li>
              <li>See it run: the A2A tab on the{" "}
                <a href="/privilege-a2a">gateway client</a>, the
                Agent-to-agent tab on{" "}
                <a href="/privilege-gateway-topologies">Privilege Gateway Topologies</a>, and Demo
                Step 26 for a three-deep agent chain</li>
            </ul>
          </Section>

          {/* ─── How to demo ─── */}
          <Section id="demo" kicker="2 · How to Demo" title="How to Demo (Business Value)">
            <p>
              The story in one line: <strong>the agent gets exactly the tools this person is
              allowed, for as long as they are allowed, and never holds a backend credential</strong>.
              Everything below runs from the Privilege MCP Client page behind this guide.
            </p>

            <h3 className="pu-h3">What the buyer cares about</h3>
            <TableBlock
              headers={["Business value", "What to show", "The proof on screen"]}
              rows={[
                [
                  "Stop credential sprawl in AI tools",
                  "The MCP client is configured with a URL and nothing else",
                  "No client ID, secret or API key anywhere in the client. The person signs in with PingOne; the gateway holds the backend credentials.",
                ],
                [
                  "Least privilege per person, per tool",
                  "Get MCP Tools as a user with a narrow policy",
                  "The tool list is only what the policy grants. A tool outside it is refused with 403.",
                ],
                [
                  "Access that expires on its own",
                  "A time-boxed policy in the Privilege console",
                  "When the window closes the same call is denied, with no change on the client or the MCP server.",
                ],
                [
                  "An audit trail a reviewer can use",
                  "Privilege console, Activity Logs, after a tool call",
                  "The named user, the tool and its arguments are recorded for every call.",
                ],
                [
                  "Works with the AI tools people already use",
                  "The same URL in LM Studio or Postman",
                  "No code change and no plugin: any MCP client that supports OAuth connects.",
                ],
                [
                  "No change to the MCP server",
                  "The backend registered with Auth Mode None",
                  "The server is unchanged and unreachable from outside; the gateway is the only way in.",
                ],
                [
                  "Scales out behind one address",
                  "Three gateway nodes, one URL, one registration",
                  "The X-Served-By response header names the node that answered. It is not shown on this page: use curl -i against the client URL.",
                ],
              ]}
            />

            <h3 className="pu-h3">Demo script (about 5 minutes)</h3>
            <ol>
              <li><strong>Set up the problem.</strong> In the <em>Path</em> picker choose{" "}
                <em>Direct to MCP</em> and press Get MCP Tools. The server still checks who you
                are, but no per-tool policy is applied, nothing is denied and nothing is
                recorded. Privilege is not in this path.</li>
              <li><strong>Put the gateway in the path.</strong> Switch Path to{" "}
                <em>Agent Privilege</em> and sign in with PingOne. Open Settings to show the
                OAuth Client ID field is empty: the client registered itself and the person
                authenticated.</li>
              <li><strong>Show least privilege.</strong> The tool list loads on its own after
                sign-in. It holds only the tools the policy grants; tools outside the policy
                are not listed at all.</li>
              <li><strong>Call a tool.</strong> Press Run on a tool in the Tools tab. The TRACE
                tab shows the request going to the gateway URL, and RESULTS shows the data.
                The client never addresses the backend.</li>
              <li><strong>Show a denial.</strong> Switch to an app with no policy for this user.
                The page reports that the gateway said <code>403 Forbidden</code>. Open the
                Privilege console to show why.</li>
              <li><strong>Show the audit.</strong> In the console, open Activity Logs and find
                the calls you just made, with the user, tool and arguments.</li>
              <li><strong>Show it is not our client.</strong> Paste the same URL into LM Studio,
                sign in, and ask the model a question that uses the tool.</li>
            </ol>

            <Note tone="info" title={<>Before the demo</>}>
              <ul>
                <li>Check that the policy on the app you will use has not expired. An expired
                  policy denies exactly like a missing one.</li>
                <li>Sign in once ahead of time in each client. Registrations survive a gateway
                  restart (they are kept in a shared Redis), but a client that moves to another
                  node signs in again.</li>
                <li>Keep one app without a policy if you want a clean denial to show.</li>
              </ul>
            
            </Note>

            <Note tone="warn" title={<>Say these plainly if asked</>}>
              <ul>
                <li>Every node serves every app whose backend is an in-cluster Service. If one
                  stops, the load balancer moves its clients to the others within about 10 seconds,
                  and those clients sign in again.</li>
                <li>Moving a client from one node to another costs that person one sign-in:
                  registrations are shared, tokens live in each node&apos;s memory.</li>
                <li>Guardrail verdicts of Alert and Sanitize are recorded in the console but are
                  not visible in the response. Only Block is.</li>
              </ul>
            
            </Note>

            {/* The one primary action on the page. Not shown when the guide is embedded in the client's modal: there is
                nowhere else to go, and the client page behind it has its own actions. */}
            {!embedded && (
              <div className="pu-actions plp-run">
                <button type="button" className="pu-btn pu-btn--primary" onClick={() => navigate("/privilege-mcp-client")}>
                  Open the Privilege MCP Client
                </button>
                <p className="pu-note">The demo script runs from that page, not from this guide.</p>
              </div>
            )}
          </Section>

          {/* ─── Non-human identity ─── */}
          <Section id="nhi" kicker="3 · Non-human identity" title="Non-human identity">
            <p>
              An agent in Privilege is a non-human identity: one access key that carries its scopes, limits, guardrail and
              the apps it may reach. The first diagram shows what the key is made of. The second shows the checks the gateway
              runs on each call, and the refusal each one returns. The secretless identity a key can act as is called a
              Federated Identity (formerly Non-Human Identity, renamed in Ping&apos;s 2026-11-02 release notes).
            </p>
            <EmbeddedFlowDiagram
              config={NHI_ENTITY_DIAGRAM}
              title="What an agent identity is made of"
              lede="Drag any box. Simulate walks the attachments one at a time."
              testId="nhi-entity"
            />
            <EmbeddedFlowDiagram
              config={NHI_CHECK_DIAGRAM}
              title="What the gateway checks on each call"
              lede="Each failing check returns its own refusal. Simulate walks the checks in order."
              testId="nhi-checks"
            />
          </Section>

          {/* ─── Architecture ─── */}
          <Section id="architecture" kicker="4 · Architecture" title="Architecture">
            <h3 className="pu-h3">Request flow</h3>
            <StaticFlowDiagram
              NODES={PFL_NODES}
              EDGES={PFL_EDGES}
              GROUPS={PFL_GROUPS}
              walk={PFL_WALK}
              details={Object.fromEntries(PFL_NODES.map((n) => [n.id, (PFL_EDGES.find(([from]) => from === n.id) || [])[3]?.detail || ""]))}
              ariaLabel="Privilege MCP request flow"
              testId="pfl-flow"
            />

            <h3 className="pu-h3">What is deployed</h3>
            <CardGrid>
              <Card title="Load balancer (mcpgw-lb)">
                <KvList items={[
                  { label: "Where", value: "ping-devops-curtismuir, part of the gateway chart" },
                  { label: "Role", value: "Receives everything for mcpgw.ai-demo.ping-devops.com and sends each client to one gateway." },
                ]} />
              </Card>
              <Card title="Node mcpgw-ct-new1">
                <KvList items={[
                  { label: "Where", value: "Helm release agentless-mcpgw, ping-devops-curtismuir. The same release renders the load balancer." },
                  { label: "Sidecars", value: "All eight sidecar MCP servers (Brave, Grafana, banking-rest, PingOne, OpenAPI banking, prompt guard, guardrail probe, OpenSearch)." },
                ]} />
              </Card>
              <Card title="Node mcpgw-cm-pool1">
                <KvList items={[
                  { label: "Where", value: "Helm release agentless-mcpgw-pingid, ping-devops-cmuir. Direct host mcpgw-pingid.ai-demo.ping-devops.com." },
                  { label: "Sidecars", value: "Seven, the same as mcpgw-ct-new1 without OpenSearch (since 2026-12-06)." },
                ]} />
              </Card>
              <Card title="Node mcpgw-ct-pool2">
                <KvList items={[
                  { label: "Where", value: "Helm release agentless-mcpgw-pingid, ping-devops-curtismuir. Direct host mcpgw-pingid3.ai-demo.ping-devops.com." },
                  { label: "Sidecars", value: "Seven, the same as mcpgw-ct-new1 without OpenSearch (since 2026-12-06)." },
                ]} />
              </Card>
              <Card title="Shared Redis (privilege-redis)">
                <KvList items={[
                  { label: "Where", value: "ping-devops-cmuir. Every node reads its URL from the Secret privilege-redis-url." },
                  { label: "Role", value: "Holds registered clients, so a restart or a move does not lose them. It does not hold tokens." },
                ]} />
              </Card>
            </CardGrid>

            <h3 className="pu-h3">How the nodes share one registration</h3>
            <ul>
              <li><strong>An app is registered once.</strong> An Agentic App is one tenant-wide
                object bound to one Mesh Cluster, <code>ai-demo-cmuir</code>.</li>
              <li><strong>All three gateways are nodes of that cluster.</strong> Each serves every
                app on its own, so nothing is forwarded between them and none depends on another.</li>
              <li><strong>Every client is pinned to one node per app.</strong> Sign-in state and
                tokens live in each node&apos;s memory, so a token from one node gets{" "}
                <code>401</code> on another. The load balancer hashes on the client address plus
                the app, and routes the sign-in callback by a node tag it adds to the state.</li>
              <li><strong>Registrations are shared.</strong> They are kept in Redis, so a
                restarted node still knows the clients registered before.</li>
              <li><strong>Failover is automatic but not invisible.</strong> A failed node is held
                out for about 10 minutes. Clients that move sign in again.</li>
              <li><strong>A sidecar app needs its sidecar on the node that takes the call.</strong>{" "}
                Its backend is <code>{"http://localhost:<port>"}</code> in that node&apos;s pod,
                so every node must run it. Since 2026-12-06 all three run the same seven; before that,
                pool2 ran none and its clients of those apps got <code>connection refused</code>.</li>
            </ul>

            <h3 className="pu-h3">How a client connects</h3>
            <ol>
              <li>The client calls <code>{"/<AppName>/mcp"}</code> with no token and gets a{" "}
                <code>401</code> with a <code>WWW-Authenticate</code> challenge.</li>
              <li>It reads the gateway&apos;s OAuth metadata and registers itself (dynamic
                client registration).</li>
              <li>It runs an authorization-code flow with PKCE; the gateway sends the person
                to PingOne to sign in.</li>
              <li>It calls <code>{"/<AppName>/mcp"}</code> with the gateway&apos;s token. The
                gateway checks policy, then proxies to the backend.</li>
            </ol>
          </Section>

          {/* ─── Installation ─── */}
          <Section id="install" kicker="5 · Installation" title="Installation">
            <h3 className="pu-h3">Prerequisites</h3>
            <ul>
              <li>A PingOne tenant with PingOne Privilege enabled</li>
              <li>Admin console access to Privilege (AI Security section)</li>
              <li>A Kubernetes namespace with an ingress class and a cert-manager issuer</li>
              <li>A DNS name for the gateway</li>
              <li>At least one MCP server the gateway can reach inside the cluster</li>
            </ul>

            <h3 className="pu-h3">Step 1: Create the OIDC application in PingOne</h3>
            <ul>
              <li>Type: OIDC Web App, token endpoint auth <strong>Client Secret Basic</strong></li>
              <li>Grant types: Authorization Code and Token Exchange</li>
              <li>Redirect URI: <code>{"https://<gateway-host>/callback"}</code></li>
              <li>Resources: <code>openid profile email</code></li>
            </ul>

            <h3 className="pu-h3">Step 2: Get an enrollment token</h3>
            <p>
              In the Privilege console: Gateways, Add New, Add via Docker. Copy the token from
              the generated command. It is single-use and short-lived, so install straight away.
              Its <code>clusterID</code> claim is the Mesh Cluster name you will pick when
              registering apps.
            </p>

            <h3 className="pu-h3">Step 3: Install the chart</h3>
            <CodeBlock title="secrets.yaml (keep it private, chmod 600)">
{`proxyToken: "<enrollment token>"
oidc:
  clientId: "<client id>"
  clientSecret: "<client secret>"
  authUrl:  "https://auth.pingone.com/<env-id>/as/authorize"
  tokenUrl: "https://auth.pingone.com/<env-id>/as/token"
  userUrl:  "https://auth.pingone.com/<env-id>/as/userinfo"`}
            </CodeBlock>
            <CodeBlock title="Install (from pingone-privgateway-helm-main/agentless)">
{`helm upgrade --install agentless-mcpgw agentless-mcpgw/ \\
  --namespace <namespace> \\
  --set hostname=<gateway-host> \\
  --set namespace=<namespace> \\
  --set oidc.serverUrl=https://<gateway-host> \\
  --values secrets.yaml`}
            </CodeBlock>

            <h3 className="pu-h3">Step 4: Verify enrollment</h3>
            <CodeBlock title="Gateway log">
{`kubectl logs -n <namespace> deployment/agentless-mcpgw -c log-tailer --tail=200 \\
  | grep LinkStatus
# Success: LinkStatus:Active`}
            </CodeBlock>

            <Note tone="info" title={<>Enrollment persists</>}>
<p>After the first successful enrollment the identity lives in the <code>agentless-mcpgw-ssl</code> volume, so restarts do not need the token again.</p>
            </Note>
            <Note tone="warn" title={<>Changing OIDC values needs a restart</>}>
<p><code>helm upgrade</code>{" "} rewrites the secret but the running pod keeps the old values, which shows up as an authorize redirect with an empty <code>client_id</code>.</p>
            </Note>
          </Section>

          {/* ─── Configuration ─── */}
          <Section id="config" kicker="6 · Configuration" title="Configuration">
            <h3 className="pu-h3">Network ports</h3>
            <TableBlock
              headers={["Port", "Direction", "Purpose"]}
              rows={[
                ["443/TCP", "Inbound (ingress)", "The public URL. The ingress sends it to the load balancer."],
                ["8623/TCP", "In-cluster", "The gateway Service port the load balancer talks to."],
                ["8690/TCP", "In-cluster", "Node-to-node mesh. Must be published on every gateway Service (meshPort)."],
                ["443/TCP", "Outbound", "gRPC to the Privilege control plane."],
                ["443/TCP", "Outbound", "HTTPS to auth.pingone.com for sign-in."],
              ]}
            />

            <h3 className="pu-h3">Chart values that matter</h3>
            <TableBlock
              headers={["Value", "Set on", "Why"]}
              rows={[
                ["loadBalancer.enabled, loadBalancer.peers[]", "mcpgw-ct-new1", "Turns on the load balancer and lists the other nodes. The order sets the hash positions: add a new node at the end."],
                ["loadBalancer.ownParked / peers[].parked", "mcpgw-ct-new1", "Takes a node out of rotation without removing it. A runtime park through the load balancer's socket is lost when its pods roll."],
                ["loadBalancer.failTimeout (600s)", "mcpgw-ct-new1", "How long a failed node is held out. With 10s, clients were bounced back and signed in twice."],
                ["meshPort: 8690", "Every node", "Publishes the mesh port on the Service so the other nodes can dial it."],
                ["gatewayHostname", "Every node", "The address a node advertises to the others: its in-cluster Service name. Left empty it advertises the public host, which does not serve 8690, and the other nodes time out."],
                ["hostPathSuffix", "mcpgw-ct-new1, mcpgw-ct-pool2", "Keeps two releases with the same name on one Kubernetes node from writing into one log and recordings directory."],
                ["redis.urlSecret.name", "Every node", "Sets MCPGW_REDIS_URL from privilege-redis-url, so registrations are shared. A node that cannot reach Redis when it starts exits after 6 attempts."],
                ["extraContainers", "Each node", "Sidecar MCP servers. Their apps expect the backend on the localhost of whichever pod takes the call; all three nodes run the same seven, so a new sidecar goes on every node."],
              ]}
            />

            <Note tone="warn" title={<>Upgrade rules learned the hard way</>}>
              <ul>
                <li>Always pass <code>--reuse-values</code>, and keep every sidecar in the
                  values file: <code>extraContainers</code> is a list and is replaced whole.</li>
                <li><code>--reuse-values</code> does not pick up new chart defaults. Spell out
                  every key in the overlay file.</li>
                <li>Upgrade from the chart source directory. The packaged <code>.tgz</code>{" "}
                  goes stale silently after a template edit.</li>
                <li>Helm dry-runs and <code>helm get manifest</code> print the release&apos;s
                  secrets. Never write them to a shared directory.</li>
              </ul>
            
            </Note>

            <h3 className="pu-h3">BFF settings (this page&apos;s client)</h3>
            <p>
              The BFF reads its gateway URLs from <code>demo_api_server/.env</code>, not the
              root <code>.env</code>. The main one is <code>PRIVILEGE_MCPGW_URL</code>; each
              additional door has its own <code>PRIVILEGE_*_URL</code> entry.
            </p>
          </Section>

          {/* ─── Console Setup ─── */}
          <Section id="console" kicker="7 · Console Setup" title="Console Setup">
            <h3 className="pu-h3">Registering an MCP server</h3>
            <p>In the Privilege console: AI Security, Agentic Apps, Add Application, MCP Server.</p>
            <CodeBlock title="Example">
{`Application Name  aggregate
MCP Server URL    http://opensearch-mcp-server.ping-devops-curtismuir.svc.cluster.local/mcp
Mesh Cluster      ai-demo-cmuir
Auth Mode         None`}
            </CodeBlock>

            <Note tone="warn" title={<>Register the backend on <code>/mcp</code>, not <code>/sse</code></>}>
<p>{" "} Current gateway builds discover tools by POSTing <code>initialize</code> to the registered path, and an <code>/sse</code> endpoint refuses that. The registered path is also the only client-facing path: a client calling <code>/mcp</code> on an app registered on <code>/sse</code> gets a bare <code>404</code>.</p>
            </Note>

            <Note tone="warn" title={<>Never register an app a second time to test another node</>}>
<p>{" "} Changing an app&apos;s Mesh Cluster moves it off the cluster that had it. It does not copy it. One registration serves every node of the cluster.</p>
            </Note>

            <h3 className="pu-h3">Backend URL and client URL are different ends</h3>
            <TableBlock
              headers={["URL", "Who uses it", "Example"]}
              rows={[
                ["MCP Server URL (backend)", "The gateway only. Resolves only inside the cluster.", "http://<service>.<namespace>.svc.cluster.local/mcp or http://localhost:<port>/mcp for a sidecar"],
                ["Client URL", "Every MCP client", "https://mcpgw.ai-demo.ping-devops.com/<AppName>/mcp"],
              ]}
            />

            <h3 className="pu-h3">Tool discovery</h3>
            <p>
              Policies cannot be created until the gateway has discovered the app&apos;s tools.
              Discovery runs when the app is registered and again when the gateway restarts.
              A failure shows in the console as <em>Gateway Unreachable — Error discovering MCP
              server: calling &quot;initialize&quot;: Unauthorized</em>, which reads like an
              auth fault and usually is not one. The gateway log line{" "}
              <code>Error discovering MCP server</code> names the method and path it used.
            </p>

            <Card tone="neutral" title="Console sections">
              <KvList items={[
                { label: "Gateways", value: "Mesh clusters, nodes and enrollment tokens" },
                { label: "AI Security > Agentic Apps", value: "Register MCP servers and remote agents; set the backend URL and auth mode" },
                { label: "Policies (per app)", value: "Grant users access to specific tools, with optional approvals and time windows" },
                { label: "Activity > Session Logs", value: "MCP sessions and connected clients" },
                { label: "Activity > Activity Logs", value: "Tool names and arguments: the audit trail" },
              ]} />
            </Card>

            <Note tone="info" title={<>Wrong tenant?</>}>
<p>If the console shows apps you did not create, or your edits do not appear, you are in a different tenant from the gateway. Check the tenant name before changing anything.</p>
            </Note>
          </Section>

          {/* ─── Policies ─── */}
          <Section id="policies" kicker="8 · Policies" title="Policies">
            <h3 className="pu-h3">How policies work</h3>
            <p>
              Policies are configured per Agentic App. They define which users or groups can
              use which tools, with optional approval workflows and time windows.
            </p>

            <h3 className="pu-h3">Policy capabilities</h3>
            <ul>
              <li><strong>Allow specific tools</strong> — list individual tools by name</li>
              <li><strong>Allow prompts</strong> — optional, permit MCP prompt resources</li>
              <li><strong>Restrict resources</strong> — by pattern or regex</li>
              <li><strong>Bind to identities</strong> — PingOne users or groups</li>
              <li><strong>Approval workflows</strong> — require approval before granting access</li>
              <li><strong>Time-bound access</strong> — grant access for a specific window only</li>
            </ul>
            <p>
              These are Ping&apos;s documented capabilities. In this demo we have exercised tool
              allow-lists, user binding and time windows. Approval workflows, prompt grants
              and resource patterns have not been tested here.
            </p>

            <h3 className="pu-h3">Behaviour the console does not tell you</h3>
            <ul>
              <li><strong>A new app has no policy, and that means deny everything.</strong> It
                does not inherit a sibling app&apos;s policy.</li>
              <li><strong>Policies add up.</strong> A second policy on the same app widens
                access; it does not replace the first. To narrow access, delete the broader
                policy.</li>
              <li><strong>Policies expire.</strong> An expired policy denies exactly like a
                missing one, with nothing in the response to tell them apart.</li>
              <li><strong>The client only ever sees <code>403 Forbidden</code>.</strong> The
                real reason is in the gateway log.</li>
            </ul>

            <h3 className="pu-h3">Reading a denial</h3>
            <CodeBlock title="Gateway log (mcpgw-ct-new1; for another node use its release and namespace, and read X-Served-By to know which)">
{`kubectl logs -n ping-devops-curtismuir deployment/agentless-mcpgw -c log-tailer --tail=200 \\
  | grep -E 'identity resolved|policy denied'`}
            </CodeBlock>
            <TableBlock
              headers={["Log line", "Meaning", "Fix"]}
              rows={[
                ["policy denied … : user not found in system", "The user is not synced into Privilege", "Fix the PingOne Privilege app's group membership and the user's group"],
                ["policy denied … : Access Denied for", "The user is synced; no policy on this app covers them", "Add or renew the policy on this app"],
                ["User identity resolved: … Email= (empty)", "Cosmetic. Empty for every user, including ones that work", "Nothing"],
              ]}
            />
          </Section>

          {/* ─── Troubleshooting ─── */}
          <Section id="troubleshooting" kicker="9 · Troubleshooting" title="Troubleshooting">
            <TableBlock
              headers={["Symptom", "Cause", "Fix"]}
              rows={[
                [
                  'Console: "Gateway Unreachable … initialize: Unauthorized", no tools, policy disabled',
                  "Tool discovery failed: backend registered on /sse, wrong backend hostname, or an expired policy reported misleadingly",
                  "Read the gateway's Error discovering MCP server log line. Register the backend on /mcp, then restart the gateway to re-run discovery.",
                ],
                [
                  "Unknown client page at /authorize",
                  "The client's registration was lost: Redis was down when it registered, or Redis lost its data",
                  "Our BFF re-registers by itself. Other clients must be removed and added again.",
                ],
                [
                  'LM Studio: "This client\'s registration has expired"',
                  "Same cause",
                  "Remove the entry from ~/.lmstudio/mcp.json, quit LM Studio, add it again and sign in.",
                ],
                [
                  "401 on /<app>/mcp straight after a successful sign-in",
                  "The token came from one node and the call reached another: the client moved (a node was parked, restarted or failed over) or pinning is broken",
                  "Compare node= on the token and mcp lines of the mcpgw-lb log. Every path for one client and app must show the same node. After a move the client signs in again.",
                ],
                [
                  "500 on /<app>/mcp while sign-in works",
                  "The app's backend is a sidecar (http://localhost:<port>) that the node taking the call does not run, or the backend Service is down",
                  "Read X-Served-By, then that node's log: dial tcp [::1]:<port>: connect: connection refused means the sidecar is missing there. Run it on every node, or register the app on a Service backend.",
                ],
                [
                  "404 on /<app>/mcp once signed in",
                  "The app is registered on a different path (for example /sse)",
                  "Re-register the backend on /mcp.",
                ],
                [
                  "403 Forbidden / the MCP server denied this operation",
                  "No policy on this app covers the user, the policy expired, or the user is not synced",
                  "Read the policy denied line in the gateway log (Policies section).",
                ],
                [
                  "An app stops working after a console edit",
                  "Its Mesh Cluster was changed, which moves the app",
                  "Set the Mesh Cluster back.",
                ],
                [
                  "Error finding next hop to <cluster>. Cluster not found",
                  "The app's Mesh Cluster names a gateway that no longer exists",
                  "Set it to a live cluster.",
                ],
                [
                  "503 node=<NOSRV> from the shared URL while every node is up",
                  "A node restarted or failed its health checks, and the load balancer holds it out for about 10 minutes before it takes traffic again. A load-balancer restart alone does not cause this: on 2026-12-05 the new pods marked every node up at once",
                  "Read show stat in each mcpgw-lb pod to see which node is DOWN. Wait, or promote it:echo \"set server gateways/<node> health up\" | nc 127.0.0.1 9999 in each mcpgw-lb pod. Do not restart a node to fix it: that resets the wait.",
                ],
                [
                  "MCP client hangs forever",
                  "It is pointed at a svc.cluster.local backend URL, which only resolves inside the cluster",
                  "Use the client URL: https://mcpgw.ai-demo.ping-devops.com/<AppName>/mcp",
                ],
                [
                  "Authorize redirects with an empty client_id",
                  "The pod is still running the OIDC values from before a helm upgrade",
                  "Restart the gateway deployment.",
                ],
                [
                  "A 400 right after every LM Studio connect",
                  "Harmless. The client probes a newer MCP protocol version, the backend refuses, the client falls back",
                  "Nothing.",
                ],
                [
                  "Sidecars disappear after a helm upgrade",
                  "The upgrade used a stale .tgz, or a values file that did not restate every sidecar",
                  "Upgrade from the chart source directory with the full sidecar values file.",
                ],
              ]}
            />

            <Note tone="info" title={<>Log lines that mean nothing</>}>
<p><code>re-establishing link to node</code>, <code>has same NodeURL</code> and mesh-controller{" "} <code>not found</code> are a node handling its own record. Do not chase them.</p>
            </Note>
          </Section>

          {/* ─── Reference ─── */}
          <Section id="reference" kicker="10 · Reference" title="Reference">
            <Card tone="neutral" title="Key identifiers (this demo)">
              <KvList items={[
                { label: "Public gateway host", value: "mcpgw.ai-demo.ping-devops.com", mono: true },
                { label: "Client URL", value: "https://mcpgw.ai-demo.ping-devops.com/<AppName>/mcp", mono: true },
                { label: "Mesh cluster", value: "ai-demo-cmuir (three nodes)", mono: true },
                { label: "mcpgw-ct-new1", value: "Helm release agentless-mcpgw, namespace ping-devops-curtismuir" },
                { label: "mcpgw-cm-pool1", value: "Helm release agentless-mcpgw-pingid, namespace ping-devops-cmuir" },
                { label: "mcpgw-ct-pool2", value: "Helm release agentless-mcpgw-pingid, namespace ping-devops-curtismuir" },
                { label: "Load balancer", value: "Deployment and Service mcpgw-lb, namespace ping-devops-curtismuir" },
                { label: "Shared Redis", value: "privilege-redis, namespace ping-devops-cmuir" },
                { label: "Gateway image", value: "public.ecr.aws/s7q1z8z4/privilege-aigw (pinned by version tag)", mono: true },
                { label: "Gateway's Privilege tenant", value: "5bfb4e12-8d71-4b81-8ef8-940b91728c05 (Pingid_Privillege)", mono: true },
              ]} />
            </Card>

            <Card tone="neutral" title="File locations">
              <KvList items={[
                { label: "pingone-privgateway-helm-main/agentless/agentless-mcpgw/", value: "The gateway Helm chart, including the load balancer template" },
                { label: "pingone-privgateway-helm-main/agentless/gateway1-lb.values.yaml", value: "mcpgw-ct-new1's overlay: load balancer, mesh port and image tag (no secrets)" },
                { label: "pingone-privgateway-helm-main/agentless/pool1.values.yaml, pool2.values.yaml", value: "The pool nodes' overlays: host, mesh settings, image tag and size (no secrets)" },
                { label: "pingone-privgateway-helm-main/agentless/sidecars.values.yaml", value: "The sidecar MCP servers in every node's pod; scripts/se-gateways.sh upgrades all three nodes with it" },
                { label: "privilege/GATEWAY-LOAD-BALANCER.md", value: "The gateway pool: layout, operation and open questions, plus the two-gateway history and its evidence" },
                { label: "privilege/GATEWAY-REGISTERING-AN-MCP-SERVER.md", value: "Registering an MCP server, with the test record" },
                { label: "privilege/GATEWAY-CONNECTING-AN-MCP-CLIENT.md", value: "How a client discovers, registers and signs in" },
                { label: "privilege/GATEWAY-READING-GATEWAY-ERRORS.md", value: "What each status code means and the log line behind it" },
                { label: "privilege/LESSONS-LEARNED.md", value: "Policy, registration and operating behaviour that is not documented elsewhere" },
                { label: "demo_api_server/routes/privilegeMcpClient.js", value: "BFF route behind the Privilege MCP Client page" },
              ]} />
            </Card>

            <h3 className="pu-h3">Quick checklist for a new MCP server</h3>
            <ol>
              <li>Make the server reachable from the gateway (in-cluster Service or sidecar)</li>
              <li>Register it as an Agentic App with the backend URL ending in <code>/mcp</code></li>
              <li>Set Mesh Cluster to <code>ai-demo-cmuir</code> and Auth Mode to None</li>
              <li>Wait for tool discovery; restart the gateway if the tool list stays empty</li>
              <li>Create a policy granting your user the tools, and check its time window</li>
              <li>Test from this page, then from LM Studio, using the client URL</li>
            </ol>

            <h3 className="pu-h3">External resources</h3>
            <ul>
              <li><a href="https://docs.pingidentity.com/pingone-privilege" target="_blank" rel="noopener noreferrer">PingOne Privilege Documentation</a></li>
              <li><a href="https://spec.modelcontextprotocol.io/" target="_blank" rel="noopener noreferrer">MCP Specification</a></li>
              <li><a href="https://datatracker.ietf.org/doc/html/rfc9728" target="_blank" rel="noopener noreferrer">RFC 9728 — OAuth Protected Resource Metadata</a></li>
            </ul>
          </Section>
        </div>
      </div>
      </PageFrame>
    </PingPage>
  );
}

// Helpers sit below the page so the pattern check reads the banner as the first element of the page.
function CodeBlock({ title, children }) {
  // "Copied" is shown only once the clipboard accepted the text; a refusal says so.
  const [state, setState] = useState("idle");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    let next = "copied";
    try {
      await navigator.clipboard.writeText(children);
    } catch {
      next = "failed";
    }
    setState(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  };
  const label = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy";
  return (
    <div className="plp-code">
      {title && <div className="plp-code-title">{title}</div>}
      <pre>
        <code>{children}</code>
      </pre>
      <button type="button" className="pu-btn plp-code-copy" onClick={copy} aria-label={`Copy${title ? `: ${title}` : ""}`}>
        {label}
      </button>
      <span className="plp-sr" role="status">{state === "copied" ? "Copied to clipboard" : state === "failed" ? "Could not copy to the clipboard" : ""}</span>
    </div>
  );
}

// Data tables stay page-local (docs/ping-ui-primitives.md). Each cell carries its column name so the row stacks at phone width.
function TableBlock({ headers, rows }) {
  return (
    <div className="plp-table-wrap">
      <table className="plp-table">
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} data-label={headers[j]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A callout as a toned card. The chip carries the word so the tone is never colour alone.
function Note({ tone, title, children }) {
  const warn = tone === "warn";
  return (
    <Card tone={warn ? "warn" : "neutral"} className="plp-note">
      <div className="pu-status-line">
        <StatusChip tone={warn ? "warn" : "info"}>{warn ? "Caveat" : "Note"}</StatusChip>
      </div>
      <h3 className="pu-h3">{title}</h3>
      {children}
    </Card>
  );
}
