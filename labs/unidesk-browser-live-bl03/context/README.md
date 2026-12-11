# uni.desk Browser Live — BL-03 lab build candidate

Source base: PR #780, `bc853d6ff8f65d97e04b90a6bac7bc18e19e6759`. Policy blob `b8e912ac3dd422ba5dd6af33b2fd04ad409ff1dc` checked by GitHub API. Patched source from BL-02, no email candidate included.

## Scope
A separate, disposable image with Node 22, Chromium, Python and Playwright. Its entrypoint runs the four existing tests, NOT the MCP listener. It has no ports, host mounts, real credentials or network at runtime. Browser sessions are synthetic, ephemeral, offline. The host must support the Chromium namespace sandbox under the retained security profile; if it does not, the tests fail closed. Never use `--no-sandbox`, `--privileged`, `seccomp=unconfined`, host networking, host PID or SYS_ADMIN as a workaround.

## Verification
`bash build-lab.sh` performs manifest and cache verification only. To build on a separately authorized Linux amd64 Docker test host, set `BASE_IMAGE` to the reviewed, digest-pinned official Node 22 bookworm-slim reference and run `bash build-lab.sh --build-and-test`. Build requires network for pulling the base, signed Debian package repositories and PyPI. Node dependencies are installed offline from the 92 verified tarballs already included. Build will create a local candidate image; no image registry push, service restart, deployment, Keycloak change or port publication. The test container is disposable. Record image ID, dpkg inventory, Python inventory, SBOM, vulnerability scan and base provenance before any future HML proposal.

## Limits
Apt resolution is not frozen and Python versions are pinned but their wheel hashes are not yet independently pinned. This is not a release or a reproducible audited production image. Docker build/run could not be performed in the authoring environment (Docker unavailable). The native Linux tests were run against the exact patched source and npm lock (see `local-validation.txt`). The Node/Chromium versions inside the eventual image may differ. A separate security review must evaluate browser network isolation from the MCP/JWKS transport, private ingress and sandbox support. Current startDemo still refuses non-loopback lab bind. Do not deploy this artifact as a replacement for the existing MCP service. Real ChatGPT rendering and real Keycloak not validated. Institutional API-only remains unchanged.

Next: authorize a build-only test on an isolated Docker host or supported institutional runner; inspect evidence, audit dependencies, then prepare a separately gated HML topology.
