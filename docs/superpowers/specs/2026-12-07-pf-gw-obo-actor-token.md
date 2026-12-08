# Gateway OBO with an actor token (`X-Actor-Token`)

**What:** `aiDemoPfGwOboPolicy` also accepts a PingFederate access token as the RFC 8693 `actor_token`.
**Done when** (live on `lab-obo-pf`):
1. Valid actor token: 200, and the backend sees `act.sub` = the actor token's `sub`, with the agent nested.
2. Garbage actor token: refused.
3. No actor header: same claims as before (`act` = `privilege-gw-obo` -> agent).

**Limits:** the actor must be a PF access token this processor accepts (PF issuer, `lab-obo-pf` audience).
Any such token can be named as actor; there is no may-act rule. SPIRE JWT-SVID actors and a raw user
token as subject are not covered.
