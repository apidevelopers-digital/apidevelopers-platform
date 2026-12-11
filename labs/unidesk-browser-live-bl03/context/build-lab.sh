#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
python3 verify.py
if [[ "${1:-}" != "--build-and-test" ]]; then
  echo "DRY_RUN=PASS"
  echo "DOCKER_BUILD=false"
  echo "DEPLOY=false"
  exit 0
fi
# A digest-pinned, independently reviewed official Node image is required.
# No default floating tag. The image ID is used for the isolated runtime test.
: "${BASE_IMAGE:?Set a reviewed node:22-bookworm-slim@sha256:... reference}"
[[ "$BASE_IMAGE" =~ ^(docker.io/library/)?node:22-bookworm-slim@sha256:[0-9a-f]{64}$ ]] || {
  echo "BASE_IMAGE_NOT_PINNED"; exit 1;
}
command -v docker >/dev/null
docker info --format '{{.OSType}}/{{.Architecture}}' | grep -E '^linux/(x86_64|amd64)$'
TAG="unidesk-browser-lab:bl03-$(python3 -c 'import hashlib;print(hashlib.sha256(open("SHA256SUMS","rb").read()).hexdigest()[:12])')"
docker build --pull --platform linux/amd64 --build-arg "BASE_IMAGE=$BASE_IMAGE" \
  -f Dockerfile.browser-lab -t "$TAG" .
ID=$(docker image inspect "$TAG" --format '{{.Id}}')
docker image inspect "$ID" --format 'IMAGE_ID={{.Id}} OS={{.Os}} ARCH={{.Architecture}} USER={{.Config.User}}'
[[ "$(docker image inspect "$ID" --format '{{.Config.User}}')" == "65532:65532" ]]
# Never relax sandbox, seccomp, privileges, or network to make a test pass.
docker run --rm --pull never --network none --read-only --init \
  --user 65532:65532 --cap-drop ALL --security-opt no-new-privileges=true \
  --pids-limit 256 --memory 1024m --memory-swap 1024m --cpus 1 \
  --shm-size 256m --tmpfs /tmp:rw,nosuid,nodev,size=256m,mode=1777 \
  "$ID"
echo "BL03_CONTAINER_TEST=PASS"
echo "IMAGE_ID=$ID"
echo "DEPLOY=false"
echo "ACTIVATION_READY=false"
