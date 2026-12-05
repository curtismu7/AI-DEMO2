# PF OBO provision script: keep routeCTestAtm's resource URI, use the current door names

**Status:** agreed   **Owner:** curtismu7

## Goal
`scripts/pingfederate/provision-pf-obo-privilege.js` stops producing a PingFederate that refuses the agent's token request with
"The specified resource(s) did not match any access token manager".

## What happened (cluster PF, read 2026-12-05)
`routeCTestAtm` had no selection resource URI, so a request with `resource=<door URL>` matched no token manager. The PF archive of
2026-10-27 shows it had one; the copies from 2026-11-16 on have none. The script's `routeCTestAtm` step builds the object from the
`aiDemoPfJwtAtm` template without `selectionSettings`, and its "already in place" check does not read resource URIs. The script also
still defaults to the doors renamed on 2026-11-23 (`pftoken`, `testobo`), so `--apply` would put the old URLs back.

## Acceptance criteria
`node --test scripts/pingfederate/provision-pf-obo-privilege.test.js` runs the real script against an in-memory PingFederate:
1. `--apply` on a PF without `routeCTestAtm` creates it with selection resource URI = the door URL.
2. A `routeCTestAtm` that is right except for the missing resource URI: dry run says `WOULD apply`; `--apply` adds it.
3. With no door env vars, the doors are `.../lab-pftoken-full/mcp` and `.../lab-obo-pf/mcp`.
4. `PF_TOKEN_DEMO_DOOR_URL` and `PF_GW_OBO_DOOR_URL` still override the defaults.
5. A second `--apply` changes nothing.

## Unhappy paths
- Dry run writes nothing, to PF or to the vault.
- A resource URI that is not the door (for example the old `pftoken` one) counts as missing and is replaced.
- PF answering an error other than 404 stops the script (unchanged `find`).
- Expired or wrong admin password: the first GET fails and nothing is written (unchanged).

## Out of scope
- Changing any live PingFederate. The owner adds the URI on the cluster PF in the admin console.
- The same old door default in `demo_api_server/routes/pfTokenPrivilegeDemo.js` and the old URL in `k8s/02-configmap.yaml`
  (reported to the owner; changing them needs a deploy).

## Protected / must not break
The other token managers, mappings, SP connections, clients and the vault secrets: same steps, same bodies, apart from the door URL
the two defaults feed into them.

## Verification plan
The test above (fails on the old script), `npm run ci:local`, the naming-convention test, an independent review of the diff, then a
PR for the owner. Nothing is deployed and the script is not run with `--apply`.
