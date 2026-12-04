#!/usr/bin/env bash
# Manual deploy of secret-santa (build -> push -> helm upgrade --install).
#
#   deploy/deploy.sh                 build for linux/amd64, push, deploy
#   deploy/deploy.sh --tag 1.0.1     deploy an image already pushed (no build)
#   deploy/deploy.sh --yes           no confirmation prompt
#
# Environment (defaults in brackets):
#   KUBE_CONTEXT [nicolfo]  NAMESPACE [secret-santa]  RELEASE [secret-santa]
#   IMAGE [registry.nicolfo.it/library/secret-santa]  PLATFORM [linux/amd64]
#   REGISTRY_USERNAME / REGISTRY_PASSWORD   only for a private image, to create the image pull secret
#
# The cluster must already have: the CloudNativePG operator, cert-manager and the ClusterIssuer
# named in helm/values.yaml (ingress.annotations). The hostname must resolve to the cluster,
# or the TLS certificate is never issued.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KUBE_CONTEXT="${KUBE_CONTEXT:-nicolfo}"
NAMESPACE="${NAMESPACE:-secret-santa}"
RELEASE="${RELEASE:-secret-santa}"
IMAGE="${IMAGE:-registry.nicolfo.it/library/secret-santa}"
PLATFORM="${PLATFORM:-linux/amd64}"
PULL_SECRET="$RELEASE-regcred"

TAG=""; BUILD=1; YES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -t|--tag) TAG="$2"; BUILD=0; shift 2 ;;
    -y|--yes) YES=1; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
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
fi

ISSUER="$(helm show values "$ROOT/helm" | sed -n 's/^ *cert-manager.io\/cluster-issuer: *//p')"
if [[ -n "$ISSUER" ]] && ! kubectl --context "$KUBE_CONTEXT" get clusterissuer "$ISSUER" >/dev/null 2>&1; then
  die "ClusterIssuer '$ISSUER' not found in $KUBE_CONTEXT: create it first, or the site gets no certificate"
fi

say "helm upgrade --install $RELEASE (waits for Postgres and the pod, up to 10 minutes)"
helm dependency update "$ROOT/helm" >/dev/null
helm upgrade --install "$RELEASE" "$ROOT/helm" \
  --kube-context "$KUBE_CONTEXT" -n "$NAMESPACE" \
  --set app.imageTag="$TAG" --set imagePullSecret="$PULL_SECRET_VALUE" \
  --wait --timeout 10m
