---
title: lambda
hide_title: false
hide_table_of_contents: false
keywords:
  - lambda
  - lambda cloud
  - gpu cloud
  - gpu capacity
  - gpu pricing
  - neocloud
  - stackql
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: Query, provision and manage Lambda Cloud resources using SQL - instance types with regional GPU capacity and pricing, on-demand instances (launch, restart, terminate), SSH keys, filesystems, images, firewall rules and rulesets, audit events and support tickets
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
id: 'provider-intro'
softwareApplication: true
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';

Query, provision and operate Lambda Cloud using SQL - instance types with their specifications, price and the regions that have capacity, on-demand instances (launch, update, restart, terminate), SSH keys, filesystems, images, inbound firewall rules and firewall rulesets, audit events and support tickets. GPU capacity and price by region, running instances with their hourly cost, and SSH key and firewall hygiene are the queries this provider exists for.


:::info[Provider Summary] 

total services: __9__  
total resources: __15__  
source project: __[stackql-provider-lambda](https://github.com/stackql-registry/stackql-provider-lambda)__  

:::

See also:
[[` SHOW `]](https://stackql.io/docs/language-spec/show) [[` DESCRIBE `]](https://stackql.io/docs/language-spec/describe)  [[` REGISTRY `]](https://stackql.io/docs/language-spec/registry)
* * *

## Installation

To pull the latest version of the `lambda` provider, run the following command:

```bash
REGISTRY PULL lambda;
```
> To view previous provider versions or to pull a specific provider version, see [here](https://stackql.io/docs/language-spec/registry).

## Scope

This provider covers the Lambda Cloud API served from `https://cloud.lambda.ai/api/v1`: instance types with capacity and pricing (`instance_types`), on-demand instances and their lifecycle (`instances`), `regions`, `images`, `ssh_keys`, `filesystems`, inbound firewall rules and rulesets (`firewall`), audit events (`audit`) and support tickets (`support`). The surface is generated from the OpenAPI document Lambda publishes - 34 operations across 9 services and 15 resources, one of them a view. Lambda does not publish a Terraform provider; Terraform coverage of Lambda Cloud is community-maintained (`elct9620/lambdalabs` in the Terraform Registry).

## Authentication

The provider authenticates with a Lambda Cloud API key sent as a bearer token. Generate a key in the Lambda Cloud console under [API keys](https://cloud.lambda.ai/api-keys), export it as <CopyableCode code="LAMBDA_CLOUD_API_KEY" />, and StackQL picks it up with no further configuration:

```bash
export LAMBDA_CLOUD_API_KEY='secret_...'
```

or using PowerShell:

```powershell
$env:LAMBDA_CLOUD_API_KEY = 'secret_...'
```

<details>

<summary>Using a different environment variable</summary>

To read the key from another variable - for example <CopyableCode code="LAMBDALABS_API_KEY" />, the variable the community Terraform provider reads - use the <CopyableCode code="--auth" /> flag of the <code>stackql</code> program:

```bash
AUTH='{ "lambda": { "type": "bearer", "credentialsenvvar": "LAMBDALABS_API_KEY" }}'
stackql shell --auth="${AUTH}"
```

or using PowerShell:

```powershell
$Auth = "{ 'lambda': { 'type': 'bearer', 'credentialsenvvar': 'LAMBDALABS_API_KEY' }}"
stackql.exe shell --auth=$Auth
```

</details>

## Account scope

The API key determines the account; no resource is scoped by an organization or project identifier, so every query runs against the account the key belongs to and no scoping variable is needed.

## Capacity is point-in-time

`regions_with_capacity_available` reports the regions in which an instance type could be launched at the moment of the request. It changes continuously: a type that shows capacity in a query can be gone by the time a launch is issued (the launch then fails with `instance-operations/launch/insufficient-capacity`), and a type with no capacity is still a valid row with an empty list. Every query against `instance_types` and `regional_capacity` is a fresh read.

## Rate limits and pagination

The API allows one request per second, and one launch request per 12 seconds. Collections are returned complete in a single response, with three exceptions that page with a `page_token`: audit events, support tickets, and instances when `page_size` is set. StackQL follows the token transparently, so a `SELECT` returns every row; use the `start` and `end` parameters to bound an audit event query.

## Known limitations

- Nested objects (`region`, `instance_type`, `rules`) are JSON columns addressed with `json_extract` and `json_each`; the `vw_instance_costs` view flattens the instance inventory.
- Boolean columns compare as `0` and `1` (`WHERE is_in_use = 0`).
- Array and object valued fields in `INSERT`, `UPDATE` and `REPLACE` are written as JSON string literals.
- Sort with `ORDER BY` and filter with `WHERE` rather than combining `ORDER BY` with `LIMIT`: the limit is applied to the rows as they arrive, before the sort.
- Launch is an `INSERT` that returns an array of instance IDs; restart and terminate are bulk `EXEC` operations that take an `@instance_ids` JSON array and return one row per instance.

## Example Queries

Try the following queries using `stackql shell`, or run them from a script or CI pipeline with `stackql exec`.

### GPU capacity and price by region

Instance types that can be launched right now, one row for every instance type and region that currently has capacity:

```sql
SELECT region_name,
       name AS instance_type,
       gpu_description,
       gpus,
       vcpus,
       memory_gib,
       price_cents_per_hour / 100.0 AS usd_per_hour
FROM lambda.instance_types.regional_capacity
ORDER BY price_cents_per_hour, region_name;
```

### The instance type catalog

The whole catalog, one row per instance type including the types with no capacity anywhere, with the specifications as columns and the capacity regions as a JSON array:

```sql
SELECT name,
       gpu_description,
       gpus,
       vcpus,
       memory_gib,
       storage_gib,
       architecture,
       price_cents_per_hour / 100.0 AS usd_per_hour,
       json_array_length(regions_with_capacity_available) AS regions_with_capacity
FROM lambda.instance_types.instance_types
ORDER BY price_cents_per_hour;
```

### Price per GPU

The hourly price per GPU for the types that are available somewhere:

```sql
SELECT name,
       gpus,
       price_cents_per_hour / 100.0 AS usd_per_hour,
       price_cents_per_hour / gpus / 100.0 AS usd_per_gpu_hour
FROM lambda.instance_types.instance_types
WHERE gpus > 0
  AND json_array_length(regions_with_capacity_available) > 0
ORDER BY price_cents_per_hour / gpus;
```

### Capacity by region

How many instance types each region can launch, and the cheapest of them:

```sql
SELECT region_name,
       COUNT(*) AS instance_types,
       MIN(price_cents_per_hour) / 100.0 AS cheapest_usd_per_hour
FROM lambda.instance_types.regional_capacity
GROUP BY region_name
ORDER BY region_name;
```

### The forgot-to-terminate report

Every running instance with its hourly and daily cost and the hours since it became billable, from the `vw_instance_costs` view over the instance inventory:

```sql
SELECT name,
       status,
       region,
       instance_type,
       gpus,
       usd_per_hour,
       usd_per_day,
       hours_running
FROM lambda.instances.vw_instance_costs
ORDER BY usd_per_hour DESC;
```

### Instance inventory joined to the catalog

The same report built from the resources themselves, joining each instance to its instance type with `json_extract`:

```sql
SELECT i.id,
       i.name,
       i.status,
       json_extract(i.region, '$.name') AS region,
       t.name AS instance_type,
       t.gpus,
       t.price_cents_per_hour / 100.0 AS usd_per_hour,
       ROUND((julianday('now') - julianday(i.first_healthy)) * 24, 1) AS hours_running
FROM lambda.instances.instances i
INNER JOIN lambda.instance_types.instance_types t
  ON json_extract(i.instance_type, '$.name') = t.name
ORDER BY t.price_cents_per_hour DESC;
```

### The hourly run rate by instance type

What the account is spending per hour, grouped by instance type:

```sql
SELECT instance_type,
       COUNT(*) AS instances,
       SUM(usd_per_hour) AS usd_per_hour
FROM lambda.instances.vw_instance_costs
GROUP BY instance_type;
```

### Launch an instance

Launch one instance; `ssh_key_names` and `tags` are JSON arrays, and the launch returns the new instance IDs as an array:

```sql
INSERT INTO lambda.instances.instances (
  region_name,
  instance_type_name,
  ssh_key_names,
  name,
  tags
)
SELECT
  'us-east-1',
  'gpu_1x_a10',
  '["my-key"]',
  'training-run-42',
  '[{"key": "team", "value": "research"}]'
RETURNING instance_ids;
```

### Rename an instance

The instance update is partial, so a rename leaves the tags untouched:

```sql
UPDATE lambda.instances.instances
SET name = 'training-run-42-done'
WHERE id = '0920582c7ff041399e34823a0be62549'
RETURNING id, name, status;
```

### Restart and terminate instances

Restart and terminate are bulk operations: `@instance_ids` is a JSON array of one or more instance IDs sent in a single request, and the result has one row per instance:

```sql
EXEC /*+ SHOWRESULTS */ lambda.instances.instances.restart
  @instance_ids='["0920582c7ff041399e34823a0be62549"]';
```

```sql
EXEC /*+ SHOWRESULTS */ lambda.instances.instances.terminate
  @instance_ids='["0920582c7ff041399e34823a0be62549", "cb1c7d0bd4034b1bb2a5ec9e2eb1d1a0"]';
```

### SSH keys per instance

The SSH keys each running instance was launched with, one row per instance and key:

```sql
SELECT i.name AS instance,
       json_extract(i.region, '$.name') AS region,
       k.value AS ssh_key_name
FROM lambda.instances.instances i,
     json_each(i.ssh_key_names) k;
```

### Unused SSH keys

Keys by the number of running instances that use them, where a key with none is a candidate for removal:

```sql
SELECT k.name AS ssh_key,
       COUNT(u.value) AS instances
FROM lambda.ssh_keys.ssh_keys k
LEFT JOIN (
  SELECT j.value AS value
  FROM lambda.instances.instances i, json_each(i.ssh_key_names) j
) u ON u.value = k.name
GROUP BY k.name;
```

### Register and remove an SSH key

Register a public key, and remove a key by id:

```sql
INSERT INTO lambda.ssh_keys.ssh_keys (name, public_key)
SELECT 'my-key', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... user@host'
RETURNING id, name;
```

```sql
DELETE FROM lambda.ssh_keys.ssh_keys
WHERE id = 'ddf9a910ceb744a0bb95242cbba6cb50';
```

### Firewall exposure

Inbound rules that admit traffic from any address:

```sql
SELECT protocol, port_range, description
FROM lambda.firewall.firewall_rules
WHERE source_network = '0.0.0.0/0';
```

### Firewall ruleset rules

Every rule of every firewall ruleset, one row per rule, with the number of instances the ruleset is attached to:

```sql
SELECT f.name AS ruleset,
       json_extract(f.region, '$.name') AS region,
       json_extract(r.value, '$.protocol') AS protocol,
       json_extract(r.value, '$.port_range') AS port_range,
       json_extract(r.value, '$.source_network') AS source_network,
       json_array_length(f.instance_ids) AS instances
FROM lambda.firewall.firewall_rulesets f,
     json_each(f.rules) r;
```

### Replace the inbound rules

`REPLACE` overwrites the whole inbound rule list, so rules left out of `data` are removed:

```sql
REPLACE lambda.firewall.firewall_rules
SET data = '[
  {"protocol": "tcp", "port_range": [22, 22], "source_network": "0.0.0.0/0", "description": "ssh"},
  {"protocol": "tcp", "port_range": [443, 443], "source_network": "0.0.0.0/0", "description": "https"}
]'
RETURNING protocol, port_range, source_network;
```

### Filesystem inventory

Filesystems with their region, mount point, usage and whether an instance has them mounted:

```sql
SELECT name,
       json_extract(region, '$.name') AS region,
       mount_point,
       is_in_use,
       bytes_used / 1073741824.0 AS gib_used
FROM lambda.filesystems.filesystems;
```

### Unmounted filesystems

Filesystems that bill for their storage while no instance uses them:

```sql
SELECT name, bytes_used / 1073741824.0 AS gib_used
FROM lambda.filesystems.filesystems
WHERE is_in_use = 0;
```

### Audit events over a period

What happened in the account between two timestamps, bounded with `start` and `end`:

```sql
SELECT event_time, action, resource_name, actor_email, client_ip, surface
FROM lambda.audit.audit_events
WHERE start = '2026-09-01T00:00:00Z'
  AND "end" = '2026-10-01T00:00:00Z';
```

### API key events

Events on one resource type only, where `resource_type` takes the form `<service>.<resource>`:

```sql
SELECT event_time, action, actor_email
FROM lambda.audit.audit_events
WHERE resource_type = 'cloud.api_key';
```

### The instance runtime ledger

Every instance that was launched and terminated, with how long it ran, from the paired `launched` and `terminated` audit events:

```sql
SELECT json_extract(l.additional_details, '$.instance_type') AS instance_type,
       json_extract(l.additional_details, '$.region') AS region,
       l.event_time AS launched_at,
       t.event_time AS terminated_at,
       ROUND((julianday(t.event_time) - julianday(l.event_time)) * 1440, 1) AS minutes
FROM lambda.audit.audit_events l
INNER JOIN lambda.audit.audit_events t
  ON json_extract(t.additional_details, '$.instance_lrn') = json_extract(l.additional_details, '$.instance_lrn')
WHERE l.resource_type = 'cloud.instance'
  AND t.resource_type = 'cloud.instance'
  AND l.action = 'launched'
  AND t.action = 'terminated';
```

### The rentable GPU market across providers

Lambda capacity and pricing beside the NVIDIA Cloud Functions GPU inventory, with the `nvidia` provider installed and its credentials set:

```sql
SELECT 'lambda' AS provider,
       region_name AS location,
       gpu_description AS gpu,
       name AS instance_type,
       price_cents_per_hour
FROM lambda.instance_types.regional_capacity
UNION ALL
SELECT 'nvidia' AS provider,
       cluster_group AS location,
       gpu,
       instance_type,
       NULL AS price_cents_per_hour
FROM nvidia.nvcf_deployments.vw_gpu_capacity;
```


## Services
<div class="row">
<div class="providerDocColumn">
<a href="/services/audit/">audit</a><br />
<a href="/services/filesystems/">filesystems</a><br />
<a href="/services/firewall/">firewall</a><br />
<a href="/services/images/">images</a><br />
<a href="/services/instance_types/">instance_types</a><br />
</div>
<div class="providerDocColumn">
<a href="/services/instances/">instances</a><br />
<a href="/services/regions/">regions</a><br />
<a href="/services/ssh_keys/">ssh_keys</a><br />
<a href="/services/support/">support</a><br />
</div>
</div>
