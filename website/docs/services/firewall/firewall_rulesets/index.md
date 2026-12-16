--- 
title: firewall_rulesets
hide_title: false
hide_table_of_contents: false
keywords:
  - firewall_rulesets
  - firewall
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the firewall_rulesets resource in the lambda firewall service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>firewall_rulesets</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="firewall_rulesets" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.firewall.firewall_rulesets" /></td></tr>
</tbody></table>

## Fields

The following fields are returned by `SELECT` queries:

<Tabs
    defaultValue="get"
    values={[
        { label: 'get', value: 'get' },
        { label: 'list', value: 'list' }
    ]}
>
<TabItem value="get">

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
    <td><code>string</code></td>
    <td>The unique identifier of the firewall ruleset. (example: c4d291f47f9d436fa39f58493ce3b50d)</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>The name of the firewall ruleset. (example: My Firewall Ruleset)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The workspace in which the firewall ruleset was created. (example: ddaedf1b7a0e41ac981711504493b242)</td>
</tr>
<tr>
    <td><CopyableCode code="created" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the firewall ruleset was created. Formatted as an ISO 8601 timestamp.</td>
</tr>
<tr>
    <td><CopyableCode code="instance_ids" /></td>
    <td><code>array</code></td>
    <td>The IDs of instances this firewall ruleset is associated with.</td>
</tr>
<tr>
    <td><CopyableCode code="region" /></td>
    <td><code>object</code></td>
    <td>The region in which the firewall ruleset is deployed. (title: Region)</td>
</tr>
<tr>
    <td><CopyableCode code="rules" /></td>
    <td><code>array</code></td>
    <td>The list of firewall rules in this ruleset.</td>
</tr>
</tbody>
</table>
</TabItem>
<TabItem value="list">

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
    <td><code>string</code></td>
    <td>The unique identifier of the firewall ruleset. (example: c4d291f47f9d436fa39f58493ce3b50d)</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>The name of the firewall ruleset. (example: My Firewall Ruleset)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The workspace in which the firewall ruleset was created. (example: ddaedf1b7a0e41ac981711504493b242)</td>
</tr>
<tr>
    <td><CopyableCode code="created" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the firewall ruleset was created. Formatted as an ISO 8601 timestamp.</td>
</tr>
<tr>
    <td><CopyableCode code="instance_ids" /></td>
    <td><code>array</code></td>
    <td>The IDs of instances this firewall ruleset is associated with.</td>
</tr>
<tr>
    <td><CopyableCode code="region" /></td>
    <td><code>object</code></td>
    <td>The region in which the firewall ruleset is deployed. (title: Region)</td>
</tr>
<tr>
    <td><CopyableCode code="rules" /></td>
    <td><code>array</code></td>
    <td>The list of firewall rules in this ruleset.</td>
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
    <td><a href="#get"><CopyableCode code="get" /></a></td>
    <td><CopyableCode code="select" /></td>
    <td><a href="#parameter-id"><code>id</code></a></td>
    <td></td>
    <td>Retrieves the details of a specific firewall ruleset.</td>
</tr>
<tr>
    <td><a href="#list"><CopyableCode code="list" /></a></td>
    <td><CopyableCode code="select" /></td>
    <td></td>
    <td><a href="#parameter-workspace_id"><code>workspace_id</code></a></td>
    <td>Retrieves a list of your firewall rulesets.</td>
</tr>
<tr>
    <td><a href="#create"><CopyableCode code="create" /></a></td>
    <td><CopyableCode code="insert" /></td>
    <td><a href="#parameter-name"><code>name</code></a>, <a href="#parameter-region"><code>region</code></a>, <a href="#parameter-rules"><code>rules</code></a></td>
    <td></td>
    <td>Creates a new firewall ruleset with the specified name and rules.</td>
</tr>
<tr>
    <td><a href="#update"><CopyableCode code="update" /></a></td>
    <td><CopyableCode code="update" /></td>
    <td><a href="#parameter-id"><code>id</code></a></td>
    <td></td>
    <td>Updates a firewall ruleset. This is a partial update that allows updating either the name, rules, or both.</td>
</tr>
<tr>
    <td><a href="#delete"><CopyableCode code="delete" /></a></td>
    <td><CopyableCode code="delete" /></td>
    <td><a href="#parameter-id"><code>id</code></a></td>
    <td></td>
    <td>Deletes the firewall ruleset with the specified ID.</td>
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
<tr id="parameter-id">
    <td><CopyableCode code="id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) of the firewall ruleset</td>
</tr>
<tr id="parameter-workspace_id">
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) of the workspace to filter by</td>
</tr>
</tbody>
</table>

## `SELECT` examples

<Tabs
    defaultValue="get"
    values={[
        { label: 'get', value: 'get' },
        { label: 'list', value: 'list' }
    ]}
>
<TabItem value="get">

Retrieves the details of a specific firewall ruleset.

```sql
SELECT
id,
name,
workspace_id,
created,
instance_ids,
region,
rules
FROM lambda.firewall.firewall_rulesets
WHERE id = '{{ id }}' -- required
;
```
</TabItem>
<TabItem value="list">

Retrieves a list of your firewall rulesets.

```sql
SELECT
id,
name,
workspace_id,
created,
instance_ids,
region,
rules
FROM lambda.firewall.firewall_rulesets
WHERE workspace_id = '{{ workspace_id }}'
;
```
</TabItem>
</Tabs>


## `INSERT` examples

<Tabs
    defaultValue="create"
    values={[
        { label: 'create', value: 'create' },
        { label: 'Manifest', value: 'manifest' }
    ]}
>
<TabItem value="create">

Creates a new firewall ruleset with the specified name and rules.

```sql
INSERT INTO lambda.firewall.firewall_rulesets (
workspace_id,
name,
region,
rules
)
SELECT 
'{{ workspace_id }}',
'{{ name }}' /* required */,
'{{ region }}' /* required */,
'{{ rules }}' /* required */
RETURNING
id,
name,
workspace_id,
created,
instance_ids,
region,
rules
;
```
</TabItem>
<TabItem value="manifest">

<CodeBlock language="yaml">{`# Description fields are for documentation purposes
- name: firewall_rulesets
  props:
    - name: workspace_id
      value: "{{ workspace_id }}"
      description: |
        The workspace in which to create the firewall ruleset. If not specified, the ruleset
        will be created within the default workspace.
    - name: name
      value: "{{ name }}"
      description: |
        The name of the firewall ruleset.
    - name: region
      value: "{{ region }}"
      description: |
        The region in which the firewall ruleset is deployed.
    - name: rules
      description: |
        The firewall rules to include in the ruleset.
      value:
        - protocol: "{{ protocol }}"
          port_range: "{{ port_range }}"
          source_network: "{{ source_network }}"
          description: "{{ description }}"
`}</CodeBlock>

</TabItem>
</Tabs>


## `UPDATE` examples

<Tabs
    defaultValue="update"
    values={[
        { label: 'update', value: 'update' }
    ]}
>
<TabItem value="update">

Updates a firewall ruleset. This is a partial update that allows updating either the name, rules, or both.

```sql
UPDATE lambda.firewall.firewall_rulesets
SET 
name = '{{ name }}',
rules = '{{ rules }}'
WHERE 
id = '{{ id }}' --required
RETURNING
id,
name,
workspace_id,
created,
instance_ids,
region,
rules;
```
</TabItem>
</Tabs>


## `DELETE` examples

<Tabs
    defaultValue="delete"
    values={[
        { label: 'delete', value: 'delete' }
    ]}
>
<TabItem value="delete">

Deletes the firewall ruleset with the specified ID.

```sql
DELETE FROM lambda.firewall.firewall_rulesets
WHERE id = '{{ id }}' --required
;
```
</TabItem>
</Tabs>
