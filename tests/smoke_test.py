#!/usr/bin/env python3
"""pystackql smoke test for the lambda (Lambda Cloud API) stackql provider.

Exercises the queries and mutations most likely to be used, against a real,
dedicated Lambda Cloud account, in three tiers:

ungated (free) - reads: the GPU market query (instance types with capacity
by region and price), regions, images, the instance inventory, the
forgot-to-terminate report and the vw_instance_costs view, SSH keys,
filesystems, firewall rules and rulesets, audit events; and cost-free writes: an SSH key (created, read,
deleted), a firewall ruleset (created, updated, deleted), and a REPLACE of
the inbound firewall rules that adds one rule and restores the original list.

--with-instance (billable, cents) - the instance lifecycle the Terraform
provider documentation leads with: launch one instance of the cheapest type
that has capacity, poll to active, rename it, terminate it, and wait until it
is gone. Lambda bills per minute from the moment an instance passes its
health checks (not while it is booting or terminating), and the instance is
terminated as soon as it is active, so a run is billed one or two minutes -
about 0.02 to 0.05 USD at 129 cents per hour. The run refuses to launch a
type priced above --max-hourly-cents (default 200), so a catalog change can
never make it expensive, and it terminates whatever it launched when the
boot budget (--boot-timeout) runs out. When no type under the cap has
capacity the lifecycle is skipped with a notice, not failed: capacity is
point-in-time data.

--with-filesystem (billable, storage) - a filesystem created and deleted.
Filesystems bill per GiB used; an empty filesystem deleted within the run
costs nothing measurable.

Support tickets are never opened by this suite (the integration suite covers
them against the mock).

Everything created is named `stackql-smoke-<stamp>`. Every run, in every
mode, starts with the breadcrumb sweep: ANY instance whose name starts with
`stackql-smoke-` is terminated (a stranded GPU instance is the most
expensive failure mode there is), and leftover stackql-smoke-* SSH keys,
firewall rulesets, filesystems and firewall rules are removed. The write
tiers tear down in `finally` blocks and the run ends with the same sweep.
Resources without the name prefix are never touched.

Credentials come from the environment, exactly as the provider reads them:

    export LAMBDA_CLOUD_API_KEY=...

Never run this against a production account.

Usage:
    pip install pystackql
    python tests/smoke_test.py                    # local provider-dev/openapi registry (default)
    python tests/smoke_test.py --live             # the published provider in the stackql registry
    python tests/smoke_test.py --read-only        # read smokes only (the sweep still runs)
    python tests/smoke_test.py --with-instance    # plus the gated instance lifecycle
    python tests/smoke_test.py --with-filesystem  # plus the gated filesystem lifecycle
    python tests/smoke_test.py --cleanup-only     # just the breadcrumb sweep
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[1]
PROVIDER = "lambda"
SMOKE_PREFIX = "stackql-smoke-"
# The API allows one request per second, and one launch per 12 seconds.
INTER_REQUEST_DELAY_S = 1.1
LAUNCH_DELAY_S = 12.5
POLL_S = 10
TERMINATE_TIMEOUT_S = 600
# The API only accepts public IPv4 source networks (documentation and
# private ranges are refused), so the smoke rules admit one well-known public
# resolver address on an unused high port, for the seconds they exist.
SMOKE_RULE_SOURCE = "1.1.1.1/32"
SMOKE_RULE_PORT = 65000
# Response transforms (the instance type pivot) and objectKey projection on
# RETURNING need a current stackql; this is the release the suite was
# verified with.
MIN_STACKQL_VERSION = (0, 12, 718)

ERROR_RE = re.compile(
    r"http response status code: [45]|over HTTP error|error assembling|"
    r"cannot find matching operation|FindRoute|no matching operation|"
    r"cannot find any viable servers|parser error|panic|does NOT match SQL type|"
    r"no request body for operation|schema unsuitable|required param not supplied|"
    r"cannot find provider|could not locate|SQL logic error|no such column|aborting DDL",
    re.I,
)
RATE_LIMIT_RE = re.compile(r"status code: 429|rate-limit|Too Many Requests", re.I)
# launch refusals that describe the state of the market or the account, not
# a defect in the provider: skipped with a notice, never failed
CAPACITY_RE = re.compile(r"insufficient-capacity|Not enough capacity", re.I)
ACCOUNT_RE = re.compile(r"quota-exceeded|account-inactive|billing|payment|global/duplicate|instance-operations/launch/file-system", re.I)


class Smoke:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.stamp = str(int(time.time()))[-7:]
        self.name = f"{SMOKE_PREFIX}{self.stamp}"
        self.results: list[tuple[str, str, str]] = []
        self.requests = 0
        self.last_launch = 0.0
        self.created: dict[str, str] = {}
        self.billed: list[tuple[str, float]] = []

        if not os.environ.get("LAMBDA_CLOUD_API_KEY"):
            sys.exit("LAMBDA_CLOUD_API_KEY is not set - see the module docstring (or put it in .env and use `make smoke`)")

        from pystackql import StackQL

        if not args.live:
            reg_path = (BASE_DIR / "provider-dev" / "openapi").resolve()
            if not (reg_path / "src" / PROVIDER).is_dir():
                sys.exit(f"no generated provider under {reg_path} - run `make build` first")
            reg_url = "file://" + reg_path.as_posix()
            self.sq = StackQL(output="dict", custom_registry=reg_url)
            # pystackql only serialises {"url": ...}; a local file registry
            # additionally needs localDocRoot + nopVerify - patch the exec
            # params in place (compact JSON, shell-quoted).
            full = json.dumps(
                {"url": reg_url, "localDocRoot": reg_path.as_posix(), "verifyConfig": {"nopVerify": True}},
                separators=(",", ":"),
            )
            if sys.platform.startswith("win"):
                quoted = '"' + full.replace('"', '\\"') + '"'
            else:
                import shlex
                quoted = shlex.quote(full)
            params = self.sq.local_query_executor.params
            for i, p in enumerate(params):
                if p == "--registry":
                    params[i + 1] = quoted
                    break
        else:
            self.sq = StackQL(output="dict")
        self.ensure_stackql_version()
        if args.live:
            self.pull_published_provider()

    def ensure_stackql_version(self) -> None:
        def parse(v: str) -> tuple[int, ...]:
            return tuple(int(x) for x in re.findall(r"\d+", str(v))[:3])

        current = parse(getattr(self.sq, "version", "") or "")
        if current and current >= MIN_STACKQL_VERSION:
            return
        print(f"stackql {self.sq.version} at {self.sq.bin_path} is older than "
              f"v{'.'.join(map(str, MIN_STACKQL_VERSION))} - upgrading pystackql's binary")
        self.sq.upgrade(showprogress=False)
        if parse(self.sq.version) < MIN_STACKQL_VERSION:
            sys.exit(f"stackql {self.sq.version} is still too old after upgrade")

    def pull_published_provider(self) -> None:
        raw = self.sq.local_query_executor.execute(f"REGISTRY PULL {PROVIDER}")
        text = " ".join(str(raw.get(k) or "") for k in ("data", "error", "exception")).strip()
        if re.search(r"error|not found|cannot|fail", text, re.I) and "successfully" not in text.lower():
            sys.exit(f"--live: the {PROVIDER} provider could not be pulled from the stackql registry "
                     f"(is it published yet?): {text[:300]}")
        print(f"pulled the published {PROVIDER} provider: {text[:160]}")

    # ------------------------------------------------------------------ core
    def q(self, sql: str, launch: bool = False):
        if self.requests:
            time.sleep(INTER_REQUEST_DELAY_S)
        if launch:
            wait = LAUNCH_DELAY_S - (time.time() - self.last_launch)
            if self.last_launch and wait > 0:
                time.sleep(wait)
            self.last_launch = time.time()
        self.requests += 1
        # pystackql's executor is used directly: its result formatter returns
        # the rows and drops stderr whenever stdout is non-empty, and stackql
        # prints `null` to stdout beside an API error - which would turn every
        # failed statement into an empty result.
        try:
            raw = self.sq.local_query_executor.execute(sql)
        except Exception as exc:  # noqa: BLE001
            return [], str(exc)
        if "exception" in raw:
            return [], str(raw["exception"])
        stdout = str(raw.get("data") or "").strip()
        stderr = str(raw.get("error") or "").strip()
        rows: list = []
        if stdout:
            try:
                parsed = json.loads(stdout)
                rows = parsed if isinstance(parsed, list) else ([] if parsed is None else [parsed])
            except ValueError:
                rows = [{"message": stdout}]
        if RATE_LIMIT_RE.search(stderr):
            return rows, "RATE LIMITED (429) - harness pacing bug: " + stderr
        if ERROR_RE.search(stderr) or ERROR_RE.search(stdout if not rows or "message" in rows[0] else ""):
            return rows, stderr or stdout
        return rows, None

    def record(self, name: str, ok: bool, detail: str = "") -> bool:
        self.results.append((name, "PASS" if ok else "FAIL", detail))
        print(f"  {'PASS' if ok else 'FAIL'}  {name}{('  [' + detail[:200] + ']') if detail and not ok else ''}")
        return ok

    def skip(self, name: str, why: str) -> None:
        self.results.append((name, "SKIP", why))
        print(f"  SKIP  {name}  [{why[:200]}]")

    def step(self, name: str, sql: str, expect_rows: bool = False, contains: str | None = None, check=None):
        rows, err = self.q(sql)
        if err:
            self.record(name, False, err)
            return None
        blob = json.dumps(rows, default=str)
        if expect_rows and not rows:
            self.record(name, False, "expected rows, got none")
            return None
        if contains and contains not in blob:
            self.record(name, False, f"'{contains}' not in {blob[:100]}")
            return None
        if check is not None:
            try:
                ok = bool(check(rows))
            except Exception as exc:  # noqa: BLE001
                ok = False
                blob = f"{exc!r} on {blob[:100]}"
            if not ok:
                self.record(name, False, f"check failed on {blob[:160]}")
                return None
        self.record(name, True)
        return rows

    def expect_error(self, name: str, sql: str, pattern: str) -> None:
        _, err = self.q(sql)
        self.record(name, bool(err and re.search(pattern, err, re.I)), err or "no error raised")

    @staticmethod
    def as_json(value):
        if isinstance(value, str):
            try:
                return json.loads(value)
            except ValueError:
                return None
        return value

    @staticmethod
    def id_list(ids) -> str:
        return json.dumps(list(ids))

    # ------------------------------------------------------- breadcrumb sweep
    def smoke_instances(self) -> list[dict]:
        rows, err = self.q(f"SELECT id, name, status FROM {PROVIDER}.instances.instances")
        if err:
            print(f"  WARN instance list failed: {err[:160]}")
            return []
        return [r for r in rows if str(r.get("name") or "").startswith(SMOKE_PREFIX)]

    def terminate_instances(self, ids: list[str]) -> bool:
        """One bulk request for every id, then wait until none of them is listed."""
        if not ids:
            return True
        rows, err = self.q(f"EXEC /*+ SHOWRESULTS */ {PROVIDER}.instances.instances.terminate @instance_ids='{self.id_list(ids)}'")
        if err and not re.search(r"status code: 404", err):
            print(f"  WARN terminate failed: {err[:200]}")
        return self.wait_gone(ids)

    def wait_gone(self, ids: list[str], timeout: int = TERMINATE_TIMEOUT_S) -> bool:
        start = time.time()
        left = list(ids)
        while time.time() - start < timeout:
            rows, err = self.q(f"SELECT id, status FROM {PROVIDER}.instances.instances")
            if not err:
                left = [r["id"] for r in rows if r["id"] in ids and r.get("status") != "terminated"]
                if not left:
                    return True
            time.sleep(POLL_S)
        print(f"  WARN still listed after {timeout}s: {left}")
        return False

    def rule_rows(self) -> tuple[list[dict], str | None]:
        rows, err = self.q(f"SELECT protocol, port_range, source_network, description FROM {PROVIDER}.firewall.firewall_rules")
        if err:
            return [], err
        rules = []
        for r in rows:
            rule = {"protocol": r["protocol"], "source_network": r["source_network"], "description": r.get("description") or ""}
            ports = self.as_json(r.get("port_range"))
            if ports:
                rule["port_range"] = [int(p) for p in ports]
            rules.append(rule)
        return rules, None

    def replace_rules(self, rules: list[dict]):
        return self.q(f"REPLACE {PROVIDER}.firewall.firewall_rules SET data = '{json.dumps(rules)}' "
                      f"RETURNING protocol, port_range, source_network, description")

    def cleanup(self, header: str = "breadcrumb sweep") -> int:
        print(f"== {header} ==")
        removed = 0
        failed = 0
        p = PROVIDER

        stranded = self.smoke_instances()
        if stranded:
            for r in stranded:
                print(f"  terminating instance {r['name']} ({r['id']}, {r.get('status')})")
            ok = self.terminate_instances([r["id"] for r in stranded])
            removed, failed = removed + (len(stranded) if ok else 0), failed + (0 if ok else len(stranded))

        for resource, label in (("firewall.firewall_rulesets", "firewall ruleset"), ("filesystems.filesystems", "filesystem"),
                                ("ssh_keys.ssh_keys", "SSH key")):
            rows, err = self.q(f"SELECT id, name FROM {p}.{resource}")
            if err:
                print(f"  WARN sweep list of {resource} failed: {err[:160]}")
                failed += 1
                continue
            for r in [x for x in rows if str(x.get("name") or "").startswith(SMOKE_PREFIX)]:
                print(f"  removing {label} {r['name']} ({r['id']})")
                _, err = self.q(f"DELETE FROM {p}.{resource} WHERE id = '{r['id']}'")
                ok = not err or bool(re.search(r"status code: 404", err))
                if not ok:
                    print(f"  WARN could not delete {label} {r['id']}: {err[:160]}")
                removed, failed = removed + ok, failed + (not ok)

        rules, err = self.rule_rows()
        if not err and any(str(r["description"]).startswith(SMOKE_PREFIX) for r in rules):
            keep = [r for r in rules if not str(r["description"]).startswith(SMOKE_PREFIX)]
            print(f"  removing {len(rules) - len(keep)} stackql-smoke firewall rule(s)")
            _, err = self.replace_rules(keep)
            removed, failed = removed + (not err), failed + bool(err)

        print(f"  {removed} resource(s) removed" + (f", {failed} FAILED - check the account" if failed else ""))
        return failed

    # -------------------------------------------------------------- read path
    def read_smokes(self) -> None:
        print("== read smokes ==")
        p = PROVIDER
        self.step("show services (9)", f"SHOW SERVICES IN {p}", check=lambda r: len(r) == 9)
        self.step("show resources in instance_types", f"SHOW RESOURCES IN {p}.instance_types", contains="regional_capacity")
        self.step("describe instance_types (the pivoted columns)", f"DESCRIBE EXTENDED {p}.instance_types.instance_types", contains="price_cents_per_hour")

        # the GPU market query, in its three forms
        types = self.step("instance types: one row per type with specs, price and capacity regions",
                          f"SELECT name, gpu_description, gpus, vcpus, memory_gib, storage_gib, architecture, price_cents_per_hour, "
                          f"regions_with_capacity_available FROM {p}.instance_types.instance_types",
                          expect_rows=True,
                          check=lambda r: all(int(x["price_cents_per_hour"]) > 0 and int(x["vcpus"]) > 0 and isinstance(self.as_json(x["regions_with_capacity_available"]), list) for x in r))
        if types is not None:
            none = [x for x in types if not self.as_json(x["regions_with_capacity_available"])]
            self.record(f"zero-capacity types are valid rows ({len(none)} of {len(types)} types have no capacity right now)", True)
        self.step("GPU market query: types with capacity, sorted by price",
                  f"SELECT name, gpu_description, gpus, price_cents_per_hour / 100.0 AS usd_per_hour, "
                  f"json_array_length(regions_with_capacity_available) AS regions FROM {p}.instance_types.instance_types "
                  f"WHERE json_array_length(regions_with_capacity_available) > 0 ORDER BY price_cents_per_hour",
                  check=lambda r: [float(x["usd_per_hour"]) for x in r] == sorted(float(x["usd_per_hour"]) for x in r))
        pairs = self.step("regional capacity: one row per type and region with capacity",
                          f"SELECT region_name, region_description, name, gpus, price_cents_per_hour FROM {p}.instance_types.regional_capacity",
                          check=lambda r: all(x["region_name"] and int(x["price_cents_per_hour"]) > 0 for x in r))
        if types is not None and pairs is not None:
            expected = sum(len(self.as_json(x["regions_with_capacity_available"]) or []) for x in types)
            # two reads of point-in-time data, a moment apart: equal unless capacity moved in between
            self.record(f"regional capacity agrees with the per-type arrays ({len(pairs)} rows)", abs(len(pairs) - expected) <= 2, f"{len(pairs)} vs {expected}")
        self.step("capacity by region (aggregate)",
                  f"SELECT region_name, COUNT(*) AS types, MIN(price_cents_per_hour) AS cheapest_cents FROM {p}.instance_types.regional_capacity GROUP BY region_name")

        # catalog
        self.step("regions", f"SELECT name, description FROM {p}.regions.regions", expect_rows=True)
        self.step("images (nested region)", f"SELECT id, name, family, version, architecture, json_extract(region, '$.name') AS region FROM {p}.images.images",
                  expect_rows=True, check=lambda r: all(x["family"] and x["region"] for x in r))

        # inventory (an empty account returns no rows - the statement must still succeed)
        for label, sql in (
            ("instances", f"SELECT id, name, status, ip, json_extract(region, '$.name') AS region, json_extract(instance_type, '$.name') AS instance_type FROM {p}.instances.instances"),
            ("forgot-to-terminate report (instances joined to hourly price)",
             f"SELECT i.name, i.status, json_extract(i.region, '$.name') AS region, t.name AS instance_type, t.gpus, t.price_cents_per_hour "
             f"FROM {p}.instances.instances i INNER JOIN {p}.instance_types.instance_types t ON json_extract(i.instance_type, '$.name') = t.name"),
            ("the vw_instance_costs view (region and instance type flattened, price in USD, hours since first_healthy)",
             f"SELECT id, name, status, region, instance_type, gpus, price_cents_per_hour, usd_per_hour, usd_per_day, first_healthy, hours_running "
             f"FROM {p}.instances.vw_instance_costs"),
            ("run rate by instance type (the view aggregated)",
             f"SELECT instance_type, COUNT(*) AS instances, SUM(usd_per_hour) AS usd_per_hour FROM {p}.instances.vw_instance_costs GROUP BY instance_type"),
            ("SSH keys", f"SELECT id, name, public_key FROM {p}.ssh_keys.ssh_keys"),
            ("filesystems", f"SELECT id, name, mount_point, is_in_use, bytes_used, json_extract(region, '$.name') AS region FROM {p}.filesystems.filesystems"),
            ("filesystems nothing mounts", f"SELECT name, bytes_used FROM {p}.filesystems.filesystems WHERE is_in_use = 0"),
            ("firewall rulesets", f"SELECT id, name, json_extract(region, '$.name') AS region, rules, instance_ids FROM {p}.firewall.firewall_rulesets"),
        ):
            self.step(f"inventory: {label}", sql)
        self.step("inbound firewall rules", f"SELECT protocol, port_range, source_network, description FROM {p}.firewall.firewall_rules")
        self.step("firewall rules open to the world", f"SELECT protocol, port_range, description FROM {p}.firewall.firewall_rules WHERE source_network = '0.0.0.0/0'")
        self.step("global firewall ruleset (singleton)", f"SELECT id, name, rules FROM {p}.firewall.global_firewall_ruleset", check=lambda r: len(r) == 1)
        since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 7 * 86400))
        self.step("audit events of the last 7 days (start filter, token pagination)",
                  f"SELECT event_id, event_time, action, resource_name, surface FROM {p}.audit.audit_events WHERE start = '{since}'",
                  check=lambda r: len({x["event_id"] for x in r}) == len(r))
        self.step("audit events filtered by resource_type (<service>.<resource>)", f"SELECT event_id, action, resource_name FROM {p}.audit.audit_events WHERE start = '{since}' AND resource_type = 'cloud.api_key'",
                  check=lambda r: all(x["resource_name"] == "api_key" for x in r))
        self.step("support tickets (read only)", f"SELECT id, subject, status, created_at FROM {p}.support.tickets")
        self.expect_error("unknown instance id -> 404 surfaced", f"SELECT id FROM {p}.instances.instances WHERE id = '00000000000000000000000000000000'", r"status code: 40[04]")

    # ------------------------------------------------------ free write tier
    def ssh_key_lifecycle(self) -> None:
        p = PROVIDER
        public_key = self.ephemeral_public_key()
        rows = self.step("ssh key INSERT ... RETURNING",
                         f"INSERT INTO {p}.ssh_keys.ssh_keys (name, public_key) SELECT '{self.name}', '{public_key}' RETURNING id, name, public_key",
                         check=lambda r: len(r) == 1 and r[0]["name"] == self.name and r[0]["id"])
        if not rows:
            return
        key_id = self.created["ssh_key"] = rows[0]["id"]
        self.step("ssh key read back by name", f"SELECT id, name, public_key FROM {p}.ssh_keys.ssh_keys WHERE name = '{self.name}'",
                  check=lambda r: len(r) == 1 and r[0]["id"] == key_id and r[0]["public_key"].split()[1] == public_key.split()[1])
        self.expect_error("duplicate ssh key name refused", f"INSERT INTO {p}.ssh_keys.ssh_keys (name, public_key) SELECT '{self.name}', '{public_key}'", r"status code: 4")
        if self.step("ssh key DELETE", f"DELETE FROM {p}.ssh_keys.ssh_keys WHERE id = '{key_id}'") is not None:
            self.created.pop("ssh_key", None)
        self.step("ssh key is gone", f"SELECT id FROM {p}.ssh_keys.ssh_keys WHERE name = '{self.name}'", check=lambda r: len(r) == 0)

    def ruleset_lifecycle(self) -> None:
        p = PROVIDER
        rows, err = self.q(f"SELECT name FROM {p}.regions.regions")
        regions = sorted(r["name"] for r in rows or [])
        # the API documents that firewall rules do not apply in us-south-1
        region = next((r for r in ("us-east-1", "us-west-1") if r in regions), next((r for r in regions if r != "us-south-1"), None))
        if err or not region:
            self.record("pick a region for the firewall ruleset", False, err or "no regions")
            return
        rules = json.dumps([{"protocol": "tcp", "port_range": [SMOKE_RULE_PORT, SMOKE_RULE_PORT], "source_network": SMOKE_RULE_SOURCE, "description": self.name}])
        rows, err = self.q(f"INSERT INTO {p}.firewall.firewall_rulesets (name, region, rules) SELECT '{self.name}', '{region}', '{rules}' "
                           f"RETURNING id, name, json_extract(region, '$.name') AS region, rules")
        if err and re.search(r"status code: 40[34]|not enabled|feature", err, re.I):
            self.skip("firewall ruleset lifecycle", f"firewall rulesets are not available to this account: {err[:160]}")
            return
        if not self.record(f"firewall ruleset INSERT ... RETURNING ({region})", bool(not err and rows and rows[0]["name"] == self.name and rows[0]["region"] == region), err or json.dumps(rows)[:160]):
            return
        rs_id = self.created["ruleset"] = rows[0]["id"]
        self.step("firewall ruleset read back by id", f"SELECT id, name, rules, instance_ids FROM {p}.firewall.firewall_rulesets WHERE id = '{rs_id}'",
                  check=lambda r: len(r) == 1 and self.as_json(r[0]["rules"])[0]["source_network"] == SMOKE_RULE_SOURCE and self.as_json(r[0]["instance_ids"]) == [])
        two = json.dumps([{"protocol": "tcp", "port_range": [SMOKE_RULE_PORT, SMOKE_RULE_PORT], "source_network": SMOKE_RULE_SOURCE, "description": self.name},
                          {"protocol": "icmp", "source_network": SMOKE_RULE_SOURCE, "description": f"{self.name} ping"}])
        self.step("firewall ruleset UPDATE (PATCH: rules only, name untouched)", f"UPDATE {p}.firewall.firewall_rulesets SET rules = '{two}' WHERE id = '{rs_id}' RETURNING name, rules",
                  check=lambda r: len(r) == 1 and r[0]["name"] == self.name and len(self.as_json(r[0]["rules"])) == 2)
        self.step("firewall ruleset rule audit (json_each over rules)",
                  f"SELECT f.name, json_extract(r.value, '$.protocol') AS protocol, json_extract(r.value, '$.source_network') AS source FROM {p}.firewall.firewall_rulesets f, json_each(f.rules) r WHERE f.id = '{rs_id}'",
                  check=lambda r: {x["protocol"] for x in r} == {"tcp", "icmp"})
        if self.step("firewall ruleset DELETE", f"DELETE FROM {p}.firewall.firewall_rulesets WHERE id = '{rs_id}'") is not None:
            self.created.pop("ruleset", None)

    def firewall_rules_replace(self) -> None:
        """REPLACE is a full replacement: add one inert rule, prove the list is exactly what was sent, restore."""
        original, err = self.rule_rows()
        if err:
            self.record("read the inbound firewall rules", False, err)
            return
        extra = {"protocol": "tcp", "port_range": [SMOKE_RULE_PORT, SMOKE_RULE_PORT], "source_network": SMOKE_RULE_SOURCE, "description": self.name}
        self.created["firewall_rule"] = self.name
        try:
            rows, err = self.replace_rules(original + [extra])
            self.record(f"firewall rules REPLACE ({len(original)} existing + 1) ... RETURNING", bool(not err and len(rows) == len(original) + 1), err or json.dumps(rows)[:160])
            now, err = self.rule_rows()
            self.record("the smoke rule is in the list", bool(not err and any(r["description"] == self.name and r.get("port_range") == [SMOKE_RULE_PORT, SMOKE_RULE_PORT] for r in now)), err or json.dumps(now)[:160])
        finally:
            _, err = self.replace_rules(original)
            now, err2 = self.rule_rows()
            key = lambda r: json.dumps(r, sort_keys=True)  # noqa: E731
            if self.record("firewall rules restored: the list is exactly what was sent (full replacement)",
                           bool(not err and not err2 and sorted(map(key, now)) == sorted(map(key, original))), err or err2 or json.dumps(now)[:160]):
                self.created.pop("firewall_rule", None)

    def free_writes(self) -> None:
        print("== free write lifecycles ==")
        try:
            self.ssh_key_lifecycle()
            self.ruleset_lifecycle()
            self.firewall_rules_replace()
        finally:
            if self.created and self.cleanup("free write teardown sweep") == 0:
                self.created.clear()

    # --------------------------------------------------- gated: filesystem
    def filesystem_lifecycle(self) -> None:
        print("== gated: filesystem lifecycle ==")
        p = PROVIDER
        rows, err = self.q(f"SELECT region_name FROM {p}.instance_types.regional_capacity")
        region = sorted({r["region_name"] for r in rows or []})[0] if rows else "us-east-1"
        try:
            rows, err = self.q(f"INSERT INTO {p}.filesystems.filesystems (name, region) SELECT '{self.name}', '{region}' "
                               f"RETURNING id, name, mount_point, is_in_use, json_extract(region, '$.name') AS region")
            if err and ACCOUNT_RE.search(err):
                self.skip("filesystem lifecycle", f"the account cannot create a filesystem right now: {err[:160]}")
                return
            if not self.record(f"filesystem INSERT ... RETURNING ({region})", bool(not err and rows and rows[0]["name"] == self.name), err or json.dumps(rows)[:160]):
                return
            fs_id = self.created["filesystem"] = rows[0]["id"]
            self.step("filesystem listed, not in use", f"SELECT id, name, is_in_use, bytes_used FROM {p}.filesystems.filesystems WHERE name = '{self.name}'",
                      check=lambda r: len(r) == 1 and r[0]["id"] == fs_id and str(r[0]["is_in_use"]).lower() in ("false", "0"))
            if self.step("filesystem DELETE ... RETURNING deleted_ids", f"DELETE FROM {p}.filesystems.filesystems WHERE id = '{fs_id}' RETURNING deleted_ids",
                         check=lambda r: len(r) == 1 and self.as_json(r[0]["deleted_ids"]) == [fs_id]) is not None:
                self.created.pop("filesystem", None)
                self.billed.append(("filesystem: empty, deleted within the run", 0.0))
        finally:
            if "filesystem" in self.created and self.cleanup("filesystem teardown sweep") == 0:
                self.created.pop("filesystem", None)

    # ----------------------------------------------------- gated: instance
    def candidates(self) -> list[dict]:
        rows, err = self.q(f"SELECT region_name, name, gpus, price_cents_per_hour FROM {PROVIDER}.instance_types.regional_capacity")
        if err:
            self.record("read the capacity market", False, err)
            return []
        return sorted((r for r in rows if int(r["price_cents_per_hour"]) <= self.args.max_hourly_cents),
                      key=lambda r: (int(r["price_cents_per_hour"]), r["name"], r["region_name"]))

    def instance_lifecycle(self) -> None:
        print("== gated: instance lifecycle ==")
        p = PROVIDER
        cands = self.candidates()
        if not cands:
            self.skip("instance lifecycle", f"no instance type priced at or under {self.args.max_hourly_cents} cents per hour has capacity right now - nothing launched")
            return
        print(f"  cheapest type with capacity: {cands[0]['name']} in {cands[0]['region_name']} at {int(cands[0]['price_cents_per_hour'])} cents/h "
              f"(cap {self.args.max_hourly_cents}); billed per minute once active, terminated as soon as it is")

        launched: dict | None = None
        active_at = None
        try:
            public_key = self.ephemeral_public_key()
            rows = self.step("ssh key for the instance", f"INSERT INTO {p}.ssh_keys.ssh_keys (name, public_key) SELECT '{self.name}', '{public_key}' RETURNING id",
                             check=lambda r: len(r) == 1)
            if not rows:
                return
            self.created["ssh_key"] = rows[0]["id"]

            tags = json.dumps([{"key": "managed-by", "value": "stackql-smoke"}])
            tried = []
            for cand in cands[:4]:
                tried.append(f"{cand['name']}@{cand['region_name']}")
                # from here on an instance may exist even if the statement reports an error
                self.created["instance"] = "launch requested"
                rows, err = self.q(
                    f"INSERT INTO {p}.instances.instances (region_name, instance_type_name, ssh_key_names, name, tags) "
                    f"SELECT '{cand['region_name']}', '{cand['name']}', '[\"{self.name}\"]', '{self.name}', '{tags}' RETURNING instance_ids",
                    launch=True)
                if err and CAPACITY_RE.search(err):
                    print(f"  note  {cand['name']} in {cand['region_name']} has no capacity any more, trying the next candidate")
                    continue
                if err and ACCOUNT_RE.search(err):
                    self.skip("instance lifecycle", f"the account cannot launch right now: {err[:200]}")
                    return
                ids = self.as_json(rows[0].get("instance_ids")) if rows and not err else None
                if not self.record(f"launch INSERT ... RETURNING instance_ids ({cand['name']} in {cand['region_name']})", bool(ids and len(ids) == 1), err or json.dumps(rows)[:200]):
                    return
                launched = {"id": ids[0], "cents": int(cand["price_cents_per_hour"]), "type": cand["name"], "region": cand["region_name"], "at": time.time()}
                self.created["instance"] = ids[0]
                break
            if not launched:
                self.skip("instance lifecycle", f"capacity was gone for every candidate by launch time ({', '.join(tried)}) - nothing launched")
                return

            iid = launched["id"]
            self.step("launched instance is in the inventory", f"SELECT id, name, status FROM {p}.instances.instances",
                      check=lambda r: any(x["id"] == iid and x["name"] == self.name for x in r))

            status = ""
            while time.time() - launched["at"] < self.args.boot_timeout:
                rows, err = self.q(f"SELECT id, status, ip, hostname FROM {p}.instances.instances WHERE id = '{iid}'")
                status = rows[0].get("status") if rows and not err else status
                if status == "active":
                    active_at = time.time()
                    break
                if status in ("unhealthy", "terminated", "terminating", "preempted"):
                    break
                time.sleep(POLL_S)
            boot_s = int(time.time() - launched["at"])
            if status == "active":
                self.record(f"instance reaches active ({boot_s}s)", True)
                self.step("forgot-to-terminate report lists the instance with its hourly price",
                          f"SELECT i.id, i.name, i.status, t.price_cents_per_hour FROM {p}.instances.instances i "
                          f"INNER JOIN {p}.instance_types.instance_types t ON json_extract(i.instance_type, '$.name') = t.name WHERE i.status = 'active'",
                          check=lambda r: any(x["id"] == iid and int(x["price_cents_per_hour"]) == launched["cents"] for x in r))
                self.step("vw_instance_costs lists the instance with its hourly price and hours_running",
                          f"SELECT id, instance_type, price_cents_per_hour, usd_per_hour, hours_running FROM {p}.instances.vw_instance_costs WHERE status = 'active'",
                          check=lambda r: any(x["id"] == iid and int(x["price_cents_per_hour"]) == launched["cents"] for x in r))
                self.step("instance UPDATE (rename, keeping the sweep prefix)", f"UPDATE {p}.instances.instances SET name = '{self.name}-renamed' WHERE id = '{iid}' RETURNING id, name",
                          check=lambda r: len(r) == 1 and r[0]["name"] == f"{self.name}-renamed")
            else:
                self.skip("instance reaches active", f"status {status or 'unknown'} after {boot_s}s (budget {self.args.boot_timeout}s) - terminating without the active-state checks")
        finally:
            if launched:
                requested = time.time()
                rows, err = self.q(f"EXEC /*+ SHOWRESULTS */ {p}.instances.instances.terminate @instance_ids='{self.id_list([launched['id']])}'")
                self.record("EXEC terminate (@instance_ids array) returns the terminated instance", bool(not err and rows and rows[0].get("id") == launched["id"]), err or json.dumps(rows)[:200])
                if active_at:
                    minutes = max(1, math.ceil((requested - active_at) / 60))
                    self.billed.append((f"{launched['type']} in {launched['region']}, {minutes} billed minute(s) at {launched['cents']} cents/h", minutes * launched["cents"] / 60 / 100))
                else:
                    self.billed.append((f"{launched['type']} in {launched['region']}, never active - not billed", 0.0))
                if self.record("terminated instance leaves the inventory", self.wait_gone([launched["id"]])):
                    self.created.pop("instance", None)
            # the name sweep catches an instance whose id never came back
            self.cleanup("instance teardown sweep")
            left = self.smoke_instances()
            if self.record("no stackql-smoke instance is left in the account", not left, json.dumps(left)[:200]):
                self.created.pop("instance", None)
                self.created.pop("ssh_key", None)

    # ---------------------------------------------------------------- helpers
    @staticmethod
    def ephemeral_public_key() -> str:
        """A throwaway ed25519 public key; the private half is discarded, so nothing can log in."""
        with tempfile.TemporaryDirectory() as tmp:
            key = Path(tmp) / "key"
            try:
                subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "stackql-smoke", "-f", str(key)],
                               check=True, capture_output=True, timeout=30)
                return key.with_suffix(".pub").read_text().strip()
            except (OSError, subprocess.SubprocessError):
                sys.exit("ssh-keygen is required for the write lifecycles (it generates the throwaway SSH key)")

    # ---------------------------------------------------------------- summary
    def summary(self) -> int:
        print("\n== summary ==")
        counts = {"PASS": 0, "FAIL": 0, "SKIP": 0}
        for name, status, note in self.results:
            counts[status] = counts.get(status, 0) + 1
            if status != "PASS":
                print(f"  {status:5s} {name}  [{note[:200]}]")
        tiers = ["reads"]
        if not self.args.read_only:
            tiers.append("free writes")
        if self.args.with_instance:
            tiers.append("instance lifecycle")
        if self.args.with_filesystem:
            tiers.append("filesystem lifecycle")
        print(f"  {counts['PASS']} passed, {counts['FAIL']} failed, {counts['SKIP']} skipped; {self.requests} statements "
              f"(registry: {'public' if self.args.live else 'local'}, {' + '.join(tiers)}, stackql {self.sq.version})")
        total = sum(v for _, v in self.billed)
        print(f"  estimated cost: {total:.2f} USD" + (f" ({'; '.join(k for k, _ in self.billed)})" if self.billed else " (nothing billable ran)"))
        if self.created:
            print(f"  WARNING resources possibly left behind: {self.created} - run `make smoke-cleanup` and check the account")
        return 1 if counts["FAIL"] or self.created else 0


def main() -> int:
    ap = argparse.ArgumentParser(description="lambda provider smoke test")
    ap.add_argument("--live", action="store_true", help="run against the published provider in the stackql registry (default: the local provider-dev/openapi file registry)")
    ap.add_argument("--cleanup-only", action="store_true", help="run the breadcrumb sweep and exit")
    ap.add_argument("--read-only", action="store_true", help="read smokes only (the breadcrumb sweep still runs)")
    ap.add_argument("--with-instance", action="store_true", help="BILLABLE: also run the instance launch -> active -> terminate lifecycle")
    ap.add_argument("--with-filesystem", action="store_true", help="BILLABLE: also run the filesystem create / delete lifecycle")
    ap.add_argument("--max-hourly-cents", type=int, default=200, help="refuse to launch an instance type priced above this, in US cents per hour (default 200)")
    ap.add_argument("--boot-timeout", type=int, default=600, help="seconds to wait for the instance to become active before terminating it anyway (default 600)")
    args = ap.parse_args()
    if args.read_only and (args.with_instance or args.with_filesystem):
        ap.error("--read-only cannot be combined with --with-instance / --with-filesystem")

    # progress is visible line by line when the output is piped (a gated run
    # spends minutes waiting for an instance to boot)
    sys.stdout.reconfigure(line_buffering=True)
    smoke = Smoke(args)
    print(f"lambda smoke test  registry={'public' if args.live else 'local'}  name={smoke.name}  stackql={smoke.sq.version}")
    failed = smoke.cleanup()
    if args.cleanup_only:
        return 1 if failed else 0
    try:
        smoke.read_smokes()
        if not args.read_only:
            smoke.free_writes()
        if args.with_filesystem:
            smoke.filesystem_lifecycle()
        if args.with_instance:
            smoke.instance_lifecycle()
    finally:
        # anything still recorded as created gets one more sweep; the record
        # is cleared only when the sweep leaves nothing behind
        if smoke.created and smoke.cleanup("final sweep") == 0 and not smoke.smoke_instances():
            smoke.created.clear()
    return smoke.summary()


if __name__ == "__main__":
    sys.exit(main())
