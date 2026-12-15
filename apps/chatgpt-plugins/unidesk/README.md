# uni.desk | AI Web Operator

Status: development prototype; no real execution, no deployment.

The product offers natural-language missions through a ChatGPT app and direct
API/MCP integration for developers. The mission engine currently builds inert
plans for email review and service review, with expiration and user/tenant
ownership checks. It does not connect to accounts or perform external actions.

## Local validation

Run `node --test mission-engine.test.mjs` in this directory.
Node 22: four unit tests passed locally.

## Next milestones

1. Bind authenticated user/tenant identity on the server (never accept identity
   from model tool arguments); add durable storage, quotas and audit events.
2. Add a scoped MCP transport and provider OAuth connection registry.
3. Validate email review against a synthetic provider, then authorized test accounts.
4. Bind approvals to exact mission, operation and scope; use idempotency and
   official API evidence for real execution.
5. Evaluate a separately governed browser adapter for authorized commercial use.
   Institutional API-only operations remain unchanged; browser execution disabled
   until policy review, platform compliance and security validation.

No secrets, real account identifiers, live adapters or production endpoints.
The in-memory module is not a production authorization boundary.
