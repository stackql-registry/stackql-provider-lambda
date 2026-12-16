--- 
title: firewall_rules
hide_title: false
hide_table_of_contents: false
keywords:
  - firewall_rules
  - firewall
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the firewall_rules resource in the lambda firewall service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>firewall_rules</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="firewall_rules" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.firewall.firewall_rules" /></td></tr>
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
    <td><CopyableCode code="description" /></td>
    <td><code>string</code></td>
    <td>A human-readable description of the rule. (example: Allow SSH from anywhere)</td>
</tr>
<tr>
    <td><CopyableCode code="port_range" /></td>
    <td><code>array</code></td>
    <td>An inclusive range of network ports specified as `&#91;min, max&#93;`. Not allowed for the `icmp` protocol but required for the others.  To specify a single port, list it twice (for example, `&#91;22,22&#93;`).</td>
</tr>
<tr>
    <td><CopyableCode code="protocol" /></td>
    <td><code>string</code></td>
    <td>The protocol to which the rule applies. (tcp, udp, icmp, all) (example: tcp, title: NetworkProtocol)</td>
</tr>
<tr>
    <td><CopyableCode code="source_network" /></td>
    <td><code>string (ipv4network)</code></td>
    <td>The set of source IPv4 addresses from which you want to allow inbound traffic. These addresses must be specified in CIDR notation. You can specify individual public IPv4 CIDR blocks such as `1.2.3.4` or `1.2.3.4/32`, or you can specify `0.0.0.0/0` to allow access from any address.  This value is a string consisting of a public IPv4 address optionally followed by a slash (/) and an integer mask (the network prefix). If no mask is provided, the API assumes `/32` by default. (example: 0.0.0.0/0)</td>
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
    <td></td>
    <td>Retrieves a list of your firewall rules.<br /><br />**Note:** Firewall rules do not apply to the **us-south-1** region.</td>
</tr>
<tr>
    <td><a href="#replace"><CopyableCode code="replace" /></a></td>
    <td><CopyableCode code="replace" /></td>
    <td><a href="#parameter-data"><code>data</code></a></td>
    <td></td>
    <td>Overwrites the inbound firewall rules currently active for your account's instances with the desired rules.<br /><br />**Note:** Firewall rules do not apply to the **us-south-1** region.</td>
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

Retrieves a list of your firewall rules.<br /><br />**Note:** Firewall rules do not apply to the **us-south-1** region.

```sql
SELECT
description,
port_range,
protocol,
source_network
FROM lambda.firewall.firewall_rules
;
```
</TabItem>
</Tabs>


## `REPLACE` examples

<Tabs
    defaultValue="replace"
    values={[
        { label: 'replace', value: 'replace' }
    ]}
>
<TabItem value="replace">

Overwrites the inbound firewall rules currently active for your account's instances with the desired rules.<br /><br />**Note:** Firewall rules do not apply to the **us-south-1** region.

```sql
REPLACE lambda.firewall.firewall_rules
SET 
data = '[{"protocol": "{{ protocol }}", "port_range": [{{ from_port }}, {{ to_port }}], "source_network": "{{ source_network }}", "description": "{{ description }}"}]' --required, the complete rule list
RETURNING
description,
port_range,
protocol,
source_network;
```
</TabItem>
</Tabs>
