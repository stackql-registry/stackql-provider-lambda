# StackQL lambda (Lambda Cloud API) provider - build, test and docs pipeline.
#
# Every step is deterministic and re-runnable; manual mapping decisions live
# in provider-dev/scripts (rules, skip codes, fix classes), never in
# hand-edited artifacts. `make all` runs the full chain and can be run at any
# stage to pick up upstream changes:
#   fetch/verify the spec pin -> clean -> inventory -> split service specs ->
#   mappings (+ stability check) -> pre-normalize -> normalize -> generate
#   (+ post-process, views) -> offline + integration + meta-route tests ->
#   docs -> website.
# `make all` never needs credentials and never bills; the live smoke targets
# (`make smoke*`) are separate and source .env when present. `make upgrade`
# is `all` accepting an upstream spec change (re-pins - review the diff).
#
# Requirements: Node >= 22.19, GNU make + bash, a stackql binary ($STACKQL,
# ./stackql or on PATH - bin/start-server.sh downloads one if none is found),
# Python 3 (a venv with pystackql is created on demand for the smoke suite),
# yarn for the website. Runs on Linux, macOS or WSL (under WSL keep the venv
# off the DrvFs mount: make smoke VENV=$HOME/.venvs/stackql-lambda).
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
VERSION := v00.00.00000
OPENAPI_DIR := provider-dev/openapi
SERVICES_DIR := $(OPENAPI_DIR)/src/$(PROVIDER)
PROVIDER_DIR := $(SERVICES_DIR)/$(VERSION)
SOURCE_DIR := provider-dev/source
CONFIG_DIR := provider-dev/config
# The repository docgen links from the Provider Summary on the docs landing
# page (the label is the URL's last path segment). Always the consuming
# repository's URL.
SOURCE_PROJECT ?= https://github.com/stackql-registry/stackql-provider-$(PROVIDER)
# Generator inputs are files, not inline JSON, so the Makefile, CI and the
# README share a single source of truth:
#   servers.json          the literal https://cloud.lambda.ai/api/v1
#   provider_config.json  bearer auth from LAMBDA_CLOUD_API_KEY
#   skip_files.json       split service specs left out of the provider (iam:
#                         the identity and access surface, out of scope
#                         pending review - NOTES.md finding 20)
# No pagination config is passed here: the token-paginated lists (audit
# events, instances, tickets) carry page_token at different depths, so
# post_process.mjs sets the pagination config per service.
PORT ?= 5444
VENV ?= .venv
PY := $(VENV)/bin/python
ENV_FILE := .env
# make check-mappings ALLOW_BREAKING=1 accepts an intended breaking release
ALLOW_BREAKING ?=
# make check-mappings BASELINE=<git ref> compares against another baseline
BASELINE ?= HEAD
# extra arguments for the smoke targets, e.g. make smoke SMOKE_ARGS=--live
SMOKE_ARGS ?=

.PHONY: help deps fetch-spec refresh-spec clean-specs inventory split mappings mappings-report check-mappings remap \
        pre-normalize normalize generate post-process build \
        test-offline test-integration test-meta test start-server stop-server server-status \
        venv smoke smoke-live smoke-read-only smoke-instance smoke-filesystem smoke-cleanup \
        docs website website-start clean all upgrade

help: ## show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-24s %s\n", $$1, $$2}'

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

split: ## split the cleaned spec into per-service specs (ordered path rules in service_names.json)
	npm run split -- --provider-name $(PROVIDER) --overwrite

mappings: ## append new upstream operations to all_services.csv and map them by rule (existing rows are locked)
	npm run generate-mappings -- --input-dir $(SOURCE_DIR) --output-dir $(CONFIG_DIR)
	npm run map-operations
	$(MAKE) check-mappings

mappings-report: ## print what the rules derive for every operation, beside the checked-in mapping, without writing
	npm run map-operations -- --report

check-mappings: ## fail on breaking mapping changes against the committed all_services.csv (ALLOW_BREAKING=1 to accept)
	node provider-dev/scripts/check_mappings.mjs --baseline $(BASELINE) $(if $(ALLOW_BREAKING),--allow-breaking,)

remap: ## DELIBERATE BREAKING CHANGE: re-derive every mapping from the rules, then report what moved
	npm run map-operations -- --remap
	node provider-dev/scripts/check_mappings.mjs --baseline $(BASELINE) --allow-breaking

pre-normalize: ## lower OpenAPI 3.1 constructs (nullable unions, const, examples) to 3.0
	npm run pre-normalize

normalize: ## generic provider-utils normalize pass (allOf flatten, oneOf/anyOf lowering, bare-array wrap)
	npm run normalize -- --api-dir $(SOURCE_DIR)

generate: ## generate the provider (bearer auth, literal server, naive request bodies, views), then post-process
	rm -rf $(OPENAPI_DIR)/*
	npm run generate-provider -- \
	  --provider-name $(PROVIDER) \
	  --input-dir $(SOURCE_DIR) \
	  --output-dir $(SERVICES_DIR) \
	  --config-path $(CONFIG_DIR)/all_services.csv \
	  --servers $(CONFIG_DIR)/servers.json \
	  --provider-config $(CONFIG_DIR)/provider_config.json \
	  --skip-files $(CONFIG_DIR)/skip_files.json \
	  --naive-req-body-translate \
	  --overwrite
	$(MAKE) post-process

# Views under ./views/<service>/views.yaml are spliced by generate
# automatically. The API has no GraphQL surface, so there is no graphql-merge
# stage (NOTES.md finding 16).

post-process: ## re-apply everything the generator cannot express (instance type pivot, bulk-array bindings, pagination, titles)
	npm run post-process

build: fetch-spec inventory split mappings pre-normalize normalize generate ## full spec -> provider pipeline

# ------------------------------------------------------------------- tests

test-offline: ## offline validation against the local file registry (SHOW / DESCRIBE, no network)
	npm run test-offline

test-integration: ## row-level and wire-level assertions against the mock Lambda Cloud API
	npm run test-integration

# The server is always torn down and the meta-route walk's exit status is
# preserved so a failure stops `make all`.
test-meta: ## meta-route walk (every service, resource, method) against a local stackql server
	bash bin/start-server.sh --provider $(PROVIDER) --registry "$(CURDIR)/$(OPENAPI_DIR)" --port $(PORT)
	node bin/test-meta-routes.cjs $(PROVIDER) --port $(PORT); status=$$?; bash bin/stop-server.sh --port $(PORT); exit $$status

test: test-offline test-integration test-meta ## all credential-free test layers

start-server: ## start a local stackql server on PORT (default 5444) over provider-dev/openapi
	bash bin/start-server.sh --provider $(PROVIDER) --registry "$(CURDIR)/$(OPENAPI_DIR)" --port $(PORT)

stop-server: ## stop the local stackql server
	bash bin/stop-server.sh --port $(PORT)

server-status: ## status of the local stackql server
	bash bin/server-status.sh --port $(PORT)

# ------------------------------------------------------------------- smoke

$(VENV)/bin/activate:
	python3 -m venv $(VENV)
	$(VENV)/bin/pip install --quiet --upgrade pip pystackql

venv: $(VENV)/bin/activate ## create the python venv with pystackql for the smoke suite

# The smoke targets source .env when present so a developer checkout works
# without exporting anything; CI sets the variable from a secret.
with_env = set -a; [ -f $(ENV_FILE) ] && source <(tr -d '\r' < $(ENV_FILE)); set +a;

smoke: venv ## live smoke suite with the locally generated provider - reads + cost-free writes (needs .env)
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

docs: ## generate the website docs (snake_case surface, source project link), sanitize for MDX, fix the bulk-array examples
	npm run generate-docs -- \
	  --provider-name $(PROVIDER) \
	  --provider-dir ./$(PROVIDER_DIR) \
	  --output-dir ./website \
	  --provider-data-dir ./provider-dev/docgen/provider-data \
	  --snake-case-aliases \
	  --source-project $(SOURCE_PROJECT)
	npm run sanitize-docs
	npm run fix-examples

website: ## build the docusaurus microsite (vendors the shared stackql config first)
	cd website && yarn install && yarn build

website-start: ## run the docusaurus dev server
	cd website && yarn install && yarn start

# ------------------------------------------------------------------- misc

clean: ## remove generated artifacts (provider output, docs, website build, test registry copy)
	rm -rf $(OPENAPI_DIR)/* website/build website/.docusaurus website/docs/services tests/integration/.registry-tmp stackql-server.log

all: deps build test docs website ## everything non-live: deps, pipeline (fails on upstream drift), tests, docs, site build

upgrade: deps refresh-spec inventory split mappings pre-normalize normalize generate test docs website ## `all`, but ACCEPTING an upstream spec change (re-pins - review the diff)
