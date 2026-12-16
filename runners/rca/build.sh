#!/usr/bin/env bash
# Build the RCA runner image with your RCA kit inside.
#
#   runners/rca/build.sh --kit /path/to/root-cause-analysis [--tag qym-rca-runner:1.0.0]
#                        [--opencode-version 1.0.0] [--save qym-rca-runner.tar]
#
# The kit is copied as it is in that folder (its git commit is recorded in
# KIT_VERSION); outputs/, dumps/, temp/ and .env are left out. Uses podman when
# it is installed, otherwise docker. --save writes the image to a tar file to
# carry to the air-gapped network (load it there with `docker load -i`).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
kit=""
tag="qym-rca-runner:latest"
opencode_version="${OPENCODE_VERSION:-latest}"
save=""
while [ $# -gt 0 ]; do
  case "$1" in
    --kit) kit="$2"; shift 2 ;;
    --tag) tag="$2"; shift 2 ;;
    --opencode-version) opencode_version="$2"; shift 2 ;;
    --save) save="$2"; shift 2 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
if [ -z "$kit" ] || [ ! -f "$kit/AGENTS.md" ] || [ ! -d "$kit/scripts" ]; then
  echo "--kit must name the RCA kit folder (with AGENTS.md, prompts/ and scripts/)" >&2
  exit 2
fi
for needed in scripts/export_qym_run_report.py scripts/scope.py scripts/item_brief.py \
              scripts/validate_item.py scripts/merge_items.py scripts/validate_output.py \
              scripts/render_rca.py scripts/fetch_trace.py prompts/worker.md prompts/review.md; do
  if [ ! -f "$kit/$needed" ]; then
    echo "the kit has no $needed; see runners/rca/README.md (kit contract)" >&2
    exit 2
  fi
done
engine="$(command -v podman || command -v docker || true)"
if [ -z "$engine" ]; then
  echo "install podman or docker" >&2
  exit 2
fi

context="$(mktemp -d)"
trap 'rm -rf "$context"' EXIT
cp -R "$here/Dockerfile" "$here/requirements.txt" "$here/qym_rca_runner" "$context/"
mkdir "$context/kit"
(cd "$kit" && tar --exclude=./outputs --exclude=./dumps --exclude=./temp --exclude=./.git \
    --exclude=./.env --exclude='__pycache__' -cf - .) | (cd "$context/kit" && tar -xf -)
version="$(git -C "$kit" rev-parse --short HEAD 2>/dev/null || echo unversioned)"
echo "$version" > "$context/kit/KIT_VERSION"

"$engine" build --build-arg "OPENCODE_VERSION=$opencode_version" -t "$tag" "$context"
echo "built $tag with kit $version"
if [ -n "$save" ]; then
  "$engine" save -o "$save" "$tag"
  echo "saved to $save"
fi
