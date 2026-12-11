# BL-03: preparation only

Source baseline: bc853d6ff8f65d97e04b90a6bac7bc18e19e6759, PR 780.
The context files preserve the original manifest; 92 npm cache blobs are omitted
from Git and reconstituted from the public npm registry using SHA-512 lockfile
integrities and the original SHA-256 manifest. No registry push or service install.
The initial commit uses [skip ci] to suppress push CI. No PR is opened.
A dedicated disposable Linux x86_64 Docker runner labelled
`unidesk-browser-lab` is required; do not add the label to the institutional
Mac runner or a production server. No runner registration or repository variable
changes are included. The job is gated by `UNIDESK_BL03_ISOLATED_RUNNER_READY`
and `UNIDESK_BL03_BASE_IMAGE` (independently reviewed pinned digest).
The workflow is branch-restricted; a new workflow_dispatch may be unavailable
until the workflow exists on the default branch. A future audited push touching
the lab/workflow can trigger it on the review branch without merge.
Review all inherited workflow triggers before any later push.
Build-time network is needed for the official base, apt, PyPI and npm tarballs;
the actual tests use Docker network none and retain sandbox restrictions.
Python wheels and apt resolution are not fully hash-pinned. Build, test,
SBOM, provenance and dependency scan remain pending. No HML, OAuth or ADA changes.
