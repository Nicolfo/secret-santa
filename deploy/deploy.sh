#!/usr/bin/env bash
# Manual deploy of secret-santa (build -> push -> helm upgrade --install).
#
#   deploy/deploy.sh                 build for linux/amd64, push, deploy
#   deploy/deploy.sh --tag 1.0.0     deploy an image already pushed (no build)
#   deploy/deploy.sh --yes           no confirmation prompt
#
# Environment (defaults in brackets):
#   KUBE_CONTEXT [sa2]  NAMESPACE [secret-santa]  RELEASE [secret-santa]
#   IMAGE [registry.tonicminds.com/secret-santa/secret-santa]  PLATFORM [linux/amd64]
#   REGISTRY_USERNAME / REGISTRY_PASSWORD   only on the first deploy, to create the image pull secret
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KUBE_CONTEXT="${KUBE_CONTEXT:-sa2}"
NAMESPACE="${NAMESPACE:-secret-santa}"
RELEASE="${RELEASE:-secret-santa}"
IMAGE="${IMAGE:-registry.tonicminds.com/secret-santa/secret-santa}"
PLATFORM="${PLATFORM:-linux/amd64}"
PULL_SECRET="$RELEASE-regcred"

TAG=""; BUILD=1; YES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -t|--tag) TAG="$2"; BUILD=0; shift 2 ;;
    -y|--yes) YES=1; shift ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$TAG" ]] || TAG="$(date -u +%Y%m%d-%H%M%S)"

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf '\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }
k() { kubectl --context "$KUBE_CONTEXT" -n "$NAMESPACE" "$@"; }

say "Target: context=$KUBE_CONTEXT namespace=$NAMESPACE release=$RELEASE"
say "Image:  $IMAGE:$TAG ($([[ $BUILD == 1 ]] && echo "build for $PLATFORM" || echo "existing, no build"))"
if [[ $YES == 0 ]]; then
  read -r -p "Continue? [y/N] " answer
  [[ "$answer" =~ ^[yY]$ ]] || exit 1
fi

if [[ $BUILD == 1 ]]; then
  say "Building and pushing $IMAGE:$TAG"
  docker buildx build --platform "$PLATFORM" -t "$IMAGE:$TAG" --push "$ROOT" \
    || die "build/push failed (logged in? run: docker login ${IMAGE%%/*})"
fi

kubectl --context "$KUBE_CONTEXT" create namespace "$NAMESPACE" --dry-run=client -o yaml \
  | kubectl --context "$KUBE_CONTEXT" apply -f - >/dev/null

PULL_SECRET_VALUE=""
if k get secret "$PULL_SECRET" >/dev/null 2>&1; then
  say "Secret $PULL_SECRET exists, using it"
  PULL_SECRET_VALUE="$PULL_SECRET"
elif [[ -n "${REGISTRY_USERNAME:-}" && -n "${REGISTRY_PASSWORD:-}" ]]; then
  say "Creating secret $PULL_SECRET for ${IMAGE%%/*}"
  k create secret docker-registry "$PULL_SECRET" --docker-server="${IMAGE%%/*}" \
    --docker-username="$REGISTRY_USERNAME" --docker-password="$REGISTRY_PASSWORD" >/dev/null
  PULL_SECRET_VALUE="$PULL_SECRET"
else
  printf '\033[33mWARNING: no image pull secret: this only works if %s is public.\033[0m\n' "$IMAGE"
fi

say "helm upgrade --install $RELEASE"
helm upgrade --install "$RELEASE" "$ROOT/helm" \
  --kube-context "$KUBE_CONTEXT" -n "$NAMESPACE" \
  --set app.imageTag="$TAG" --set imagePullSecret="$PULL_SECRET_VALUE" \
  --wait --timeout 5m
