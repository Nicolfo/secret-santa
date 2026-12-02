#!/usr/bin/env bash
# Deploy of secret-santa on Google Cloud Run, with the database on Neon (or any Postgres reachable
# from the internet). Safe to run again: every step creates only what is missing.
#
#   PROJECT=my-project DATABASE_URL='postgresql://...' deploy/cloudrun.sh   first run
#   PROJECT=my-project deploy/cloudrun.sh                                   later runs: build, push, deploy
#   PROJECT=my-project deploy/cloudrun.sh --tag 20261202-101500             deploy an image already pushed
#
# Environment (defaults in brackets):
#   PROJECT (required)  REGION [europe-west1]  SERVICE [secret-santa]  DOMAIN [secret-santa.cloud]
#   DATABASE_URL        only needed the first time, to create the secret (Neon: the pooled connection
#                       string, ending in ?sslmode=verify-full). To change it later:
#                       printf %s "$DATABASE_URL" | gcloud secrets versions add secret-santa-database-url --data-file=-
#
# What it sets up: Artifact Registry repository (keeps the last 3 images), two secrets (database URL and
# cleanup token), a service account that can read them and enqueue tasks, a Cloud Tasks queue (erases
# unconfirmed draws 10 minutes after each claim), a daily Cloud Scheduler job (deletes expired groups)
# and the Cloud Run service, scaled to zero when idle and to at most 2 instances.
# Needs: gcloud (logged in, with a billing account linked to PROJECT), docker, openssl.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${PROJECT:?set PROJECT to the Google Cloud project id}"
REGION="${REGION:-europe-west1}"
SERVICE="${SERVICE:-secret-santa}"
DOMAIN="${DOMAIN:-secret-santa.cloud}"
REPO="$SERVICE"
QUEUE="$SERVICE-cleanup"
SA_NAME="$SERVICE-run"
SA="$SA_NAME@$PROJECT.iam.gserviceaccount.com"
DB_SECRET="$SERVICE-database-url"
TOKEN_SECRET="$SERVICE-cleanup-token"
IMAGE="$REGION-docker.pkg.dev/$PROJECT/$REPO/$SERVICE"

TAG=""; BUILD=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    -t|--tag) TAG="$2"; BUILD=0; shift 2 ;;
    -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$TAG" ]] || TAG="$(date -u +%Y%m%d-%H%M%S)"

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf '\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }
g() { gcloud --project "$PROJECT" --quiet "$@"; }

command -v gcloud >/dev/null || die "gcloud not found (https://cloud.google.com/sdk/docs/install)"
command -v docker >/dev/null || die "docker not found"

say "Enabling the APIs"
g services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  cloudtasks.googleapis.com cloudscheduler.googleapis.com

say "Artifact Registry repository $REPO"
if ! g artifacts repositories describe "$REPO" --location "$REGION" >/dev/null 2>&1; then
  g artifacts repositories create "$REPO" --location "$REGION" --repository-format docker
fi
# Storage is free up to 0.5 GB: keep only the latest images.
POLICY="$(mktemp)"
cat > "$POLICY" <<'EOF'
[
  {"name": "keep-latest", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 3}},
  {"name": "delete-rest", "action": {"type": "Delete"}, "condition": {"tagState": "any"}}
]
EOF
g artifacts repositories set-cleanup-policies "$REPO" --location "$REGION" --policy "$POLICY" --no-dry-run >/dev/null
rm -f "$POLICY"

say "Secrets"
if ! g secrets describe "$DB_SECRET" >/dev/null 2>&1; then
  [[ -n "${DATABASE_URL:-}" ]] || die "first run: set DATABASE_URL to create the secret $DB_SECRET"
  printf %s "$DATABASE_URL" | g secrets create "$DB_SECRET" --replication-policy automatic --data-file=-
fi
if ! g secrets describe "$TOKEN_SECRET" >/dev/null 2>&1; then
  openssl rand -base64 32 | tr -d '\n=' | tr '+/' '-_' | g secrets create "$TOKEN_SECRET" --replication-policy automatic --data-file=-
fi
CLEANUP_TOKEN="$(g secrets versions access latest --secret "$TOKEN_SECRET")"

say "Service account $SA"
if ! g iam service-accounts describe "$SA" >/dev/null 2>&1; then
  g iam service-accounts create "$SA_NAME" --display-name "secret-santa on Cloud Run"
fi
for secret in "$DB_SECRET" "$TOKEN_SECRET"; do
  g secrets add-iam-policy-binding "$secret" --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor >/dev/null
done

say "Cloud Tasks queue $QUEUE"
if ! g tasks queues describe "$QUEUE" --location "$REGION" >/dev/null 2>&1; then
  g tasks queues create "$QUEUE" --location "$REGION" --max-attempts 5 --min-backoff 30s
fi
g tasks queues add-iam-policy-binding "$QUEUE" --location "$REGION" \
  --member "serviceAccount:$SA" --role roles/cloudtasks.enqueuer >/dev/null

if (( BUILD )); then
  say "Building and pushing $IMAGE:$TAG"
  # A short-lived token instead of `gcloud auth configure-docker`: the credential helper that one installs
  # is not found when docker and gcloud come from different environments (WSL with the Windows SDK).
  g auth print-access-token | docker login -u oauth2accesstoken --password-stdin "https://$REGION-docker.pkg.dev" >/dev/null
  docker build --platform linux/amd64 -t "$IMAGE:$TAG" "$ROOT"
  docker push "$IMAGE:$TAG"
fi

# The service's own address does not depend on DNS: during the switch from another host the domain
# may still point elsewhere, and the cleanup must reach this service.
PROJECT_NUMBER="$(g projects describe "$PROJECT" --format 'value(projectNumber)')"
RUN_URL="https://$SERVICE-$PROJECT_NUMBER.$REGION.run.app"

say "Deploying $SERVICE"
g run deploy "$SERVICE" \
  --region "$REGION" \
  --image "$IMAGE:$TAG" \
  --service-account "$SA" \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 --memory 256Mi \
  --min-instances 0 --max-instances 2 \
  --concurrency 80 \
  --cpu-boost \
  --set-env-vars "PUBLIC_URL=https://$DOMAIN,GROUP_TTL_DAYS=120,CLOUD_TASKS_QUEUE=projects/$PROJECT/locations/$REGION/queues/$QUEUE,CLEANUP_URL=$RUN_URL/internal/cleanup" \
  --set-secrets "DATABASE_URL=$DB_SECRET:latest,CLEANUP_TOKEN=$TOKEN_SECRET:latest"

say "Daily cleanup of expired groups"
JOB="$SERVICE-daily-cleanup"
verb=create
g scheduler jobs describe "$JOB" --location "$REGION" >/dev/null 2>&1 && verb=update
g scheduler jobs "$verb" http "$JOB" --location "$REGION" \
  --schedule "17 4 * * *" --time-zone "Europe/Rome" \
  --uri "$RUN_URL/internal/cleanup" --http-method POST \
  $([[ $verb == create ]] && echo --headers || echo --update-headers) "X-Cleanup-Token=$CLEANUP_TOKEN" >/dev/null

say "Checking $RUN_URL"
# Not /readyz: Cloud Run reserves paths ending in "z" (/healthz, /readyz) and answers them itself.
curl -fsS -o /dev/null "$RUN_URL/robots.txt" && echo "ok"
say "Done: $RUN_URL (https://$DOMAIN once the domain mapping is in place, see README)"
