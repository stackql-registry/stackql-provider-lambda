--- 
title: tickets
hide_title: false
hide_table_of_contents: false
keywords:
  - tickets
  - support
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the tickets resource in the lambda support service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>tickets</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="tickets" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.support.tickets" /></td></tr>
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
    <td>The unique identifier for the ticket. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="external_ticket_id" /></td>
    <td><code>string</code></td>
    <td>The external provider ticket ID (e.g., Zendesk ticket ID). (example: 12345)</td>
</tr>
<tr>
    <td><CopyableCode code="affected_devices" /></td>
    <td><code>array</code></td>
    <td>The list of devices affected by the issue.</td>
</tr>
<tr>
    <td><CopyableCode code="comments" /></td>
    <td><code>array</code></td>
    <td>The ticket's full comment history.</td>
</tr>
<tr>
    <td><CopyableCode code="created_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the ticket was created. Formatted as an ISO 8601 timestamp. (example: 2024-10-20T10:15:00Z)</td>
</tr>
<tr>
    <td><CopyableCode code="description" /></td>
    <td><code>string</code></td>
    <td>The initial text provided when creating the issue or request. (example: Performance drops by 30-40% during peak hours..)</td>
</tr>
<tr>
    <td><CopyableCode code="device_serial" /></td>
    <td><code>string</code></td>
    <td>The serial number of the affected device. (example: SN123456789)</td>
</tr>
<tr>
    <td><CopyableCode code="external_ticket_provider" /></td>
    <td><code>string</code></td>
    <td>The external ticketing provider name (e.g., "zendesk"). (example: zendesk)</td>
</tr>
<tr>
    <td><CopyableCode code="hostname" /></td>
    <td><code>string</code></td>
    <td>The hostname of the affected device. (example: abc-gpu-001)</td>
</tr>
<tr>
    <td><CopyableCode code="priority" /></td>
    <td><code>string</code></td>
    <td>The priority level of the ticket. (low, normal, high, urgent) (example: high, title: TicketPriority)</td>
</tr>
<tr>
    <td><CopyableCode code="resolved_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the ticket was resolved. Formatted as an ISO 8601 timestamp. (example: 2024-10-25T09:00:00Z)</td>
</tr>
<tr>
    <td><CopyableCode code="severity" /></td>
    <td><code>string</code></td>
    <td>The severity level of the issue represented by the ticket. Omitted if the ticket isn't an `incident`. (sev_1, sev_2, sev_3) (example: sev_1, title: TicketSeverity)</td>
</tr>
<tr>
    <td><CopyableCode code="status" /></td>
    <td><code>string</code></td>
    <td>The current status of the ticket. (open, on_hold, pending, solved, confirm_solved) (example: open, title: TicketStatus)</td>
</tr>
<tr>
    <td><CopyableCode code="subject" /></td>
    <td><code>string</code></td>
    <td>A short summary of the issue. (example: Node 12345 is experiencing an issue)</td>
</tr>
<tr>
    <td><CopyableCode code="type" /></td>
    <td><code>string</code></td>
    <td>The type of support ticket. (service_request, incident, automated_event) (example: incident, title: TicketType)</td>
</tr>
<tr>
    <td><CopyableCode code="updated_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the ticket was last updated. Formatted as an ISO 8601 timestamp. (example: 2024-10-23T14:30:00Z)</td>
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
    <td>The unique identifier for the ticket. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="external_ticket_id" /></td>
    <td><code>string</code></td>
    <td>The external provider ticket ID (e.g., Zendesk ticket ID). (example: 12345)</td>
</tr>
<tr>
    <td><CopyableCode code="affected_devices" /></td>
    <td><code>array</code></td>
    <td>The list of devices affected by the issue.</td>
</tr>
<tr>
    <td><CopyableCode code="comments" /></td>
    <td><code>array</code></td>
    <td>The ticket's full comment history.</td>
</tr>
<tr>
    <td><CopyableCode code="created_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the ticket was created. Formatted as an ISO 8601 timestamp. (example: 2024-10-20T10:15:00Z)</td>
</tr>
<tr>
    <td><CopyableCode code="description" /></td>
    <td><code>string</code></td>
    <td>The initial text provided when creating the issue or request. (example: Performance drops by 30-40% during peak hours..)</td>
</tr>
<tr>
    <td><CopyableCode code="device_serial" /></td>
    <td><code>string</code></td>
    <td>The serial number of the affected device. (example: SN123456789)</td>
</tr>
<tr>
    <td><CopyableCode code="external_ticket_provider" /></td>
    <td><code>string</code></td>
    <td>The external ticketing provider name (e.g., "zendesk"). (example: zendesk)</td>
</tr>
<tr>
    <td><CopyableCode code="hostname" /></td>
    <td><code>string</code></td>
    <td>The hostname of the affected device. (example: abc-gpu-001)</td>
</tr>
<tr>
    <td><CopyableCode code="priority" /></td>
    <td><code>string</code></td>
    <td>The priority level of the ticket. (low, normal, high, urgent) (example: high, title: TicketPriority)</td>
</tr>
<tr>
    <td><CopyableCode code="resolved_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the ticket was resolved. Formatted as an ISO 8601 timestamp. (example: 2024-10-25T09:00:00Z)</td>
</tr>
<tr>
    <td><CopyableCode code="severity" /></td>
    <td><code>string</code></td>
    <td>The severity level of the issue represented by the ticket. Omitted if the ticket isn't an `incident`. (sev_1, sev_2, sev_3) (example: sev_1, title: TicketSeverity)</td>
</tr>
<tr>
    <td><CopyableCode code="status" /></td>
    <td><code>string</code></td>
    <td>The current status of the ticket. (open, on_hold, pending, solved, confirm_solved) (example: open, title: TicketStatus)</td>
</tr>
<tr>
    <td><CopyableCode code="subject" /></td>
    <td><code>string</code></td>
    <td>A short summary of the issue. (example: Node 12345 is experiencing an issue)</td>
</tr>
<tr>
    <td><CopyableCode code="type" /></td>
    <td><code>string</code></td>
    <td>The type of support ticket. (service_request, incident, automated_event) (example: incident, title: TicketType)</td>
</tr>
<tr>
    <td><CopyableCode code="updated_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the ticket was last updated. Formatted as an ISO 8601 timestamp. (example: 2024-10-23T14:30:00Z)</td>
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
    <td><a href="#parameter-ticket_id"><code>ticket_id</code></a></td>
    <td></td>
    <td>Retrieves a specific support ticket by ID.</td>
</tr>
<tr>
    <td><a href="#list"><CopyableCode code="list" /></a></td>
    <td><CopyableCode code="select" /></td>
    <td></td>
    <td><a href="#parameter-status"><code>status</code></a>, <a href="#parameter-type"><code>type</code></a>, <a href="#parameter-severity"><code>severity</code></a>, <a href="#parameter-priority"><code>priority</code></a>, <a href="#parameter-device_serial"><code>device_serial</code></a>, <a href="#parameter-order_by"><code>order_by</code></a>, <a href="#parameter-direction"><code>direction</code></a>, <a href="#parameter-page_token"><code>page_token</code></a></td>
    <td>Retrieves a list of support tickets for your account.</td>
</tr>
<tr>
    <td><a href="#create"><CopyableCode code="create" /></a></td>
    <td><CopyableCode code="insert" /></td>
    <td><a href="#parameter-subject"><code>subject</code></a>, <a href="#parameter-description"><code>description</code></a>, <a href="#parameter-type"><code>type</code></a></td>
    <td></td>
    <td>Creates a new support ticket.</td>
</tr>
<tr>
    <td><a href="#update"><CopyableCode code="update" /></a></td>
    <td><CopyableCode code="update" /></td>
    <td><a href="#parameter-ticket_id"><code>ticket_id</code></a></td>
    <td></td>
    <td>Updates a support ticket status, severity, or priority, or adds a comment to the ticket. Returns a 202. Ticket updates happen asynchronously so to see the result of an update, re-query the tickets API.</td>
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
<tr id="parameter-ticket_id">
    <td><CopyableCode code="ticket_id" /></td>
    <td><code>string</code></td>
    <td>The ticket ID. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr id="parameter-device_serial">
    <td><CopyableCode code="device_serial" /></td>
    <td><code>array</code></td>
    <td>The serial number of the affected device. Matching is case-insensitive.</td>
</tr>
<tr id="parameter-direction">
    <td><CopyableCode code="direction" /></td>
    <td><code>string</code></td>
    <td>Specifies the order in which to sort the list of tickets.</td>
</tr>
<tr id="parameter-order_by">
    <td><CopyableCode code="order_by" /></td>
    <td><code>string</code></td>
    <td>Specifies the field used to sort the list of tickets.</td>
</tr>
<tr id="parameter-page_token">
    <td><CopyableCode code="page_token" /></td>
    <td><code>string</code></td>
    <td>A page token. Provide this token in your next request to retrieve the next page of results. If there are no additional pages, this field has a null value.</td>
</tr>
<tr id="parameter-priority">
    <td><CopyableCode code="priority" /></td>
    <td><code>array</code></td>
    <td>The priority level of a support ticket.</td>
</tr>
<tr id="parameter-severity">
    <td><CopyableCode code="severity" /></td>
    <td><code>array</code></td>
    <td>The severity level for incident tickets.</td>
</tr>
<tr id="parameter-status">
    <td><CopyableCode code="status" /></td>
    <td><code>array</code></td>
    <td>The current status of a support ticket.</td>
</tr>
<tr id="parameter-type">
    <td><CopyableCode code="type" /></td>
    <td><code>array</code></td>
    <td>The type of support ticket.</td>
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

Retrieves a specific support ticket by ID.

```sql
SELECT
id,
external_ticket_id,
affected_devices,
comments,
created_at,
description,
device_serial,
external_ticket_provider,
hostname,
priority,
resolved_at,
severity,
status,
subject,
type,
updated_at
FROM lambda.support.tickets
WHERE ticket_id = '{{ ticket_id }}' -- required
;
```
</TabItem>
<TabItem value="list">

Retrieves a list of support tickets for your account.

```sql
SELECT
id,
external_ticket_id,
affected_devices,
comments,
created_at,
description,
device_serial,
external_ticket_provider,
hostname,
priority,
resolved_at,
severity,
status,
subject,
type,
updated_at
FROM lambda.support.tickets
WHERE status = '{{ status }}'
AND type = '{{ type }}'
AND severity = '{{ severity }}'
AND priority = '{{ priority }}'
AND device_serial = '{{ device_serial }}'
AND order_by = '{{ order_by }}'
AND direction = '{{ direction }}'
AND page_token = '{{ page_token }}'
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

Creates a new support ticket.

```sql
INSERT INTO lambda.support.tickets (
subject,
description,
type,
severity,
priority,
ip,
instance_id,
cluster_id,
hostname,
device_serial,
requester_email,
affected_devices
)
SELECT 
'{{ subject }}' /* required */,
'{{ description }}' /* required */,
'{{ type }}' /* required */,
'{{ severity }}',
'{{ priority }}',
'{{ ip }}',
'{{ instance_id }}',
'{{ cluster_id }}',
'{{ hostname }}',
'{{ device_serial }}',
'{{ requester_email }}',
'{{ affected_devices }}'
RETURNING
id,
external_ticket_id,
affected_devices,
created_at,
device_serial,
external_ticket_provider,
hostname,
priority,
severity,
status,
type
;
```
</TabItem>
<TabItem value="manifest">

<CodeBlock language="yaml">{`# Description fields are for documentation purposes
- name: tickets
  props:
    - name: subject
      value: "{{ subject }}"
      description: |
        A short summary of the issue.
    - name: description
      value: "{{ description }}"
      description: |
        An initial description of the issue or request. When you make an API request to list the comments on this ticket, this will appear as the first public comment in the list.
    - name: type
      value: "{{ type }}"
      description: |
        The type of support ticket.
      valid_values: ['incident', 'service_request']
    - name: severity
      value: "{{ severity }}"
      description: |
        The severity level for incident tickets.
      valid_values: ['sev_1', 'sev_2', 'sev_3']
    - name: priority
      value: "{{ priority }}"
      description: |
        The priority level of a support ticket.
      valid_values: ['low', 'normal', 'high', 'urgent']
    - name: ip
      value: "{{ ip }}"
      description: |
        The IP address of the affected node.
    - name: instance_id
      value: "{{ instance_id }}"
      description: |
        The ID of the affected on-demand instance.
    - name: cluster_id
      value: "{{ cluster_id }}"
      description: |
        The ID of the affected 1CC or Supercluster.
    - name: hostname
      value: "{{ hostname }}"
      description: |
        The hostname of the affected device.
    - name: device_serial
      value: "{{ device_serial }}"
      description: |
        The serial number of the affected device.
    - name: requester_email
      value: "{{ requester_email }}"
      description: |
        The email address to associate with the ticket's requester.
    - name: affected_devices
      value:
        - "{{ affected_devices }}"
      description: |
        The list of devices affected by the issue.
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

Updates a support ticket status, severity, or priority, or adds a comment to the ticket. Returns a 202. Ticket updates happen asynchronously so to see the result of an update, re-query the tickets API.

```sql
UPDATE lambda.support.tickets
SET 
status = '{{ status }}',
severity = '{{ severity }}',
priority = '{{ priority }}',
comment = '{{ comment }}',
affected_devices = '{{ affected_devices }}'
WHERE 
ticket_id = '{{ ticket_id }}' --required
RETURNING
data;
```
</TabItem>
</Tabs>
