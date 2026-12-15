# Hidden administrative planning: trusted runtime boundary

Candidate only, in PR #787. The plan-only composition uses the existing Gateway authenticator, a read-only persistence view, the authenticated Unico operator session endpoint and the existing backend Meta provider verifier. No public route, credential minting, write method or production invocation is introduced.

The production-runtime branch of unico-api-platform is deploy/hostinger-unico-production-runtime; PRs #1228 and #1229 contain the existing verifier and dedicated Hidden client. The installed provider verifier was independently confirmed by Zuni run 49478361074 (verified=true, writesExecuted=false, messagesSent=false). Never substitute the embedded SaaS fallback for the Hidden grant.

Remaining prerequisite: connect the server-owned session resolver to an approved live authenticated operator flow, and bind the installed provider verifier in the trusted runtime without moving secrets to the browser, chat, CI artifacts or an unrelated service. This candidate does not obtain or generate a live session. The eventual real plan must be reviewed at its exact revision and hash. A dedicated Hidden access credential, deployment, enrollment persistence and manual send are separate authorizations. Tests use synthetic session responses, isolated Gateway storage and synthetic provider evidence only.
