--- 
title: audit_events
hide_title: false
hide_table_of_contents: false
keywords:
  - audit_events
  - audit
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the audit_events resource in the lambda audit service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists an <code>audit_events</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="audit_events" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.audit.audit_events" /></td></tr>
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
    <td><CopyableCode code="event_id" /></td>
    <td><code>string</code></td>
    <td>The unique identifier (ID) for this audit event. (example: 0123456789abcdef0123456789abcdef)</td>
</tr>
<tr>
    <td><CopyableCode code="actor_display_name" /></td>
    <td><code>string</code></td>
    <td>A human-readable name for the actor, resolved at read time: the user's full name, or the display name of a service identity. `null` when unavailable or when the actor no longer resolves to an identity in this account. (example: Alice Example)</td>
</tr>
<tr>
    <td><CopyableCode code="resource_name" /></td>
    <td><code>string</code></td>
    <td>The type of resource that was affected. (example: api_key)</td>
</tr>
<tr>
    <td><CopyableCode code="service_name" /></td>
    <td><code>string</code></td>
    <td>The service in which the action was performed. (example: cloud)</td>
</tr>
<tr>
    <td><CopyableCode code="action" /></td>
    <td><code>string</code></td>
    <td>The action that was performed. (example: created)</td>
</tr>
<tr>
    <td><CopyableCode code="actor_email" /></td>
    <td><code>string</code></td>
    <td>The email address of the actor, resolved at read time from the actor's identity. Reflects the current email, not the email at the time of the event. `null` for service identities (which have no email), system-generated events, and actors that no longer resolve to an identity in this account. (example: alice@example.com)</td>
</tr>
<tr>
    <td><CopyableCode code="actor_lrn" /></td>
    <td><code>string</code></td>
    <td>The Lambda Resource Name (LRN) of the actor who performed the action. This is the stable identifier for the actor; emails and display names can change or be reassigned over time. (example: lrn:cloud:identity:00112233445566778899aabbccddeeff)</td>
</tr>
<tr>
    <td><CopyableCode code="additional_details" /></td>
    <td><code>object</code></td>
    <td>Additional event-specific details. The exact keys returned vary by event type.</td>
</tr>
<tr>
    <td><CopyableCode code="catalog_version" /></td>
    <td><code>string</code></td>
    <td>The version of the event catalog schema. (example: 2025-09-06)</td>
</tr>
<tr>
    <td><CopyableCode code="client_ip" /></td>
    <td><code>string</code></td>
    <td>The IP address the request originated from. Shows `lambda-internal` for actions performed by Lambda staff. `null` for system-generated events and events recorded before this field was introduced. (example: 203.0.113.42)</td>
</tr>
<tr>
    <td><CopyableCode code="client_user_agent" /></td>
    <td><code>string</code></td>
    <td>The User-Agent header supplied by the client that made the request. This value is client-controlled and informational only. `null` for system-generated events and events recorded before this field was introduced. (example: curl/8.5.0)</td>
</tr>
<tr>
    <td><CopyableCode code="event_time" /></td>
    <td><code>string</code></td>
    <td>The UTC timestamp for when the event occurred (ISO 8601 format). (example: 2025-09-15T10:30:45.123456Z)</td>
</tr>
<tr>
    <td><CopyableCode code="request_api_key_lrn" /></td>
    <td><code>string</code></td>
    <td>The Lambda Resource Name (LRN) of the API key used to authenticate the request, if applicable. (example: lrn:cloud:api_key:0f1e2d3c4b5a69788796a5b4c3d2e1f0)</td>
</tr>
<tr>
    <td><CopyableCode code="resource_lrns" /></td>
    <td><code>array</code></td>
    <td>The Lambda Resource Names (LRNs) of the resources affected by this action.</td>
</tr>
<tr>
    <td><CopyableCode code="resource_owner_lrn" /></td>
    <td><code>string</code></td>
    <td>The Lambda Resource Name (LRN) of the account that owns the affected resources. (example: lrn:cloud:account:fedcba9876543210fedcba9876543210)</td>
</tr>
<tr>
    <td><CopyableCode code="result" /></td>
    <td><code>object</code></td>
    <td>The result of the audited action, including its status and the HTTP status code when the action originated from an API request. `null` for events recorded before this field was introduced. (title: AuditResult)</td>
</tr>
<tr>
    <td><CopyableCode code="surface" /></td>
    <td><code>string</code></td>
    <td>The interface the request came through: `console` (the Lambda console), `api` (the Lambda Cloud API), `scim` (the SCIM API, called by your identity provider), or `system` (generated by Lambda systems without a request). `null` when the surface could not be determined (for example, unauthenticated requests) and for events recorded before this field was introduced. (example: console)</td>
</tr>
<tr>
    <td><CopyableCode code="workspace_lrn" /></td>
    <td><code>string</code></td>
    <td>The Lambda Resource Name (LRN) of the workspace the affected resources belong to, if applicable. (example: lrn:cloud:workspace:abcdef0123456789abcdef0123456789)</td>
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
    <td><a href="#parameter-start"><code>start</code></a>, <a href="#parameter-end"><code>end</code></a>, <a href="#parameter-page_token"><code>page_token</code></a>, <a href="#parameter-resource_type"><code>resource_type</code></a></td>
    <td>Retrieves a list of audit events that have occurred in your account. To view the full catalog of possible audit events, visit &#91;Access and security &gt; Audit logs&#93;(https:​//docs.lambda.com/public-cloud/access-security#audit-logs) in the Lambda Cloud documentation.</td>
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
<tr id="parameter-end">
    <td><CopyableCode code="end" /></td>
    <td><code>string (date-time)</code></td>
    <td>An ISO 8601 timestamp defining the end of the time range to query, inclusive. If omitted, the response ends at the most recent event.</td>
</tr>
<tr id="parameter-page_token">
    <td><CopyableCode code="page_token" /></td>
    <td><code>string</code></td>
    <td>The token returned by the previous API response to retrieve the next page of results.</td>
</tr>
<tr id="parameter-resource_type">
    <td><CopyableCode code="resource_type" /></td>
    <td><code>string</code></td>
    <td>The resource type to filter by. By default, all available resource types are retrieved.</td>
</tr>
<tr id="parameter-start">
    <td><CopyableCode code="start" /></td>
    <td><code>string (date-time)</code></td>
    <td>An ISO 8601 timestamp defining the start of the time range to query, inclusive. If omitted, the response starts at the earliest available event.</td>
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

Retrieves a list of audit events that have occurred in your account. To view the full catalog of possible audit events, visit [Access and security &gt; Audit logs](https://docs.lambda.com/public-cloud/access-security#audit-logs) in the Lambda Cloud documentation.

```sql
SELECT
event_id,
actor_display_name,
resource_name,
service_name,
action,
actor_email,
actor_lrn,
additional_details,
catalog_version,
client_ip,
client_user_agent,
event_time,
request_api_key_lrn,
resource_lrns,
resource_owner_lrn,
result,
surface,
workspace_lrn
FROM lambda.audit.audit_events
WHERE start = '{{ start }}'
AND end = '{{ end }}'
AND page_token = '{{ page_token }}'
AND resource_type = '{{ resource_type }}'
;
```
</TabItem>
</Tabs>
