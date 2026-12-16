--- 
title: instances
hide_title: false
hide_table_of_contents: false
keywords:
  - instances
  - instances
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the instances resource in the lambda instances service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists an <code>instances</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="instances" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.instances.instances" /></td></tr>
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
    <td>The unique identifier of the instance. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>If set, the user-provided name of the instance. (example: My Instance)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) of the workspace that owns the instance. (example: c8f3a2b17ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="actions" /></td>
    <td><code>object</code></td>
    <td>A set of status objects representing the current availability of common instance operations. (title: InstanceActionAvailability)</td>
</tr>
<tr>
    <td><CopyableCode code="file_system_mounts" /></td>
    <td><code>array</code></td>
    <td>The filesystems, along with the mount paths, mounted to the instances. If no filesystems are mounted, this parameter will be missing from the response.</td>
</tr>
<tr>
    <td><CopyableCode code="file_system_names" /></td>
    <td><code>array</code></td>
    <td>The names of the filesystems mounted to the instance. If no filesystems are mounted, this array is empty.</td>
</tr>
<tr>
    <td><CopyableCode code="firewall_rulesets" /></td>
    <td><code>array</code></td>
    <td>The firewall rulesets associated with this instance.</td>
</tr>
<tr>
    <td><CopyableCode code="first_healthy" /></td>
    <td><code>string (date-time)</code></td>
    <td>When the instance first became healthy, or null if it never has.</td>
</tr>
<tr>
    <td><CopyableCode code="hostname" /></td>
    <td><code>string</code></td>
    <td>The hostname assigned to this instance, which resolves to the instance's IP. (example: headnode1)</td>
</tr>
<tr>
    <td><CopyableCode code="image" /></td>
    <td><code>object</code></td>
    <td>The machine image the instance booted from. Absent when it can no longer be resolved, such as for a terminated instance. (title: InstanceImage)</td>
</tr>
<tr>
    <td><CopyableCode code="instance_type" /></td>
    <td><code>object</code></td>
    <td>Detailed information about the instance's instance type. (title: InstanceType)</td>
</tr>
<tr>
    <td><CopyableCode code="ip" /></td>
    <td><code>string</code></td>
    <td>The public IPv4 address of the instance. (example: 198.51.100.2)</td>
</tr>
<tr>
    <td><CopyableCode code="jupyter_token" /></td>
    <td><code>string</code></td>
    <td>The secret token used to log into the JupyterLab server hosted on the instance. (example: 03b7d30d9d3e4d8fa41657bc0d478c1b)</td>
</tr>
<tr>
    <td><CopyableCode code="jupyter_url" /></td>
    <td><code>string</code></td>
    <td>The URL that opens the JupyterLab environment on the instance. (example: https:​//jupyter-249e1ccff1894822af39ac822637f881.lambdaspaces.com/?token=03b7d30d9d3e4d8fa41657bc0d478c1b)</td>
</tr>
<tr>
    <td><CopyableCode code="private_ip" /></td>
    <td><code>string</code></td>
    <td>The private IPv4 address of the instance. (example: 10.0.2.100)</td>
</tr>
<tr>
    <td><CopyableCode code="region" /></td>
    <td><code>object</code></td>
    <td>The region in which the instance is deployed. (title: Region)</td>
</tr>
<tr>
    <td><CopyableCode code="ssh_key_names" /></td>
    <td><code>array</code></td>
    <td>The names of the SSH keys that are allowed to access the instance.</td>
</tr>
<tr>
    <td><CopyableCode code="status" /></td>
    <td><code>string</code></td>
    <td>The current status of the instance. (booting, active, unhealthy, terminated, terminating, preempted) (title: InstanceStatus)</td>
</tr>
<tr>
    <td><CopyableCode code="tags" /></td>
    <td><code>array</code></td>
    <td>Key/value pairs representing the instance's tags.</td>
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
    <td>The unique identifier of the instance. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>If set, the user-provided name of the instance. (example: My Instance)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) of the workspace that owns the instance. (example: c8f3a2b17ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="actions" /></td>
    <td><code>object</code></td>
    <td>A set of status objects representing the current availability of common instance operations. (title: InstanceActionAvailability)</td>
</tr>
<tr>
    <td><CopyableCode code="file_system_mounts" /></td>
    <td><code>array</code></td>
    <td>The filesystems, along with the mount paths, mounted to the instances. If no filesystems are mounted, this parameter will be missing from the response.</td>
</tr>
<tr>
    <td><CopyableCode code="file_system_names" /></td>
    <td><code>array</code></td>
    <td>The names of the filesystems mounted to the instance. If no filesystems are mounted, this array is empty.</td>
</tr>
<tr>
    <td><CopyableCode code="firewall_rulesets" /></td>
    <td><code>array</code></td>
    <td>The firewall rulesets associated with this instance.</td>
</tr>
<tr>
    <td><CopyableCode code="first_healthy" /></td>
    <td><code>string (date-time)</code></td>
    <td>When the instance first became healthy, or null if it never has.</td>
</tr>
<tr>
    <td><CopyableCode code="hostname" /></td>
    <td><code>string</code></td>
    <td>The hostname assigned to this instance, which resolves to the instance's IP. (example: headnode1)</td>
</tr>
<tr>
    <td><CopyableCode code="image" /></td>
    <td><code>object</code></td>
    <td>The machine image the instance booted from. Absent when it can no longer be resolved, such as for a terminated instance. (title: InstanceImage)</td>
</tr>
<tr>
    <td><CopyableCode code="instance_type" /></td>
    <td><code>object</code></td>
    <td>Detailed information about the instance's instance type. (title: InstanceType)</td>
</tr>
<tr>
    <td><CopyableCode code="ip" /></td>
    <td><code>string</code></td>
    <td>The public IPv4 address of the instance. (example: 198.51.100.2)</td>
</tr>
<tr>
    <td><CopyableCode code="jupyter_token" /></td>
    <td><code>string</code></td>
    <td>The secret token used to log into the JupyterLab server hosted on the instance. (example: 03b7d30d9d3e4d8fa41657bc0d478c1b)</td>
</tr>
<tr>
    <td><CopyableCode code="jupyter_url" /></td>
    <td><code>string</code></td>
    <td>The URL that opens the JupyterLab environment on the instance. (example: https:​//jupyter-249e1ccff1894822af39ac822637f881.lambdaspaces.com/?token=03b7d30d9d3e4d8fa41657bc0d478c1b)</td>
</tr>
<tr>
    <td><CopyableCode code="private_ip" /></td>
    <td><code>string</code></td>
    <td>The private IPv4 address of the instance. (example: 10.0.2.100)</td>
</tr>
<tr>
    <td><CopyableCode code="region" /></td>
    <td><code>object</code></td>
    <td>The region in which the instance is deployed. (title: Region)</td>
</tr>
<tr>
    <td><CopyableCode code="ssh_key_names" /></td>
    <td><code>array</code></td>
    <td>The names of the SSH keys that are allowed to access the instance.</td>
</tr>
<tr>
    <td><CopyableCode code="status" /></td>
    <td><code>string</code></td>
    <td>The current status of the instance. (booting, active, unhealthy, terminated, terminating, preempted) (title: InstanceStatus)</td>
</tr>
<tr>
    <td><CopyableCode code="tags" /></td>
    <td><code>array</code></td>
    <td>Key/value pairs representing the instance's tags.</td>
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
    <td>Retrieves the details of a specific instance, including whether or not the instance is running.</td>
</tr>
<tr>
    <td><a href="#list"><CopyableCode code="list" /></a></td>
    <td><CopyableCode code="select" /></td>
    <td></td>
    <td><a href="#parameter-page_size"><code>page_size</code></a>, <a href="#parameter-page_token"><code>page_token</code></a>, <a href="#parameter-cluster_id"><code>cluster_id</code></a>, <a href="#parameter-workspace_id"><code>workspace_id</code></a></td>
    <td>Retrieves a list of your running instances.<br /><br />Pagination is opt-in. If you send neither `page_size` nor `page_token`, the response contains every instance, oldest first, and `page_token` is null. If you send either, results are paged newest first, `page_size` (default 50) per page; pass the returned `page_token` to get the next page.</td>
</tr>
<tr>
    <td><a href="#launch"><CopyableCode code="launch" /></a></td>
    <td><CopyableCode code="insert" /></td>
    <td><a href="#parameter-region_name"><code>region_name</code></a>, <a href="#parameter-instance_type_name"><code>instance_type_name</code></a>, <a href="#parameter-ssh_key_names"><code>ssh_key_names</code></a></td>
    <td></td>
    <td>Launches a Lambda On-Demand Cloud instance.<br /><br />Returns an `instance_ids` array. The API launches one instance per request; launch requests are limited to one per 12 seconds.</td>
</tr>
<tr>
    <td><a href="#update"><CopyableCode code="update" /></a></td>
    <td><CopyableCode code="update" /></td>
    <td><a href="#parameter-id"><code>id</code></a></td>
    <td></td>
    <td>Updates the details of the specified instance.</td>
</tr>
<tr>
    <td><a href="#restart"><CopyableCode code="restart" /></a></td>
    <td><CopyableCode code="exec" /></td>
    <td><a href="#parameter-instance_ids"><code>instance_ids</code></a></td>
    <td></td>
    <td>Restarts one or more instances.<br /><br />Bulk operation: takes an `instance_ids` array (one or more instance IDs) and returns the restarted instances, one row per instance.</td>
</tr>
<tr>
    <td><a href="#terminate"><CopyableCode code="terminate" /></a></td>
    <td><CopyableCode code="exec" /></td>
    <td><a href="#parameter-instance_ids"><code>instance_ids</code></a></td>
    <td></td>
    <td>Terminates one or more instances.<br /><br />Bulk operation: takes an `instance_ids` array (one or more instance IDs) and returns the terminated instances, one row per instance.</td>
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
    <td>The unique identifier (ID) of the instance</td>
</tr>
<tr id="parameter-cluster_id">
    <td><CopyableCode code="cluster_id" /></td>
    <td><code>string</code></td>
    <td>If provided, the resulting list will only include instances that are part of a cluster with this unique identifier (ID).</td>
</tr>
<tr id="parameter-page_size">
    <td><CopyableCode code="page_size" /></td>
    <td><code>integer</code></td>
    <td>Maximum number of results per page. Can be between 1 and 100. The default is 50.</td>
</tr>
<tr id="parameter-page_token">
    <td><CopyableCode code="page_token" /></td>
    <td><code>string</code></td>
    <td>A page token for cursor-based pagination.</td>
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

Retrieves the details of a specific instance, including whether or not the instance is running.

```sql
SELECT
id,
name,
workspace_id,
actions,
file_system_mounts,
file_system_names,
firewall_rulesets,
first_healthy,
hostname,
image,
instance_type,
ip,
jupyter_token,
jupyter_url,
private_ip,
region,
ssh_key_names,
status,
tags
FROM lambda.instances.instances
WHERE id = '{{ id }}' -- required
;
```
</TabItem>
<TabItem value="list">

Retrieves a list of your running instances.<br /><br />Pagination is opt-in. If you send neither `page_size` nor `page_token`, the response contains every instance, oldest first, and `page_token` is null. If you send either, results are paged newest first, `page_size` (default 50) per page; pass the returned `page_token` to get the next page.

```sql
SELECT
id,
name,
workspace_id,
actions,
file_system_mounts,
file_system_names,
firewall_rulesets,
first_healthy,
hostname,
image,
instance_type,
ip,
jupyter_token,
jupyter_url,
private_ip,
region,
ssh_key_names,
status,
tags
FROM lambda.instances.instances
WHERE page_size = '{{ page_size }}'
AND page_token = '{{ page_token }}'
AND cluster_id = '{{ cluster_id }}'
AND workspace_id = '{{ workspace_id }}'
;
```
</TabItem>
</Tabs>


## `INSERT` examples

<Tabs
    defaultValue="launch"
    values={[
        { label: 'launch', value: 'launch' },
        { label: 'Manifest', value: 'manifest' }
    ]}
>
<TabItem value="launch">

Launches a Lambda On-Demand Cloud instance.<br /><br />Returns an `instance_ids` array. The API launches one instance per request; launch requests are limited to one per 12 seconds.

```sql
INSERT INTO lambda.instances.instances (
region_name,
instance_type_name,
ssh_key_names,
file_system_names,
file_system_mounts,
hostname,
name,
image,
user_data,
tags,
firewall_rulesets,
workspace_id
)
SELECT 
'{{ region_name }}' /* required */,
'{{ instance_type_name }}' /* required */,
'{{ ssh_key_names }}' /* required */,
'{{ file_system_names }}',
'{{ file_system_mounts }}',
'{{ hostname }}',
'{{ name }}',
'{{ image }}',
'{{ user_data }}',
'{{ tags }}',
'{{ firewall_rulesets }}',
'{{ workspace_id }}'
RETURNING
instance_ids
;
```
</TabItem>
<TabItem value="manifest">

<CodeBlock language="yaml">{`# Description fields are for documentation purposes
- name: instances
  props:
    - name: region_name
      value: "{{ region_name }}"
      description: |
        The region into which you want to launch the instance.
    - name: instance_type_name
      value: "{{ instance_type_name }}"
      description: |
        The type of instance you want to launch. To retrieve a list of available instance types, see
        [List available instance types](#listInstanceTypes).
    - name: ssh_key_names
      value:
        - "{{ ssh_key_names }}"
      description: |
        The names of the SSH keys you want to use to provide access to the instance.
        Currently, exactly one SSH key must be specified.
    - name: file_system_names
      value:
        - "{{ file_system_names }}"
      description: |
        The names of the filesystems you want to mount to the instance. When specified
        alongside \`file_system_mounts\`, any filesystems referred to in both lists will use the
        mount path specified in \`file_system_mounts\`, rather than the default.
    - name: file_system_mounts
      description: |
        The filesystem mounts to mount to the instance. When specified alongside
        \`file_system_names\`, any filesystems referred to in both lists will use the
        mount path specified in \`file_system_mounts\`, rather than the default.
      value:
        - mount_point: "{{ mount_point }}"
          file_system_id: "{{ file_system_id }}"
    - name: hostname
      value: "{{ hostname }}"
      description: |
        The hostname to assign to the instance. If not specified, a default, IP-address-based
        hostname is assigned. This hostname is driven into /etc/hostname on the instance.
    - name: name
      value: "{{ name }}"
      description: |
        The name you want to assign to your instance. Must be 64 characters or fewer.
    - name: image
      description: |
        The machine image you want to use. Defaults to the latest Lambda Stack image.
      value:
        id: "{{ id }}"
        family: "{{ family }}"
    - name: user_data
      value: "{{ user_data }}"
      description: |
        An instance configuration string specified in a valid
        [cloud-init user-data](https://cloudinit.readthedocs.io/en/latest/explanation/format.html)
        format. You can use this field to configure your instance on launch. The
        user data string must be plain text and cannot exceed 1MB in size.
    - name: tags
      description: |
        Key/value pairs representing the instance's tags.
      value:
        - key: "{{ key }}"
          value: "{{ value }}"
    - name: firewall_rulesets
      description: |
        The firewall rulesets to associate with the instance.
        The firewall rulesets must exist in the same region as the instance.
      value:
        - id: "{{ id }}"
    - name: workspace_id
      value: "{{ workspace_id }}"
      description: |
        The workspace ID to associate with the instance. When specified, the instance
        will be created within the specified workspace.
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

Updates the details of the specified instance.

```sql
UPDATE lambda.instances.instances
SET 
name = '{{ name }}',
tags = '{{ tags }}'
WHERE 
id = '{{ id }}' --required
RETURNING
id,
name,
workspace_id,
actions,
file_system_mounts,
file_system_names,
firewall_rulesets,
first_healthy,
hostname,
image,
instance_type,
ip,
jupyter_token,
jupyter_url,
private_ip,
region,
ssh_key_names,
status,
tags;
```
</TabItem>
</Tabs>


## Lifecycle Methods

EXEC variables use wire (API) names.

<Tabs
    defaultValue="restart"
    values={[
        { label: 'restart', value: 'restart' },
        { label: 'terminate', value: 'terminate' }
    ]}
>
<TabItem value="restart">

Restarts one or more instances.<br /><br />Bulk operation: takes an `instance_ids` array (one or more instance IDs) and returns the restarted instances, one row per instance.

```sql
EXEC /*+ SHOWRESULTS */ lambda.instances.instances.restart
@instance_ids='["{{ instance_id }}", "{{ another_instance_id }}"]' --required, a JSON array of one or more instance IDs
;
```
</TabItem>
<TabItem value="terminate">

Terminates one or more instances.<br /><br />Bulk operation: takes an `instance_ids` array (one or more instance IDs) and returns the terminated instances, one row per instance.

```sql
EXEC /*+ SHOWRESULTS */ lambda.instances.instances.terminate
@instance_ids='["{{ instance_id }}", "{{ another_instance_id }}"]' --required, a JSON array of one or more instance IDs
;
```
</TabItem>
</Tabs>
