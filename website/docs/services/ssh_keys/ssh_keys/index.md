--- 
title: ssh_keys
hide_title: false
hide_table_of_contents: false
keywords:
  - ssh_keys
  - ssh_keys
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the ssh_keys resource in the lambda ssh_keys service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>ssh_keys</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="ssh_keys" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.ssh_keys.ssh_keys" /></td></tr>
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
    <td>The unique identifier (ID) of the SSH key. (example: ddf9a910ceb744a0bb95242cbba6cb50)</td>
</tr>
<tr>
    <td><CopyableCode code="name" /></td>
    <td><code>string</code></td>
    <td>The name of the SSH key. (example: my-public-key)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) of the workspace that owns this SSH key. (example: ddaedf1b7a0e41ac981711504493b242)</td>
</tr>
<tr>
    <td><CopyableCode code="public_key" /></td>
    <td><code>string</code></td>
    <td>The public key for the SSH key. (example: ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICN+lJwsONkwrdsSnQsu1ydUkIuIg5oOC+Eslvmtt60T noname)</td>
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
    <td>Retrieves a list of your SSH keys.</td>
</tr>
<tr>
    <td><a href="#create"><CopyableCode code="create" /></a></td>
    <td><CopyableCode code="insert" /></td>
    <td><a href="#parameter-name"><code>name</code></a></td>
    <td></td>
    <td>Add an SSH key to your Lambda Cloud account. You can upload an existing public<br />key, or you can generate a new key pair.<br /><br />-  To use an existing key pair, set the `public_key` property in the request body<br />   to your public key.<br /><br />-  To generate a new key pair, omit the `public_key` property from the request<br />   body.<br /><br />**Important:** Lambda doesn't store your private key after it's been generated. If you generate a new key pair, make sure to save the resulting private key locally.<br /><br />For example, to generate a new key pair and associate it with a Lambda<br />On-Demand Cloud instance:<br /><br />1. Generate the key pair. The command provided below automatically extracts and<br />    saves the returned private key to a new file called `key.pem`. Replace<br />    <code>&lt;NEW-KEY-NAME&gt;</code> with the name you want to assign to the SSH key:<br /><br />    ```bash<br />    curl --request POST --url 'https:​//cloud.lambda.com/api/v1/ssh-keys' \<br />    --fail \<br />    --header "Authorization: Bearer $&#123;LAMBDA_API_KEY&#125;" \<br />    --data '&#123;"name": "&lt;NEW-KEY-NAME&gt;"&#125;' \<br />    | jq -r '.data.private_key' &gt; key.pem<br />    ```<br /><br />2. Next, set the private key's permissions to read-only:<br /><br />    ```bash<br />    chmod 400 key.pem<br />    ```<br /><br />3. Launch a new instance. Replace <code>&lt;NEW-KEY-NAME&gt;</code> with the name you assigned<br />   to your SSH key.<br /><br />    ```bash<br />    curl --request POST 'https:​//cloud.lambda.com/api/v1/instance-operations/launch' \<br />    --fail \<br />    --header "Authorization: Bearer $&#123;LAMBDA_API_KEY&#125;" \<br />    --data '&#123;"region_name":"us-west-1","instance_type_name":"gpu_1x_a10","ssh_key_names":&#91;"&lt;NEW-KEY-NAME&gt;"&#93;,"file_system_names":&#91;&#93;,"name":"My Instance"&#125;'<br />    ```<br /><br />4. From your local terminal, establish an SSH connection to the instance.<br />   Replace <code>&lt;INSTANCE-IP&gt;</code> with the public IP of the instance:<br /><br />    ```bash<br />    ssh -i key.pem &lt;INSTANCE-IP&gt;<br />    ```</td>
</tr>
<tr>
    <td><a href="#delete"><CopyableCode code="delete" /></a></td>
    <td><CopyableCode code="delete" /></td>
    <td><a href="#parameter-id"><code>id</code></a></td>
    <td></td>
    <td>Deletes the specified SSH key.</td>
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
    <td>The unique identifier (ID) of the SSH key to delete</td>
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

Retrieves a list of your SSH keys.

```sql
SELECT
id,
name,
workspace_id,
public_key
FROM lambda.ssh_keys.ssh_keys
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

Add an SSH key to your Lambda Cloud account. You can upload an existing public<br />key, or you can generate a new key pair.<br /><br />-  To use an existing key pair, set the `public_key` property in the request body<br />   to your public key.<br /><br />-  To generate a new key pair, omit the `public_key` property from the request<br />   body.<br /><br />**Important:** Lambda doesn't store your private key after it's been generated. If you generate a new key pair, make sure to save the resulting private key locally.<br /><br />For example, to generate a new key pair and associate it with a Lambda<br />On-Demand Cloud instance:<br /><br />1. Generate the key pair. The command provided below automatically extracts and<br />    saves the returned private key to a new file called `key.pem`. Replace<br />    <code>&lt;NEW-KEY-NAME&gt;</code> with the name you want to assign to the SSH key:<br /><br />    ```bash<br />    curl --request POST --url 'https:​//cloud.lambda.com/api/v1/ssh-keys' \<br />    --fail \<br />    --header "Authorization: Bearer $&#123;LAMBDA_API_KEY&#125;" \<br />    --data '&#123;"name": "&lt;NEW-KEY-NAME&gt;"&#125;' \<br />    | jq -r '.data.private_key' &gt; key.pem<br />    ```<br /><br />2. Next, set the private key's permissions to read-only:<br /><br />    ```bash<br />    chmod 400 key.pem<br />    ```<br /><br />3. Launch a new instance. Replace <code>&lt;NEW-KEY-NAME&gt;</code> with the name you assigned<br />   to your SSH key.<br /><br />    ```bash<br />    curl --request POST 'https:​//cloud.lambda.com/api/v1/instance-operations/launch' \<br />    --fail \<br />    --header "Authorization: Bearer $&#123;LAMBDA_API_KEY&#125;" \<br />    --data '&#123;"region_name":"us-west-1","instance_type_name":"gpu_1x_a10","ssh_key_names":&#91;"&lt;NEW-KEY-NAME&gt;"&#93;,"file_system_names":&#91;&#93;,"name":"My Instance"&#125;'<br />    ```<br /><br />4. From your local terminal, establish an SSH connection to the instance.<br />   Replace <code>&lt;INSTANCE-IP&gt;</code> with the public IP of the instance:<br /><br />    ```bash<br />    ssh -i key.pem &lt;INSTANCE-IP&gt;<br />    ```

```sql
INSERT INTO lambda.ssh_keys.ssh_keys (
name,
public_key,
workspace_id
)
SELECT 
'{{ name }}' /* required */,
'{{ public_key }}',
'{{ workspace_id }}'
RETURNING
id,
name,
workspace_id,
private_key,
public_key
;
```
</TabItem>
<TabItem value="manifest">

<CodeBlock language="yaml">{`# Description fields are for documentation purposes
- name: ssh_keys
  props:
    - name: name
      value: "{{ name }}"
      description: |
        The name of the SSH key.
    - name: public_key
      value: "{{ public_key }}"
      description: |
        The public key to store. Omit this to generate a new key pair.
    - name: workspace_id
      value: "{{ workspace_id }}"
      description: |
        The unique identifier (ID) of the workspace that will own this SSH key. Defaults to the account's default workspace.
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

Deletes the specified SSH key.

```sql
DELETE FROM lambda.ssh_keys.ssh_keys
WHERE id = '{{ id }}' --required
;
```
</TabItem>
</Tabs>
