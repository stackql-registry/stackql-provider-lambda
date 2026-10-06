# StackQL lambda (Lambda Cloud API) provider build pipeline.
#
# Every step is deterministic and re-runnable; manual mapping decisions live
# in provider-dev/scripts, never in hand-edited artifacts. `make all` runs
# the full chain and can be run at any stage to pick up upstream changes:
# fetch/verify the spec pin -> clean -> inventory -> split service specs ->
# mappings (+ stability check) -> pre-normalize -> normalize -> generate ->
# post-process -> offline + integration + meta-route tests -> docs ->
# website build. The smoke targets (live, need credentials) are separate so
# `all` never touches a real account.
#
# Requirements: Node >= 20, GNU make, a stackql binary ($STACKQL, ./stackql
# or on PATH), Python 3 (a venv with pystackql is created on demand for the
# smoke suite), yarn for the website. Runs under Linux / WSL / macOS.
#
# Live credentials for the smoke suite (never committed - .env is
# gitignored; the smoke targets source it if present):
#   LAMBDA_CLOUD_API_KEY   Lambda Cloud API key
#
# Cost: `make smoke` is free (reads, an SSH key, a firewall ruleset). The two
# billable lifecycles are separate, deliberate targets: `make smoke-instance`
# launches one instance of the cheapest type with capacity and terminates it
# within the run (cents), `make smoke-filesystem` creates and deletes an
# empty filesystem. Every smoke run starts by terminating any
# stackql-smoke-* instance it finds.

SHELL := bash
.DEFAULT_GOAL := help

PROVIDER := lambda
SOURCE_PROJECT ?= https://github.com/stackql-registry/stackql-provider-$(PROVIDER)
SERVICES_DIR := provider-dev/openapi/src/$(PROVIDER)
# Generator inputs are files, not inline JSON, so the Makefile, CI and the
# README share a single source of truth:
#   servers.json          the literal https://cloud.lambda.ai/api/v1
#   provider_config.json  bearer auth from LAMBDA_CLOUD_API_KEY
# No pagination config is passed here: two list operations paginate
# (audit events, tickets) and their page_token lives at different depths, so
# post_process.mjs sets the pagination config on those two services only.
SERVERS := provider-dev/config/servers.json
PROVIDER_CONFIG := provider-dev/config/provider_config.json
VENV := .venv
PY := $(VENV)/bin/python
ENV_FILE := .env
# make check-mappings ALLOW_BREAKING=1 accepts an intended breaking release
ALLOW_BREAKING ?=
# make check-mappings BASELINE=<git ref> compares against another baseline
BASELINE ?= HEAD
# extra arguments for the smoke targets, e.g. make smoke SMOKE_ARGS=--live
SMOKE_ARGS ?=

.PHONY: help deps fetch-spec refresh-spec clean-specs inventory split mappings check-mappings remap pre-normalize \
        normalize generate post-process build test-offline test-integration test-meta test venv \
        smoke smoke-live smoke-read-only smoke-instance smoke-filesystem smoke-cleanup \
        docs website website-start clean all upgrade

help: ## show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-20s %s\n", $$1, $$2}'

deps: ## install node dependencies (latest @stackql/provider-utils and @stackql/pgwire-lite per package.json ranges)
	npm install

# ---------------------------------------------------------------- pipeline

fetch-spec: ## download the Cloud API spec, verify it against the pin (fails on drift), then clean it
	npm run fetch-spec

refresh-spec: ## download the spec and ACCEPT the upstream change (rewrites the pin - review the diff)
	npm run fetch-spec -- --update

clean-specs: ## re-run the deterministic spec fixes on the pinned snapshot (no download)
	npm run clean-specs

inventory: ## build provider-dev/config/endpoint_inventory.csv from the cleaned spec
	npm run build-inventory

split: ## split the cleaned spec into the per-service specs
	npm run split -- --provider-name $(PROVIDER) --overwrite

mappings: ## append new upstream operations to all_services.csv and map them by rule (existing rows are locked)
	npm run generate-mappings -- --input-dir provider-dev/source --output-dir provider-dev/config
	npm run map-operations
	$(MAKE) check-mappings

check-mappings: ## fail on breaking mapping changes against the committed all_services.csv (ALLOW_BREAKING=1 to accept)
	node provider-dev/scripts/check_mappings.mjs --baseline $(BASELINE) $(if $(ALLOW_BREAKING),--allow-breaking,)

remap: ## DELIBERATE BREAKING CHANGE: re-derive every mapping from the rules, then report what moved
	npm run map-operations -- --remap
	node provider-dev/scripts/check_mappings.mjs --baseline $(BASELINE) --allow-breaking

pre-normalize: ## lower OpenAPI 3.1 constructs to 3.0
	npm run pre-normalize

normalize: ## generic provider-utils normalize pass (anyOf/allOf flatten, opaque objects, ...)
	npm run normalize -- --api-dir provider-dev/source

generate: ## generate the provider (bearer auth, literal server, naive request body translate)
	rm -rf provider-dev/openapi/src
	npm run generate-provider -- \
	  --provider-name $(PROVIDER) \
	  --input-dir provider-dev/source \
	  --output-dir $(SERVICES_DIR) \
	  --config-path provider-dev/config/all_services.csv \
	  --servers $(SERVERS) \
	  --provider-config $(PROVIDER_CONFIG) \
	  --naive-req-body-translate \
	  --overwrite
	$(MAKE) post-process

post-process: ## re-apply generated-provider fixes (instance type pivot, bulk-array bindings, pagination)
	npm run post-process

build: fetch-spec inventory split mappings pre-normalize normalize generate ## full spec -> provider pipeline

# ------------------------------------------------------------------- tests

test-offline: ## quick offline validation against the local file registry (SHOW / DESCRIBE)
	npm run test-offline

test-integration: ## row-level integration tests against the mock Lambda Cloud API
	npm run test-integration

test-meta: ## meta-route suite against a local stackql server
	npm run start-server
	npm run test-meta-routes -- $(PROVIDER); status=$$?; npm run stop-server; exit $$status

test: test-offline test-integration test-meta ## all non-live test layers

$(VENV)/bin/activate:
	python3 -m venv $(VENV)
	$(VENV)/bin/pip install --quiet --upgrade pip pystackql

venv: $(VENV)/bin/activate ## create the python venv with pystackql for the smoke suite

# The smoke targets source .env when present so a developer checkout works
# without exporting anything; CI sets the variable from a secret.
with_env = set -a; [ -f $(ENV_FILE) ] && source <(tr -d '\r' < $(ENV_FILE)); set +a;

smoke: venv ## live smoke suite with the locally generated provider - reads + free writes (SMOKE_ARGS=--live for the published provider)
	@$(with_env) $(PY) tests/smoke_test.py $(SMOKE_ARGS)

smoke-live: venv ## live smoke suite against the PUBLISHED provider in the stackql registry (post-publish verification)
	@$(with_env) $(PY) tests/smoke_test.py --live $(SMOKE_ARGS)

smoke-read-only: venv ## live read smokes only, no writes, no cost
	@$(with_env) $(PY) tests/smoke_test.py --read-only $(SMOKE_ARGS)

smoke-instance: venv ## BILLABLE (cents): smoke suite plus the gated instance launch -> active -> terminate lifecycle
	@$(with_env) $(PY) tests/smoke_test.py --with-instance $(SMOKE_ARGS)

smoke-filesystem: venv ## BILLABLE (storage): smoke suite plus the gated filesystem create / delete lifecycle
	@$(with_env) $(PY) tests/smoke_test.py --with-filesystem $(SMOKE_ARGS)

smoke-cleanup: venv ## terminate stackql-smoke-* instances, remove stackql-smoke-* keys, rulesets and filesystems, and exit
	@$(with_env) $(PY) tests/smoke_test.py --cleanup-only $(SMOKE_ARGS)

# -------------------------------------------------------------------- docs

docs: ## generate the website docs, then sanitize
	npm run generate-docs -- \
	  --provider-name $(PROVIDER) \
	  --provider-dir ./$(SERVICES_DIR)/v00.00.00000 \
	  --output-dir ./website \
	  --provider-data-dir ./provider-dev/docgen/provider-data \
	  --source-project $(SOURCE_PROJECT)
	npm run sanitize-docs

website: ## build the docusaurus microsite (vendors shared config first)
	cd website && yarn install && yarn build

website-start: ## run the docusaurus dev server
	cd website && yarn install && yarn start

clean: ## remove generated artifacts (provider output, docs, website build, test registry copy)
	rm -rf provider-dev/openapi/src website/build website/.docusaurus website/docs/services tests/integration/.registry-tmp

all: deps build test docs website ## everything non-live: deps, pipeline (fails on upstream drift), tests, docs, site build

upgrade: deps refresh-spec inventory split mappings pre-normalize normalize generate test docs website ## `all`, but ACCEPTING an upstream spec change (re-pins - review the diff)
