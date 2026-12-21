--- 
title: instance_types
hide_title: false
hide_table_of_contents: false
keywords:
  - instance_types
  - instance_types
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the instance_types resource in the lambda instance_types service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists an <code>instance_types</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="instance_types" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.instance_types.instance_types" /></td></tr>
</tbody></table>

## Fields

The following fields are returned by `SELECT` queries:

<Tabs
    defaultValue="list"
    values={[
        { label: 'list', value: 'list' }
    ]}
>
<TabItem value="list">

An instance type with its specifications, price and the regions that have capacity.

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
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>The name of the instance type. (example: gpu_8x_h100_sxm5gdr)</td>
</tr>
<tr>
    <td><CopyableCode code="architecture" /></td>
    <td><code>string</code></td>
    <td>The CPU architecture of the instance type. (x86_64, arm64)</td>
</tr>
<tr>
    <td><CopyableCode code="description" /></td>
    <td><code>string</code></td>
    <td>A description of the instance type. (example: 8x H100 (80 GB SXM5))</td>
</tr>
<tr>
    <td><CopyableCode code="gpu_description" /></td>
    <td><code>string</code></td>
    <td>The type of GPU used by this instance type. (example: H100 (80 GB SXM5))</td>
</tr>
<tr>
    <td><CopyableCode code="gpus" /></td>
    <td><code>integer</code></td>
    <td>The number of GPUs.</td>
</tr>
<tr>
    <td><CopyableCode code="memory_gib" /></td>
    <td><code>integer</code></td>
    <td>The amount of RAM in gibibytes (GiB).</td>
</tr>
<tr>
    <td><CopyableCode code="price_cents_per_hour" /></td>
    <td><code>integer</code></td>
    <td>The price of the instance type in US cents per hour.</td>
</tr>
<tr>
    <td><CopyableCode code="regions_with_capacity_available" /></td>
    <td><code>array</code></td>
    <td>The regions in which this instance type has capacity (name, description). Empty when there is none. Capacity is point-in-time: the regions reported are those with capacity at the moment of the request, and they change continuously.</td>
</tr>
<tr>
    <td><CopyableCode code="storage_gib" /></td>
    <td><code>integer</code></td>
    <td>The amount of storage in gibibytes (GiB).</td>
</tr>
<tr>
    <td><CopyableCode code="vcpus" /></td>
    <td><code>integer</code></td>
    <td>The number of virtual CPUs.</td>
</tr>
</tbody>
</table>
</TabItem>
</Tabs>

## Methods

The following methods are available for this resource:

<table>
<thead>
    <tr>
    <th>Name</th>
    <th>Accessible by</th>
    <th>Required Params</th>
    <th>Optional Params</th>
    <th>Description</th>
    </tr>
</thead>
<tbody>
<tr>
    <td><a href="#list"><CopyableCode code="list" /></a></td>
    <td><CopyableCode code="select" /></td>
    <td></td>
    <td><a href="#parameter-workspace_id"><code>workspace_id</code></a></td>
    <td>Retrieves a list of the instance types currently offered on Lambda's public cloud, as well as details about each type. Details include resource specifications, pricing, and regional availability.<br /><br />Capacity is point-in-time: the regions reported are those with capacity at the moment of the request, and they change continuously.</td>
</tr>
</tbody>
</table>

## Parameters

Parameters can be passed in the `WHERE` clause of a query. Check the [Methods](#methods) section to see which parameters are required or optional for each operation.

<table>
<thead>
    <tr>
    <th>Name</th>
    <th>Datatype</th>
    <th>Description</th>
    </tr>
</thead>
<tbody>
<tr id="parameter-workspace_id">
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) of the workspace to filter by</td>
</tr>
</tbody>
</table>

## `SELECT` examples

<Tabs
    defaultValue="list"
    values={[
        { label: 'list', value: 'list' }
    ]}
>
<TabItem value="list">

Retrieves a list of the instance types currently offered on Lambda's public cloud, as well as details about each type. Details include resource specifications, pricing, and regional availability.<br /><br />Capacity is point-in-time: the regions reported are those with capacity at the moment of the request, and they change continuously.

```sql
SELECT
name,
architecture,
description,
gpu_description,
gpus,
memory_gib,
price_cents_per_hour,
regions_with_capacity_available,
storage_gib,
vcpus
FROM lambda.instance_types.instance_types
WHERE workspace_id = '{{ workspace_id }}'
;
```
</TabItem>
</Tabs>
