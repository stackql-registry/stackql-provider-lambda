#!/usr/bin/env bash

# Downloads the Lambda Cloud API OpenAPI spec into provider-dev/downloaded/
# and records the source URL, fetch date and content hash in
# provider-dev/config/spec_pin.json.
#
# Lambda serves the spec unauthenticated under the API base. The canonical
# host is cloud.lambda.ai (the spec's own `servers` list names it the
# production server and cloud.lambdalabs.com the deprecated secondary; both
# hosts serve byte-identical documents). The URL is not versioned, so the pin
# (plus the committed snapshot) is the record of what was built. If a
# download does not match the recorded pin the script fails without writing
# anything; pass --update to accept the upstream change and rewrite the pin
# (treat the resulting snapshot diff as a reviewed spec refresh).
#
# The downloaded spec is validated with @apidevtools/swagger-parser before
# anything is written. The snapshot is the upstream bytes, verbatim -
# deterministic fixes are applied afterwards by
# provider-dev/scripts/clean_specs.mjs, which this script runs last.
#
# SPEC_NAME, SPEC_URL and SPEC_FILE come from
# provider-dev/scripts/lib/spec_helpers.mjs (the single source of provider
# constants).
#
# Usage: bin/fetch-spec.sh [--update]

set -euo pipefail

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO_ROOT="$( cd "$SCRIPT_DIR/.." && pwd )"
DOWNLOAD_DIR="$REPO_ROOT/provider-dev/downloaded"
PIN_FILE="$REPO_ROOT/provider-dev/config/spec_pin.json"

# Read the constants from the shared helper so they are defined once (the
# import is relative to the repo root, so no shell path reaches node).
eval "$(cd "$REPO_ROOT" && node --input-type=module -e "
const h = await import('./provider-dev/scripts/lib/spec_helpers.mjs');
console.log('SPEC_NAME=' + JSON.stringify(h.SPEC_NAME));
console.log('SPEC_URL=' + JSON.stringify(h.SPEC_URL));
console.log('SPEC_FILE=' + JSON.stringify(h.SPEC_FILE));
")"

UPDATE=false
if [ "${1:-}" = "--update" ]; then
  UPDATE=true
fi

# name|url|filename - one entry per upstream document
SPECS=(
  "${SPEC_NAME}|${SPEC_URL}|${SPEC_FILE}"
)

mkdir -p "$DOWNLOAD_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

for entry in "${SPECS[@]}"; do
  IFS='|' read -r name url filename <<< "$entry"
  echo "Fetching $name from $url"
  curl -fsSL "$url" -o "$TMP_DIR/$filename"
done

# Validate, verify against the pin (or write it), then move downloads into
# place. All validation/hash/JSON work is done in node for portability.
UPDATE="$UPDATE" TMP_DIR="$TMP_DIR" DOWNLOAD_DIR="$DOWNLOAD_DIR" PIN_FILE="$PIN_FILE" \
node "$REPO_ROOT/provider-dev/scripts/record_spec_pin.mjs" "${SPECS[@]}"

echo "Spec downloaded to $DOWNLOAD_DIR, pin recorded in $PIN_FILE"

node "$REPO_ROOT/provider-dev/scripts/clean_specs.mjs"
