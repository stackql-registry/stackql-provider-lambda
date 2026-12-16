--- 
title: vw_instance_costs
hide_title: false
hide_table_of_contents: false
keywords:
  - vw_instance_costs
  - instances
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the vw_instance_costs resource in the lambda instances service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>vw_instance_costs</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="vw_instance_costs" /></td></tr>
<tr><td><b>Type</b></td><td>View</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.instances.vw_instance_costs" /></td></tr>
</tbody></table>

## Fields

The following fields are returned by this view:

<table>
<thead>
    <tr>
    <th>Name</th>
    <th>Datatype</th>
    <th>Description</th>
    </tr>
</thead>
<tbody>
<tr>
    <td><CopyableCode code="id" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The unique identifier (ID) of the instance.</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The name of the instance.</td>
</tr>
<tr>
    <td><CopyableCode code="status" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The current status of the instance (booting, active, unhealthy, terminating, terminated or preempted).</td>
</tr>
<tr>
    <td><CopyableCode code="region" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The name of the region the instance is deployed in.</td>
</tr>
<tr>
    <td><CopyableCode code="instance_type" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The name of the instance type.</td>
</tr>
<tr>
    <td><CopyableCode code="gpu_description" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The type of GPU used by the instance type.</td>
</tr>
<tr>
    <td><CopyableCode code="gpus" /></td>
    <td><CopyableCode code="integer" /></td>
    <td>The number of GPUs.</td>
</tr>
<tr>
    <td><CopyableCode code="price_cents_per_hour" /></td>
    <td><CopyableCode code="integer" /></td>
    <td>The price of the instance type in US cents per hour.</td>
</tr>
<tr>
    <td><CopyableCode code="usd_per_hour" /></td>
    <td><CopyableCode code="number" /></td>
    <td>The price of the instance type in USD per hour.</td>
</tr>
<tr>
    <td><CopyableCode code="usd_per_day" /></td>
    <td><CopyableCode code="number" /></td>
    <td>The price of the instance type in USD per 24 hours.</td>
</tr>
<tr>
    <td><CopyableCode code="first_healthy" /></td>
    <td><CopyableCode code="string" /></td>
    <td>When the instance first became healthy (billing starts), or null if it never has.</td>
</tr>
<tr>
    <td><CopyableCode code="hours_running" /></td>
    <td><CopyableCode code="number" /></td>
    <td>Hours since first_healthy, to one decimal place; null while the instance is booting.</td>
</tr>
<tr>
    <td><CopyableCode code="ip" /></td>
    <td><CopyableCode code="string" /></td>
    <td>The public IPv4 address of the instance.</td>
</tr>
<tr>
    <td><CopyableCode code="ssh_key_names" /></td>
    <td><CopyableCode code="array" /></td>
    <td>The names of the SSH keys that are allowed to access the instance (JSON array).</td>
</tr>
</tbody>
</table>

## `SELECT` Examples

```sql
SELECT
  id,
  name,
  status,
  region,
  instance_type,
  gpu_description,
  gpus,
  price_cents_per_hour,
  usd_per_hour,
  usd_per_day,
  first_healthy,
  hours_running,
  ip,
  ssh_key_names
FROM lambda.instances.vw_instance_costs;
```

## SQL Definition

<Tabs
defaultValue="Sqlite3"
values={[
{ label: 'Sqlite3', value: 'Sqlite3' },
{ label: 'Postgres', value: 'Postgres' }
]}
>
<TabItem value="Sqlite3">

```sql
SELECT id,
       name,
       status,
       json_extract(region, '$.name') AS region,
       json_extract(instance_type, '$.name') AS instance_type,
       json_extract(instance_type, '$.gpu_description') AS gpu_description,
       json_extract(instance_type, '$.specs.gpus') AS gpus,
       json_extract(instance_type, '$.price_cents_per_hour') AS price_cents_per_hour,
       json_extract(instance_type, '$.price_cents_per_hour') / 100.0 AS usd_per_hour,
       json_extract(instance_type, '$.price_cents_per_hour') * 24 / 100.0 AS usd_per_day,
       first_healthy,
       ROUND((julianday('now') - julianday(first_healthy)) * 24, 1) AS hours_running,
       ip,
       ssh_key_names
FROM lambda.instances.instances
```

</TabItem>
<TabItem value="Postgres">

```sql
SELECT id,
       name,
       status,
       region::jsonb->>'name' AS region,
       instance_type::jsonb->>'name' AS instance_type,
       instance_type::jsonb->>'gpu_description' AS gpu_description,
       (instance_type::jsonb->'specs'->>'gpus')::int AS gpus,
       (instance_type::jsonb->>'price_cents_per_hour')::int AS price_cents_per_hour,
       (instance_type::jsonb->>'price_cents_per_hour')::numeric / 100.0 AS usd_per_hour,
       (instance_type::jsonb->>'price_cents_per_hour')::numeric * 24 / 100.0 AS usd_per_day,
       first_healthy,
       ROUND(EXTRACT(EPOCH FROM (now() - first_healthy::timestamptz)) / 3600, 1) AS hours_running,
       ip,
       ssh_key_names
FROM lambda.instances.instances
```

</TabItem>
</Tabs>
