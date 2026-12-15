# uni.desk demo - HML runbook

Development only. No deployment or live provider actions are enabled.

- Node 22; install pinned direct dependencies, generate and review a lockfile, then run `npm ci` and `npm test`.
- `npm start` refuses to start unless `UNIDESK_DEMO_ENABLED=true`.
- Supply `UNIDESK_ISSUER` (exact Keycloak realm issuer), `UNIDESK_RESOURCE` (canonical HTTPS URL ending in `/mcp`), `UNIDESK_CLIENT_ID` (approved OAuth client), and `UNIDESK_MEMBERSHIPS` (private JSON array of explicit `subject` and `tenantId` mappings). Never commit real memberships or credentials.
- `UNIDESK_PORT` defaults to 8787. Listener binds only to 127.0.0.1.
- GET `/healthz` is process health only; GET `/.well-known/oauth-protected-resource/mcp` returns discovery metadata; POST `/mcp` delegates to the authenticated adapter.
- No reverse proxy or DNS change until separately approved. Validate exact issuer, audience, scope `unidesk:demo`, authorized party, PKCE S256 and actual ChatGPT redirect before external testing.
- The HTTP boundary tests use a simulated runtime; SDK imports, real JWT verification, OAuth linking, lockfile and dependency audit remain unverified.
- Demo membership is static and mission state is in-memory. Browser and external provider actions remain disabled.
