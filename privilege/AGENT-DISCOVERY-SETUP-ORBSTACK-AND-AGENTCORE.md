# Agent discovery setup: Self-Hosted Agents on OrbStack and AI Platform Agents on AgentCore

Dec 3, 2026 · Curtis Muir

## Contents

- [Overview](#overview)
- [Before you start](#before-you-start)
- [Part 1: Self-Hosted Agents on OrbStack](#part-1-self-hosted-agents-on-orbstack)
  - [1.1 Find the identities in the tenant](#11-find-the-identities-in-the-tenant)
  - [1.2 Check what the running sensors send](#12-check-what-the-running-sensors-send)
  - [1.3 Kubernetes sensor](#13-kubernetes-sensor)
  - [1.4 Docker sensor](#14-docker-sensor)
  - [1.5 Give the sensors something to find](#15-give-the-sensors-something-to-find)
- [Part 2: AI Platform Agents on Bedrock AgentCore](#part-2-ai-platform-agents-on-bedrock-agentcore)
  - [2.1 Sign in to AWS](#21-sign-in-to-aws)
  - [2.2 Organizations question: answer No](#22-organizations-question-answer-no)
  - [2.3 Role and External ID](#23-role-and-external-id)
  - [2.4 Regions](#24-regions)
  - [2.5 Save and check](#25-save-and-check)
- [Traps](#traps)
- [Status](#status)

## Overview

Privilege discovers agents two ways, and this page sets up both in our environment:

| Console area | What finds the agents | Where they run here |
| --- | --- | --- |
| **Self-Hosted Agents** | A node sensor on each host or cluster | OrbStack: its Docker engine and its Kubernetes cluster |
| **AI Platform Agents** | Privilege's crawler, reading a cloud account through an IAM role | Our AWS account's Bedrock AgentCore runtimes and gateways |

Everything runs on OrbStack and in our own AWS account. Nothing here uses the SE (US) cluster.

Each part says what was verified live on 2026-12-03 and what was not.

## Before you start

- **Tenant:** Privilege tenant `5bfb4e12` ("Pingid_Privillege", in use since 2026-11-24).
- **Local console API:** the PingOne Privilege desktop app serves `https://local.procyon.ai:8643`. It needs only an `x-procyon-session-id` header with any UUID. If the app is not running, open it and approve the PingID push.
- **Tools:** `kubectl` with the `orbstack` context, `helm`, `docker` (OrbStack), and the AWS CLI.
- **Identifiers:** this page uses placeholders for account IDs, role ARNs and External IDs. Keep the real values out of repos, PRs and chat.

## Part 1: Self-Hosted Agents on OrbStack

The two sensors already existed. After the 2026-11-24 tenant rebuild, both kept sending the audience of an identity that predates the rebuild. The controller still logged `reported findings sent=N accepted=N`, but nothing reached `5bfb4e12`. **An "accepted" line is no proof that findings reach the current tenant.** Always compare the audience the sensor sends with the identity in the tenant.

### 1.1 Find the identities in the tenant

List the Federated Identities (API kind `NonHumanIdentity`) and note the audience and pinned key of the two sensor identities:

```bash
T=5bfb4e12-8d71-4b81-8ef8-940b91728c05
curl -sk "https://local.procyon.ai:8643/api/$T/v1/nonhumanidentities?ObjectMeta.Namespace=default" \
  -H "x-procyon-session-id: $(uuidgen)" -H 'accept: application/json'
```

| Identity | Platform | Subject | Audience |
| --- | --- | --- | --- |
| `k8-orbstack` | kubernetes | `system:serviceaccount:ai-demo:privilege-sensor` | `priv-nhi-ie6waspwznwkqp5ag5cltmbuzfkwhkdg` |
| `docker-cmuir` | docker | `nodesensor:mcpgw-ai-demo.ping-devops.com:8680` | `priv-nhi-hdvoa3ur2nstj4mahxuwuqgblh6kxzca` |

Audiences are identifiers, not secrets. Both identities pin a public key (JWKS).

### 1.2 Check what the running sensors send

```bash
helm --kube-context orbstack -n ai-demo get values procyon-nodesensor   # auth.audience
docker inspect procyon-nodesensor --format '{{json .Config.Cmd}}'       # -mint-audience
```

If an audience differs from the table above, the sensor reports to another tenant. Before changing it, check that the pinned key still matches the key the sensor signs with. If the key matches, only the audience needs to change and the console needs no edit.

- **Kubernetes:** the key ID in `kubectl --context orbstack get --raw /openid/v1/jwks` must equal the kid pinned on `k8-orbstack`.
- **Docker:** run the image once with `-mint-jwks` against the key volume (`-v procyon-nodesensor-key:/etc/procyon:ro`) and the same `-cluster` and `-mint-subject` you will run with. The printed `KeyID` must equal the kid pinned on `docker-cmuir`.

On 2026-12-03 both keys matched.

### 1.3 Kubernetes sensor

`./k8s/deploy.sh` installs the sensor on OrbStack with the right defaults (merged in PR #3734: chart `0.1.14`, the `k8-orbstack` audience). To fix the sensor without a full deploy:

```bash
helm --kube-context orbstack upgrade --install procyon-nodesensor \
  oci://public.ecr.aws/v2s2h8i9/procyon-nodesensor-chart --version 0.1.14 \
  --namespace ai-demo \
  --set-string clusterID=k8-orbstack \
  --set-string auth.audience=priv-nhi-ie6waspwznwkqp5ag5cltmbuzfkwhkdg \
  --set controller.enabled=true \
  --set-string serviceAccount.name=privilege-sensor \
  --set-string controller.endpoint=hydra.privilege.pingone.com:443
kubectl --context orbstack -n ai-demo rollout status ds/procyon-nodesensor-procyon-nodesensor-chart
```

**If you upgrade from chart 0.1.11, run the upgrade twice.** The first run deletes the `privilege-sensor` ServiceAccount, and the pod then fails with `error looking up service account`. The second run recreates the account.

Chart 0.1.14 also adds what 0.1.11 lacked:

- list/watch on `services` and `endpointslices`, which removes the warning `service resolution unavailable`;
- `SYS_ADMIN` and `SYS_PTRACE`, which lets the egress filter load (`egress filter attached`) instead of failing on MEMLOCK.

**Check:** `kubectl --context orbstack -n ai-demo logs ds/procyon-nodesensor-procyon-nodesensor-chart | grep -E "reported findings|egress|service resolution"`.

### 1.4 Docker sensor

The Docker sensor is not in any compose file. Recreate it by hand, and keep the old container until the new one reports:

```bash
docker pull public.ecr.aws/v2s2h8i9/procyon-nodesensor:latest
docker stop procyon-nodesensor
docker update --restart=no procyon-nodesensor
docker rename procyon-nodesensor procyon-nodesensor-old-<date>
docker run -d --name procyon-nodesensor --restart always --pid host \
  --cap-drop ALL --cap-add BPF --cap-add PERFMON --cap-add KILL --cap-add SYS_ADMIN --cap-add SYS_PTRACE \
  --security-opt label=disable \
  -v /sys:/sys:ro -v procyon-nodesensor-key:/etc/procyon \
  -v /var/lib/docker/containers:/var/lib/docker/containers:ro,rslave \
  public.ecr.aws/v2s2h8i9/procyon-nodesensor:latest \
  -docker -cluster docker-orbstack -controller hydra.privilege.pingone.com:443 \
  -mint-audience priv-nhi-hdvoa3ur2nstj4mahxuwuqgblh6kxzca \
  -mint-subject nodesensor:mcpgw-ai-demo.ping-devops.com:8680
```

- **`-cluster` is only a label** stamped on events; it connects the sensor to no gateway.
- **The subject defaults to `nodesensor:<cluster>`.** Pass `-mint-subject` with the identity's existing subject so you can change the label without editing the console.
- **The key lives on the `procyon-nodesensor-key` volume.** Losing it creates a new key and the identity rejects the sensor. Never run `docker volume prune` while no sensor container exists.
- **Agent guard:** an agent guard hook on our Macs blocks Bash commands that stop or rename `procyon-*` containers, because it takes them for the PingOne Privilege desktop agent. Run these commands yourself in a terminal.

**Check:** `docker logs --since 5m procyon-nodesensor | grep "reported findings"`. On 2026-12-03 the first two reports were `sent=18 accepted=18` and `sent=19 accepted=19`. When you are satisfied, `docker rm procyon-nodesensor-old-<date>` removes the old container for good.

### 1.5 Give the sensors something to find

All `ai-demo` deployments are scaled to 0 by default. Start a few of our own workloads so the Kubernetes sensor has pods to name:

```bash
kubectl --context orbstack -n ai-demo scale deploy/langchain-agent deploy/mcp-server --replicas=1
```

The sensor log then names the pods, for example `ai-demo/langchain-agent-…/langchain-agent [agent langchainagent via probe]`. Only images already built on this Mac start; `openai-agent`, `mastra-agent` and `pydantic-agent` had no local image on 2026-12-03. `llm-proxy` does not become ready without `tier-manager` and a llama tier (about 2 GiB more); detection does not need it.

The Docker sensor needs no extra workloads. It already finds `llama-server`, Node agents holding Anthropic API keys, and the local MCP servers.

## Part 2: AI Platform Agents on Bedrock AgentCore

The crawler reads our AWS account through the IAM role `ProcyonAgentCoreFullOps`. That role trusts Privilege's crawler principal and pins one External ID. It has list and get permissions on AgentCore runtimes, gateways and workload identities. It existed before the tenant rebuild, so no IAM change is needed if you reuse its External ID (2.3).

### 2.1 Sign in to AWS

```bash
aws login --profile p1priv
```

If the CLI asks whether to overwrite the profile's `ping-federated-admin` role session with your IAM user, either answer works for the read-only checks below. Changing IAM may need the admin role.

### 2.2 Organizations question: answer No

Console: **AI Platform Agents → Add → AgentCore**. The first question is *"Is this an AWS Organizations management account?"*

Answer **No**. Our account is a member of an AWS Organization, not its management account. To check:

```bash
m=$(aws organizations describe-organization --profile p1priv --query Organization.MasterAccountId --output text)
a=$(aws sts get-caller-identity --profile p1priv --query Account --output text)
[ "$m" = "$a" ] && echo "management account" || echo "member account: answer No"
```

**Yes** applies only from a management account. It asks for OU or root IDs (`ou-…`, `r-…`), needs the same role deployed in every member account by an org-level CloudFormation template, and creates and removes one child connection per member account. The shared account is not ours to scan that way.

### 2.3 Role and External ID

- **Role ARN:** `arn:aws:iam::<ACCOUNT_ID>:role/ProcyonAgentCoreFullOps`
- **External ID:** you choose it; Privilege stores what you enter (`AgentCoreSpec.ExternalID`). It only has to match the role's trust policy. Reuse the one the role already trusts by copying it straight to the clipboard, without printing it:

```bash
aws iam get-role --role-name ProcyonAgentCoreFullOps --profile p1priv \
  --query 'Role.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals."sts:ExternalId"' \
  --output text | tr -d '\n' | pbcopy
```

`Statement[0]` was the crawler statement on 2026-12-03, and the value is one string of letters and digits. Check the shape again if the trust policy has changed.

If you use a new External ID instead, add it to the trust policy before you save the connection. Use letters and digits only, and keep the existing one, so StringEquals ends up with a list of both. A person with IAM rights makes this change.

### 2.4 Regions

The crawler scans only the regions you select. Agents in any other region never appear. Find where ours run:

```bash
for r in us-east-1 us-east-2 us-west-2 eu-west-1 eu-central-1 ap-southeast-2 ap-northeast-1; do
  echo "$r runtimes=$(aws bedrock-agentcore-control list-agent-runtimes --region $r --profile p1priv --query 'length(agentRuntimes)' --output text) \
gateways=$(aws bedrock-agentcore-control list-gateways --region $r --profile p1priv --query 'length(items)' --output text)"
done
```

On 2026-12-03: **us-east-1** (4 runtimes, 1 gateway), **us-east-2** (5 runtimes, 3 gateways), **us-west-2** (6 runtimes), nothing in the other four. Select those three.

### 2.5 Save and check

Save on the Summary step. The first scan should fill **AI Platform Agents → Agents** within about a minute, and **Gateways / Policies** for the gateways.

- **`Error — failed to assume role`:** the External ID or the trust policy does not match. Fix the trust policy, then save the connection again.
- **Some agents missing:** a region is not selected. Edit the connection, add the region, and save.
- **Shared account:** the inventory lists other people's runtimes too. Viewing them is fine; quarantine or kill only agents we created.

**Check that the save created the connection.** On 2026-12-03 the wizard reached Summary and was saved with the right tenant and all three regions, yet the connection was never listed in the console, and the API returned none:

```bash
curl -sk "https://local.procyon.ai:8643/api/$T/v1/aiagentaccounts" -H "x-procyon-session-id: $(uuidgen)"
```

A crawler that has never started also leaves no trace in AWS: CloudTrail shows no `AssumeRole` on the role, not even a failed one. A wrong External ID would show as a failed `AssumeRole`.

**Fallback: create it through the API.** The object kind is `AIAgentAccount`. Read the role ARN and External ID from IAM when the command runs, so neither is ever printed. Include `ObjectMeta.ID` (base64 of `<tenant>@@@default@@@<name>`):

```bash
T=5bfb4e12-8d71-4b81-8ef8-940b91728c05; NAME=aws-agentcore-demo
ROLE_ARN=$(aws iam get-role --role-name ProcyonAgentCoreFullOps --profile p1priv --query Role.Arn --output text)
EXT_ID=$(aws iam get-role --role-name ProcyonAgentCoreFullOps --profile p1priv \
  --query 'Role.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals."sts:ExternalId"' --output text)
ID=$(printf '%s@@@default@@@%s' "$T" "$NAME" | base64)
curl -sk -X POST "https://local.procyon.ai:8643/api/$T/v1/aiagentaccounts" \
  -H "x-procyon-session-id: $(uuidgen)" -H 'content-type: application/json' \
  --data-binary @- <<EOF
{"ObjectMeta":{"Kind":"AIAgentAccount","Tenant":"$T","Namespace":"default","Name":"$NAME","ID":"$ID"},
 "Spec":{"Type":"AGENTCORE","AgentCoreSpec":{"RoleARN":"$ROLE_ARN","ExternalID":"$EXT_ID",
 "Regions":{"Elems":["us-east-1","us-east-2","us-west-2"]}}}}
EOF
```

It returned HTTP 200. The first scan finished within about a minute: `Status.Status.Status` = `Synced`, `Status.AgentCount` = `15`, the same as the 15 runtimes counted in 2.4.

## Traps

| Symptom | Cause | Fix |
| --- | --- | --- |
| Sensor log says `accepted`, console shows nothing | Sensor sends an audience from another tenant | Set the current identity's audience (1.2 to 1.4) |
| `error looking up service account ai-demo/privilege-sensor` | Chart upgrade from 0.1.11 pruned the account | Run the `helm upgrade` again |
| `service resolution unavailable`, `egress filter unavailable … MEMLOCK` | Chart 0.1.11 | Chart 0.1.14 |
| Docker sensor `Unauthenticated` after a reboot or prune | Signing key lost, so a new key ID | Restore the key volume, or print `-mint-jwks` and paste the new key into the identity |
| AgentCore connection `failed to assume role` | External ID mismatch, or punctuation in it | Letters and digits only, same value in role trust and console |
| Wizard saved, connection not listed, no `AssumeRole` in CloudTrail | The console save did not create the object | Create it through the API (2.5) |
| `aws: Your session has expired` minutes after `aws login` | A second `aws login` rewrote the profile | Run `aws login --profile p1priv` once more |

## Status

| Piece | State on 2026-12-03 |
| --- | --- |
| Kubernetes sensor → `k8-orbstack` | **Verified:** chart 0.1.14, `reported findings … accepted`, pods named in the log |
| Docker sensor → `docker-cmuir` | **Verified:** recreated, `reported findings … accepted` |
| Self-Hosted Agents page shows the findings | **Verified** by the owner in the console |
| AgentCore connection from the console wizard | **Failed:** saved, but not listed in the console or the API, and no `AssumeRole` in CloudTrail |
| AgentCore connection `aws-agentcore-demo` from the API | **Verified:** HTTP 200; first scan `Synced`, `AgentCount` 15 |
| Agents appear under AI Platform Agents | **Verified:** API count 15, and the owner saw them in the console on 2026-12-04 |

Related: [Sensor on Kubernetes (our environment)](SENSOR-KUBERNETES-OUR-ENVIRONMENT.md), [Sensor on Docker (our environment)](SENSOR-DOCKER-OUR-ENVIRONMENT.md), [AI Platform accounts setup](AI-PLATFORM-ACCOUNTS-SETUP.md), [When to use what](AGENT-PRIVILEGE-WHEN-TO-USE-WHAT.md).
