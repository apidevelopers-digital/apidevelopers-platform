# HML deployment candidate (not approved for execution)

Use a new package containing this exact revision and the tested lockfile from
run 48189662655. Do not overlay the previous package. Verify hashes and rerun
unit and SDK tests with npm ci. Require an approved Node 22 image digest.
The compose template defaults to disabled and publishes no host port.
The bind override is for the dedicated Docker proxy network only.

Preflight: verify Caddy topology, dedicated bridge membership and outbound TLS
to the exact Keycloak ISSUER; confirm service and DNS name are unused. Validate
compose with synthetic membership, and Caddy with the complete candidate
configuration. Do not print real membership or credentials. Test container
locally with synthetic identities; require health, discovery, 401 without
token, 403 for unexpected Host/Origin, valid and invalid signed JWT, and
cross-user denial. Confirm no public direct port. The actual OAuth client,
audience URL and redirect must be confirmed separately. No live provider calls.

After explicit deployment approval, use the official institutional deploy
operation and record artifact SHA, image digest, network, and backup reference.
Proxy reload, DNS publication and Keycloak changes require explicit approval.
Rollback: remove only the new site route, validate and reload the prior Caddy
configuration, stop/remove only the new service, remove only its dedicated
network attachment and DNS record if created by this change. Never remove
shared volumes, networks or other services. Verify existing services afterward.
