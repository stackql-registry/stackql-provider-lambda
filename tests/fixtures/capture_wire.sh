#!/usr/bin/env bash

# Captures public catalog responses from the live Lambda Cloud API into
# tests/fixtures/wire/ for the mock server to replay: instance types (the
# name-keyed map, with point-in-time capacity), regions, images and the
# default inbound firewall rules. Read-only, free, and none of it is account
# data. Instance, SSH key, filesystem, ticket and audit event shapes are NOT
# captured - the mock synthesizes them from the response schemas in the
# pinned spec, so no account data is ever committed.
#
# Usage: LAMBDA_CLOUD_API_KEY=... tests/fixtures/capture_wire.sh

set -euo pipefail

: "${LAMBDA_CLOUD_API_KEY:?LAMBDA_CLOUD_API_KEY is not set}"
BASE="https://cloud.lambda.ai/api/v1"
OUT="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )/wire"
mkdir -p "$OUT"

for entry in "instance-types|instance_types" "regions|regions" "images|images" "firewall-rules|firewall_rules"; do
  IFS='|' read -r path name <<< "$entry"
  echo "GET $BASE/$path -> wire/$name.json"
  curl -fsS -H "Authorization: Bearer $LAMBDA_CLOUD_API_KEY" "$BASE/$path" \
    | node -e 'let d="";process.stdin.on("data",(c)=>d+=c).on("end",()=>process.stdout.write(JSON.stringify(JSON.parse(d),null,2)+"\n"))' \
    > "$OUT/$name.json"
  sleep 1.2   # the API allows one request per second
done
