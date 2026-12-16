--- 
title: ticket_attachments
hide_title: false
hide_table_of_contents: false
keywords:
  - ticket_attachments
  - support
  - lambda
  - infrastructure-as-code
  - configuration-as-data
  - cloud inventory
description: "Query, deploy and manage the ticket_attachments resource in the lambda support service using SQL"
custom_edit_url: null
image: /img/stackql-lambda-provider-featured-image.png
---

import CopyableCode from '@site/src/components/CopyableCode/CopyableCode';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Creates, updates, deletes, gets or lists a <code>ticket_attachments</code> resource.

## Overview
<table><tbody>
<tr><td><b>Name</b></td><td><CopyableCode code="ticket_attachments" /></td></tr>
<tr><td><b>Type</b></td><td>Resource</td></tr>
<tr><td><b>Id</b></td><td><CopyableCode code="lambda.support.ticket_attachments" /></td></tr>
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
    <td>The unique identifier for the attachment. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr>
    <td><CopyableCode code="content_type" /></td>
    <td><code>string</code></td>
    <td>The MIME type of the attached file. (example: application/gzip)</td>
</tr>
<tr>
    <td><CopyableCode code="created_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the attachment was created. Formatted as an ISO 8601 timestamp. (example: 2024-10-20T10:10:00Z)</td>
</tr>
<tr>
    <td><CopyableCode code="filename" /></td>
    <td><code>string</code></td>
    <td>The original filename. (example: debug-logs.tar.gz)</td>
</tr>
<tr>
    <td><CopyableCode code="size_bytes" /></td>
    <td><code>integer</code></td>
    <td>The attached file's size in bytes.</td>
</tr>
<tr>
    <td><CopyableCode code="upload_status" /></td>
    <td><code>string</code></td>
    <td>The current upload status of the attachment. (pending, uploaded, failed, deleted) (example: uploaded, title: AttachmentUploadStatus)</td>
</tr>
<tr>
    <td><CopyableCode code="uploaded_at" /></td>
    <td><code>string (date-time)</code></td>
    <td>The date and time at which the attachment finished uploading. Formatted as an ISO 8601 timestamp. Omitted if the attachment hasn't been uploaded yet. (example: 2024-10-20T10:15:00Z)</td>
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
    <td><a href="#parameter-ticket_id"><code>ticket_id</code></a></td>
    <td><a href="#parameter-status"><code>status</code></a></td>
    <td>Retrieves all attachments for a ticket.</td>
</tr>
<tr>
    <td><a href="#create"><CopyableCode code="create" /></a></td>
    <td><CopyableCode code="insert" /></td>
    <td><a href="#parameter-ticket_id"><code>ticket_id</code></a>, <a href="#parameter-filename"><code>filename</code></a>, <a href="#parameter-content_type"><code>content_type</code></a>, <a href="#parameter-size_bytes"><code>size_bytes</code></a></td>
    <td></td>
    <td>Start the upload process for a ticket attachment. Returns a presigned URL for direct upload to storage.</td>
</tr>
<tr>
    <td><a href="#delete"><CopyableCode code="delete" /></a></td>
    <td><CopyableCode code="delete" /></td>
    <td><a href="#parameter-ticket_id"><code>ticket_id</code></a>, <a href="#parameter-attachment_id"><code>attachment_id</code></a></td>
    <td></td>
    <td>Delete an attachment.</td>
</tr>
<tr>
    <td><a href="#complete"><CopyableCode code="complete" /></a></td>
    <td><CopyableCode code="exec" /></td>
    <td><a href="#parameter-ticket_id"><code>ticket_id</code></a>, <a href="#parameter-attachment_id"><code>attachment_id</code></a></td>
    <td></td>
    <td>Mark attachment upload as complete after client finishes uploading to storage.</td>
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
<tr id="parameter-attachment_id">
    <td><CopyableCode code="attachment_id" /></td>
    <td><code>string</code></td>
    <td>The attachment ID. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr id="parameter-ticket_id">
    <td><CopyableCode code="ticket_id" /></td>
    <td><code>string</code></td>
    <td>The ticket ID. (example: 0920582c7ff041399e34823a0be62549)</td>
</tr>
<tr id="parameter-status">
    <td><CopyableCode code="status" /></td>
    <td><code>string</code></td>
    <td>The current status of an attachment upload.</td>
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

Retrieves all attachments for a ticket.

```sql
SELECT
id,
content_type,
created_at,
filename,
size_bytes,
upload_status,
uploaded_at
FROM lambda.support.ticket_attachments
WHERE ticket_id = '{{ ticket_id }}' -- required
AND status = '{{ status }}'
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

Start the upload process for a ticket attachment. Returns a presigned URL for direct upload to storage.

```sql
INSERT INTO lambda.support.ticket_attachments (
filename,
content_type,
size_bytes,
ticket_id
)
SELECT 
'{{ filename }}' /* required */,
'{{ content_type }}' /* required */,
{{ size_bytes }} /* required */,
'{{ ticket_id }}'
RETURNING
attachment_id,
expires_in,
upload_method,
upload_status,
upload_url
;
```
</TabItem>
<TabItem value="manifest">

<CodeBlock language="yaml">{`# Description fields are for documentation purposes
- name: ticket_attachments
  props:
    - name: ticket_id
      value: "{{ ticket_id }}"
      description: Required parameter for the ticket_attachments resource.
    - name: filename
      value: "{{ filename }}"
      description: |
        The original filename.
    - name: content_type
      value: "{{ content_type }}"
      description: |
        The MIME type of the attachment, such as \`application/gzip\` for a .gz file or text/plain for a plaintext file.
    - name: size_bytes
      value: {{ size_bytes }}
      description: |
        The file size in bytes. The file size must be one or more bytes.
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

Delete an attachment.

```sql
DELETE FROM lambda.support.ticket_attachments
WHERE ticket_id = '{{ ticket_id }}' --required
AND attachment_id = '{{ attachment_id }}' --required
;
```
</TabItem>
</Tabs>


## Lifecycle Methods

EXEC variables use wire (API) names.

<Tabs
    defaultValue="complete"
    values={[
        { label: 'complete', value: 'complete' }
    ]}
>
<TabItem value="complete">

Mark attachment upload as complete after client finishes uploading to storage.

```sql
EXEC lambda.support.ticket_attachments.complete 
@ticket_id='{{ ticket_id }}' --required, 
@attachment_id='{{ attachment_id }}' --required
;
```
</TabItem>
</Tabs>
