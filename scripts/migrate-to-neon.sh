#!/usr/bin/env bash
# Copies the groups from the CloudNativePG database in the Kubernetes cluster to another Postgres (Neon).
#
#   TARGET_URL='postgresql://...neon.tech/neondb?sslmode=require' scripts/migrate-to-neon.sh
#
# The tables on the target are dropped and recreated: run it before the switch, and again right
# before moving the DNS if groups were created in the meantime. It stops the app in the cluster first
# (replicas to 0), so no group is created while the copy runs: from then on only the new host serves.
#
# Environment (defaults in brackets):
#   TARGET_URL (required)  KUBE_CONTEXT [nicolfo]  NAMESPACE [secret-santa]  RELEASE [secret-santa]
#   KEEP_RUNNING [0]       1 = leave the app in the cluster running (for a trial copy)
# Needs: kubectl, docker (psql runs in a postgres:17 container, nothing to install).
set -euo pipefail

: "${TARGET_URL:?set TARGET_URL to the connection string of the target database}"
KUBE_CONTEXT="${KUBE_CONTEXT:-nicolfo}"
NAMESPACE="${NAMESPACE:-secret-santa}"
RELEASE="${RELEASE:-secret-santa}"
KEEP_RUNNING="${KEEP_RUNNING:-0}"

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
k() { kubectl --context "$KUBE_CONTEXT" -n "$NAMESPACE" "$@"; }
# The dump empties search_path for its session. Through Neon's pooler (PgBouncer, transaction mode) that
# setting would stay on the server connection and break the app's next queries: restore over the direct
# endpoint, the same host without "-pooler".
DIRECT_URL="${TARGET_URL/-pooler./.}"
psql_target() { docker run --rm -i postgres:17-alpine psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -q "$@"; }
COUNTS="SELECT (SELECT count(*) FROM public.groups) AS groups, (SELECT count(*) FROM public.participants) AS participants"

POD="$(k get pods -l "cnpg.io/cluster=$RELEASE-cluster,cnpg.io/instanceRole=primary" -o name | head -1)"
[[ -n "$POD" ]] || { echo "no primary Postgres pod for $RELEASE-cluster" >&2; exit 1; }

if [[ "$KEEP_RUNNING" != 1 ]]; then
  say "Stopping the app in the cluster"
  k scale deployment "$RELEASE" --replicas 0
  k rollout status deployment "$RELEASE" --timeout 60s
fi

DUMP="$(mktemp)"
trap 'rm -f "$DUMP"' EXIT
say "Dumping from $POD"
# Plain SQL, with DROP ... IF EXISTS first: the target may already hold the empty tables the app created.
k exec "$POD" -c postgres -- pg_dump -d secret_santa --clean --if-exists --no-owner --no-acl > "$DUMP"
echo "source: $(k exec "$POD" -c postgres -- psql -d secret_santa -At -F ' / ' -c "$COUNTS") (groups / participants)"

say "Restoring into the target"
psql_target --single-transaction < "$DUMP"
echo "target: $(psql_target -At -F ' / ' -c "$COUNTS") (groups / participants)"
say "Done"
