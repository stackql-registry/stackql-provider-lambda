--- 
title: filesystems
hide_title: false
hide_table_of_contents: false
keywords:
  - filesystems
  - filesystems
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the filesystems resource in the lambda filesystems service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>filesystems</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="filesystems" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.filesystems.filesystems" /></td></tr>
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
    <td>The unique identifier (ID) of the filesystem. (example: 398578a2336b49079e74043f0bd2cfe8)</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>The name of the filesystem. (example: my-filesystem)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The workspace in which the filesystem was created.</td>
</tr>
<tr>
    <td><CopyableCode code="bytes_used" /></td>
    <td><code>integer</code></td>
    <td>The approximate amount of storage used by the filesystem in bytes. This estimate is updated every few hours.</td>
</tr>
<tr>
    <td><CopyableCode code="created" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the filesystem was created. Formatted as an ISO 8601 timestamp.</td>
</tr>
<tr>
    <td><CopyableCode code="created_by" /></td>
    <td><code>object</code></td>
    <td>The user in your Team that created the filesystem. (title: User)</td>
</tr>
<tr>
    <td><CopyableCode code="is_in_use" /></td>
    <td><code>boolean</code></td>
    <td>Whether the filesystem is currently mounted to an instance. Filesystems that are mounted cannot be deleted.</td>
</tr>
<tr>
    <td><CopyableCode code="mount_point" /></td>
    <td><code>string</code></td>
    <td>The DEFAULT absolute path indicating where on instances the filesystem will be mounted. If `file_system_mounts` were used at launch time, the actual mount point is in the instance response. (example: /lambda/nfs/my-filesystem)</td>
</tr>
<tr>
    <td><CopyableCode code="region" /></td>
    <td><code>object</code></td>
    <td>The region in which the filesystem is deployed. (title: Region)</td>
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
    <td>Retrieves a list of your filesystems.</td>
</tr>
<tr>
    <td><a href="#create"><CopyableCode code="create" /></a></td>
    <td><CopyableCode code="insert" /></td>
    <td><a href="#parameter-name"><code>name</code></a>, <a href="#parameter-region"><code>region</code></a></td>
    <td></td>
    <td>Creates a new filesystem.</td>
</tr>
<tr>
    <td><a href="#delete"><CopyableCode code="delete" /></a></td>
    <td><CopyableCode code="delete" /></td>
    <td><a href="#parameter-id"><code>id</code></a></td>
    <td></td>
    <td>Deletes the filesystem with the specified ID. The filesystem must not be mounted to any running instances at the time of deletion.</td>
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
    <td>The unique identifier (ID) of the filesystem to delete</td>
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
    defaultValue="list"
    values={[
        { label: 'list', value: 'list' }
    ]}
>
<TabItem value="list">

Retrieves a list of your filesystems.

```sql
SELECT
id,
name,
workspace_id,
bytes_used,
created,
created_by,
is_in_use,
mount_point,
region
FROM lambda.filesystems.filesystems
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

Creates a new filesystem.

```sql
INSERT INTO lambda.filesystems.filesystems (
name,
region,
workspace_id
)
SELECT 
'{{ name }}' /* required */,
'{{ region }}' /* required */,
'{{ workspace_id }}'
RETURNING
id,
name,
workspace_id,
bytes_used,
created,
created_by,
is_in_use,
mount_point,
region
;
```
</TabItem>
<TabItem value="manifest">

<CodeBlock language="yaml">{`# Description fields are for documentation purposes
- name: filesystems
  props:
    - name: name
      value: "{{ name }}"
      description: |
        The name of the filesystem.
    - name: region
      value: "{{ region }}"
      description: |
        The region in which you want to create the filesystem.
    - name: workspace_id
      value: "{{ workspace_id }}"
      description: |
        The workspace in which to create the filesystem. If not specified, the filesystem
        will be created within the default workspace.
`}</CodeBlock>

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

Deletes the filesystem with the specified ID. The filesystem must not be mounted to any running instances at the time of deletion.

```sql
DELETE FROM lambda.filesystems.filesystems
WHERE id = '{{ id }}' --required
;
```
</TabItem>
</Tabs>
