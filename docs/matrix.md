# Integration verification

28 independently packaged apps · 232 inspected tools · 69 reviewed writes · 232 distinct handlers returning successfully through the direct fixture helper.

The daemon inspected every published build. Direct fixture counts come from successful calls through the catalog test helper with synthetic API responses. A dash means no such receipt. It may have a separate journey or negative test. Inspected tools without handler evidence remain unverified at the provider boundary.

The [workflow tests](../journeys/README.md) cover browser approvals, real MCP clients, signed-in accounts and scheduling against fixture services. [Broker checks](../journeys/provider-broker.test.mjs) cover Discord, GitHub, Telegram and PostgREST. The [live handoff](../journeys/repository-handoff.mjs) reads a public GitHub repository and saves it to Ledger. No other SaaS operation is marked live. PostgreSQL was also checked against a disposable PostgreSQL and PostgREST stack.

| Integration | Tools | Approval | Direct fixture | Accounts |
| --- | ---: | ---: | ---: | --- |
| [Airtable](#airtable) | 7 | 3 | 7 | airtable · personal · OAuth, publishing · personal · OAuth |
| [Cloudflare](#cloudflare) | 7 | 4 | 7 | cloudflare · personal · Bearer |
| [Confluence](#confluence) | 7 | 2 | 7 | atlassian · personal · OAuth, publishing · personal · OAuth |
| [Discord](#discord) | 7 | 2 | 7 | discord · app · Bot |
| [Figma](#figma) | 8 | 1 | 8 | figma · personal · OAuth |
| [GitHub](#github) | 20 | 5 | 20 | github · personal · Bearer |
| [GitLab](#gitlab) | 12 | 2 | 12 | gitlab · personal · Bearer |
| [Gmail](#gmail) | 11 | 3 | 11 | google · personal · OAuth, google_compose · personal · OAuth, google_organize · personal · OAuth |
| [Google Calendar](#google-calendar) | 8 | 3 | 8 | google · personal · OAuth, google_write · personal · OAuth |
| [Google Docs](#google-docs) | 5 | 4 | 5 | google · personal · OAuth, google_write · personal · OAuth |
| [Google Drive](#google-drive) | 9 | 3 | 9 | google · personal · OAuth, google_write · personal · OAuth |
| [Google Sheets](#google-sheets) | 9 | 5 | 9 | google · personal · OAuth, google_write · personal · OAuth |
| [Hetzner Cloud](#hetzner) | 8 | 2 | 8 | hetzner · personal · Bearer |
| [HubSpot](#hubspot) | 6 | 2 | 6 | hubspot · personal · OAuth, publishing · personal · OAuth |
| [Jira](#jira) | 9 | 3 | 9 | atlassian · personal · OAuth, publishing · personal · OAuth |
| [Linear](#linear) | 9 | 3 | 9 | linear · personal · OAuth, publishing · personal · OAuth |
| [Microsoft 365](#microsoft-365) | 11 | 3 | 11 | microsoft · personal · OAuth, microsoft_calendar_write · personal · OAuth, microsoft_draft · personal · OAuth, microsoft_send · personal · OAuth |
| [Notion](#notion) | 9 | 3 | 9 | notion · personal · OAuth |
| [PostgreSQL](#postgresql) | 4 | 1 | 4 | postgresql · personal · Bearer |
| [PostHog](#posthog) | 7 | 1 | 7 | posthog · personal · Bearer |
| [Salesforce](#salesforce) | 8 | 3 | 8 | salesforce · personal · OAuth |
| [Sentry](#sentry) | 8 | 1 | 8 | sentry · personal · Bearer |
| [Slack](#slack) | 9 | 3 | 9 | publishing · app · OAuth, reactions · app · OAuth, slack · app · OAuth |
| [Stripe](#stripe) | 11 | 1 | 11 | billing · personal · Bearer |
| [Supabase](#supabase) | 8 | 1 | 8 | supabase · personal · Bearer |
| [Telegram](#telegram) | 6 | 2 | 6 | bot · app · path:bot |
| [Vercel](#vercel) | 6 | 2 | 6 | vercel · personal · Bearer |
| [Zoom](#zoom) | 7 | 2 | 7 | zoom · personal · OAuth |

## airtable

Find a base, inspect its tables and fields, then read or update records.

Sign in to Airtable and choose the bases you need. Choose “Create and edit records” for changes. Administrators can use one Airtable integration with schema.bases:read and data.records:read. Add data.records:write for edits.

[API 1](https://airtable.com/developers/web/api/introduction) · [API 2](https://airtable.com/developers/web/api/oauth-reference) · [API 3](https://support.airtable.com/articles/9897799762-using-the-airtable-mcp-server) · [API 4](https://github.com/Airtable/oauth-example/blob/main/index.js)

**skills** manage_records

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_bases` | Read | Passed | List Airtable bases available to the linked account. |
| `list_tables` | Read | Passed | Inspect table field definitions, data types, and views within a base. |
| `list_records` | Read | Passed | List records from a table with optional view and Airtable formula filtering. |
| `get_record` | Read | Passed | Read a record and its populated field values by record ID. |
| `create_record` | Approval | Passed | Create a single Airtable record using named fields. Requires approval. |
| `update_record` | Approval | Passed | Change selected Airtable fields without replacing other values. Requires approval. |
| `create_records` | Approval | Passed | Create up to ten records in one table. Requires approval. |

## cloudflare

Check Pages deployments, update DNS records and purge cached URLs.

Connect a Cloudflare API token limited to the intended accounts and zones. Grant Zone Read, DNS Read or Write, Cache Purge, and Pages Read only as needed.

[API 1](https://developers.cloudflare.com/api/) · [API 2](https://developers.cloudflare.com/api/dns/records/methods/edit/) · [API 3](https://developers.cloudflare.com/cache/how-to/purge-cache/)

**skills** delivery

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_zones` | Read | Passed | List Cloudflare zones, optionally by exact domain or account ID. Use result_info to advance pages. |
| `list_dns_records` | Read | Passed | List DNS records in a zone, with filters for an exact name and common record types. Use result_info to advance pages. |
| `create_dns_record` | Approval | Passed | Create an A, AAAA, CNAME or TXT record in the selected zone. TXT records must omit proxied. |
| `update_dns_record` | Approval | Passed | Patch a DNS record by ID. Supply the record's current type and only the fields to change. |
| `delete_dns_record` | Approval | Passed | Delete the identified DNS record. Verify its current name, value and ID before approval. |
| `purge_cache_urls` | Approval | Passed | Purge specific cached URLs in a zone so future requests fetch fresh content from the origin. |
| `list_pages_deployments` | Read | Passed | List build and deployment history for a Cloudflare Pages project. Read result_info for page details. |

## confluence

Search Confluence Cloud spaces, read pages and publish updates.

Sign in to Atlassian and list your sites. Choose “Create and edit pages” to publish changes. Administrators can reuse an Atlassian app with Confluence and User Identity API permissions.

[API 1](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/) · [API 2](https://developer.atlassian.com/cloud/confluence/rest/v2/) · [API 3](https://developer.atlassian.com/cloud/confluence/advanced-searching-using-cql/)

**skills** documentation

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_sites` | Read | Passed | List Atlassian sites accessible through the linked account and their IDs. |
| `list_spaces` | Read | Passed | List Confluence spaces with their IDs and keys. |
| `list_pages` | Read | Passed | List current pages in a space, returning IDs, titles and versions. |
| `search_content` | Read | Passed | Search Confluence using CQL and return results with a continuation cursor. |
| `get_page` | Read | Passed | Read the current page body, title, version, and links. |
| `create_page` | Approval | Passed | Publish a page in a Confluence space using storage-format XHTML or serialized Atlassian Document Format. Requires approval. |
| `update_page` | Approval | Passed | Replace a page's title and body using the current version from get_page. Requires approval. |

## discord

Read channel history and post or edit messages as a Discord bot.

Create a Discord app and add its bot to a server. Grant View Channel, Read Message History and Send Messages where needed, and enable the Message Content privileged intent if your bot is eligible. Paste the raw bot token into the app account.

[API 1](https://docs.discord.com/developers/reference) · [API 2](https://docs.discord.com/developers/resources/message) · [API 3](https://github.com/discord/discord-api-spec)

**skills** discussion

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_servers` | Read | Passed | List servers that the installed Discord bot belongs to. |
| `list_channels` | Read | Passed | List channels and categories in a Discord server. |
| `get_channel` | Read | Passed | Read a channel or thread's name, parent, and type. |
| `list_messages` | Read | Passed | Read a recent page of Discord messages. Pass nextBefore to browse older history. |
| `get_message` | Read | Passed | Read a Discord message by channel and message ID. |
| `post_message` | Approval | Passed | Send a message or reply as the Discord bot. No mention notifications are sent. Requires approval. |
| `edit_message` | Approval | Passed | Replace a message previously posted by the Discord bot. Requires approval. |

## figma

Browse design files and versions, render layer previews and leave comments.

Sign in with a Figma account that can open the files and folders you need. Administrators must use a private Figma app because public apps cannot request folders:read.

[API 1](https://developers.figma.com/docs/rest-api/oauth-apps/) · [API 2](https://developers.figma.com/docs/rest-api/scopes/) · [API 3](https://github.com/figma/rest-api-spec) · [API 4](https://developers.figma.com/docs/figma-mcp-server/)

**skills** design_review

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `get_file` | Read | Passed | Read a Figma file's page and layer tree at a bounded nesting depth. |
| `get_nodes` | Read | Passed | Inspect selected Figma layers without reading the full document. |
| `render_nodes` | Read | Passed | Render selected design layers and return the temporary preview URL for each node. |
| `list_comments` | Read | Passed | Read comments on a Figma file with author and thread references. |
| `post_comment` | Approval | Passed | Post a comment or reply to a Figma file. Requires approval. |
| `list_versions` | Read | Passed | Read Figma version history and follow the cursor when more entries exist. |
| `list_team_folders` | Read | Passed | List top-level folders visible to the signed-in user for a Figma team ID. |
| `list_folder_files` | Read | Passed | List files in a Figma folder, including each file key. |

## github

Read code, open, review and merge pull requests, track issues and check GitHub Actions runs.

Public repository metrics need no account. For other tools, connect a fine-grained GitHub personal access token. Select the repositories you will work in and grant read access to Contents, Issues, Pull requests and Actions. Grant Issues write only when you need to open issues or post comments, Pull requests write to open pull requests or post reviews, and Contents write to merge one. Configure a signed webhook under Runs for repository events.

[API 1](https://docs.github.com/en/rest) · [API 2](https://github.com/github/rest-api-description) · [API 3](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) · [API 4](https://github.com/github/github-mcp-server) · [API 5](https://docs.github.com/en/rest/actions/workflow-jobs)

**skills** ci_triage, issue_triage

**events** repository_event

**webhooks** repository

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_repositories` | Read | Passed | List repositories accessible to the signed-in user and return the next page number. |
| `get_public_repository` | Read | Passed | Get public repository stars, defaultBranch and openIssues (includes pull requests) without an account. Set includeIssueCount to return openIssueCount excluding pull requests. |
| `get_repository` | Read | Passed | Get a repository's default branch, visibility, description and URLs. |
| `search_issues` | Read | Passed | Search issues and pull requests using GitHub qualifiers such as repo:OWNER/REPO, is:issue, is:pr and is:open. |
| `get_issue` | Read | Passed | Retrieve an issue by its repository-local number, including its body, labels and assignees. |
| `list_issue_comments` | Read | Passed | Read a page of comments on an issue or the conversation of a pull request. |
| `create_issue` | Approval | Passed | Open an issue with a title and optional Markdown body. Requires approval. |
| `comment_on_issue` | Approval | Passed | Post a Markdown comment to an issue or pull request conversation. Requires approval. |
| `list_pull_requests` | Read | Passed | List pull requests in a repository with an optional state filter. |
| `get_pull_request` | Read | Passed | Read a pull request's description, branches, review metadata and merge state. |
| `list_pull_request_files` | Read | Passed | Inspect changed files in a pull request with per-file status and available patch text. |
| `read_file` | Read | Passed | Read UTF-8 source lines at a full commit SHA. Pass nextLine as start to continue. |
| `compare_commits` | Read | Passed | Compare full base and head SHAs. Return divergence, merge base and a page of commit IDs on head since the merge base. Keep limit fixed across pages. |
| `list_review_comments` | Read | Passed | Read a page of review comments on a pull request's code, with their files and lines. |
| `review_pull_request` | Approval | Passed | Post one review on a pull request, with optional comments on lines of its diff. Pass the head commit you read. Requires approval. |
| `open_pull_request` | Approval | Passed | Open a pull request from one branch into another in the same repository. Requires approval. |
| `merge_pull_request` | Approval | Passed | Merge a pull request. Pass the head commit you read: the merge is refused if the branch has moved since. Requires approval. |
| `list_workflow_runs` | Read | Passed | List recent GitHub Actions runs by repository, with optional branch or commit SHA filters. |
| `list_workflow_jobs` | Read | Passed | Read GitHub Actions jobs and individual step conclusions for a workflow run. Defaults to its latest attempt. |
| `list_releases` | Read | Passed | List repository releases and their published notes and artifacts. |

## gitlab

Review merge requests, track CI pipelines and manage issues on GitLab.com.

Connect a GitLab.com personal access token. Use read_api for read-only access or api when you need to create issues or post comments. For repo-scoped automation, use a project access token when your GitLab plan supports it.

[API 1](https://docs.gitlab.com/api/rest/) · [API 2](https://docs.gitlab.com/api/rest/authentication/) · [API 3](https://docs.gitlab.com/api/openapi/) · [API 4](https://docs.gitlab.com/user/model_context_protocol/mcp_server/)

**skills** review

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_projects` | Read | Passed | Find projects the signed-in user belongs to by optional name or path search. |
| `get_project` | Read | Passed | Read a project's visibility, default branch, description, and URLs. |
| `list_issues` | Read | Passed | List project issues with an optional state filter and title or description search. |
| `get_issue` | Read | Passed | Read a project issue's description, labels, and assignees by its project-local IID. |
| `create_issue` | Approval | Passed | Open an issue with title and optional Markdown description. Requires approval. |
| `comment_on_issue` | Approval | Passed | Add a Markdown note to a GitLab issue. Requires approval. |
| `list_merge_requests` | Read | Passed | List merge requests in a project with an optional state filter. |
| `get_merge_request` | Read | Passed | Inspect a merge request's description, branches, review, and merge state. |
| `list_merge_request_diffs` | Read | Passed | Read a page of file diffs for a merge request. |
| `list_pipelines` | Read | Passed | List project CI pipelines with an optional branch or tag filter. |
| `list_pipeline_jobs` | Read | Passed | List jobs and their statuses for a particular project pipeline. |
| `list_releases` | Read | Passed | List project releases with notes, tag references, and associated links. |

## gmail

Search email threads, organize messages with labels and send reviewed drafts.

Choose “Read mail” to search your inbox. To save and send drafts or change message labels, select that purpose and authorize the same Google account. Google grants broader mail access for label changes. Administrators can reuse a Google web app with the Gmail API enabled.

[API 1](https://developers.google.com/workspace/gmail/api/reference/rest) · [API 2](https://developers.google.com/workspace/gmail/api/guides/drafts) · [API 3](https://developers.google.com/workspace/gmail/api/guides/sync) · [API 4](https://developers.google.com/identity/protocols/oauth2/web-server)

**skills** correspondence

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `search_messages` | Read | Passed | Search Gmail using inbox syntax such as from:, subject:, after: or label:. Returns message and thread IDs; use get_message to read a result. |
| `get_message` | Read | Passed | Read a Gmail message and its headers. Full format includes decoded inline plain-text parts when present and MIME attachment references. |
| `get_thread` | Read | Passed | Get the conversation and its collected messages by Gmail thread ID. Choose metadata to reduce response size. |
| `list_labels` | Read | Passed | List system and user labels with IDs for organizing mail. |
| `modify_labels` | Approval | Passed | Add or remove labels on a message. Remove INBOX to archive or UNREAD to mark as read. |
| `list_drafts` | Read | Passed | List existing drafts and their IDs. Continue with nextPageToken. |
| `get_draft` | Read | Passed | Review the saved draft and its message before sending. |
| `create_draft` | Approval | Passed | Save a plain-text email draft for review. Returns a draft ID and sends no email. |
| `send_draft` | Approval | Passed | Replace a draft with the exact approved To, Cc, Bcc, subject and plain-text body and send it in one Gmail request. Existing draft content and attachments are replaced. |
| `list_history` | Read | Passed | Read mailbox changes after a stored Gmail history ID. Use get_profile for a new baseline if the starting ID has expired (404). |
| `get_profile` | Read | Passed | Read the mailbox address and current history ID. |

## google-calendar

Find open times, schedule meetings and update invitations.

Sign in to read calendars, events, and availability. To change events or send invitations, add that purpose to the same Google account. Administrators can reuse a Google web app with the Calendar API enabled.

[API 1](https://developers.google.com/workspace/calendar/api/v3/reference) · [API 2](https://developers.google.com/workspace/calendar/api/guides/sync) · [API 3](https://developers.google.com/identity/protocols/oauth2/web-server)

**skills** planning

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_calendars` | Read | Passed | List calendars the connected user has added, with IDs, time zones, access roles and nextPageToken. |
| `list_events` | Read | Passed | List events or recurring instances in chronological order. Bounds use RFC3339 timestamps; continue with nextPageToken. |
| `sync_events` | Read | Passed | Read a calendar change feed. Omit syncToken for a baseline, follow nextPageToken, and save nextSyncToken from the final page. If Google returns 410, rebuild the baseline. |
| `get_event` | Read | Passed | Read a specific event by its Google event ID, including attendees and conference details. |
| `free_busy` | Read | Passed | Check busy intervals across selected calendars without reading their event details. |
| `create_event` | Approval | Passed | Create a timed or all-day event. Use matching start and end forms. All-day end dates are exclusive; invitations default to all attendees. |
| `update_event` | Approval | Passed | Patch event details. Omitted fields are left as-is; providing attendees replaces the attendee list. |
| `delete_event` | Approval | Passed | Cancel an event and notify its attendees by default. |

## google-docs

Read document tabs, create documents and edit text with revision checks.

Sign in to read documents. Choose “Create and edit documents” to add that permission to the same Google account. Administrators can reuse a Google web app with the Docs API enabled.

[API 1](https://developers.google.com/workspace/docs/api/reference/rest) · [API 2](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate) · [API 3](https://developers.google.com/identity/protocols/oauth2/web-server)

**skills** writing

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `get_document` | Read | Passed | Read document contents, title, structure and current revision. Set includeTabs to retrieve all tab content; otherwise Google returns the first tab. |
| `create_document` | Approval | Passed | Create a blank Google document and return its documentId. |
| `append_text` | Approval | Passed | Append text to a selected document tab, or the first tab by default. Insert a leading newline if the text should start a new paragraph. |
| `insert_text` | Approval | Passed | Insert text at a UTF-16 document index from get_document. Use the same tab, index and revision from the read. |
| `replace_text` | Approval | Passed | Replace all occurrences of exact text in the chosen tab. Without tabId, replacement applies across all tabs. Returns occurrencesChanged. |

## google-drive

Search personal and shared drives, export files and track changes.

Sign in to search personal and shared drives. To create folders, move files, or send them to the trash, add that purpose to the same Google account. Administrators can reuse a Google web app with the Drive API enabled.

[API 1](https://developers.google.com/workspace/drive/api/reference/rest/v3) · [API 2](https://developers.google.com/workspace/drive/api/guides/manage-changes) · [API 3](https://developers.google.com/workspace/drive/api/guides/ref-export-formats) · [API 4](https://developers.google.com/identity/protocols/oauth2/web-server)

**skills** files

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `search_files` | Read | Passed | Search non-trashed files by name, content, parent or MIME type. Supply a shared drive ID to search that drive. Continue with nextPageToken. |
| `list_shared_drives` | Read | Passed | List shared drives visible to the connected Google Workspace account. |
| `get_file` | Read | Passed | Read a file's name, MIME type, parent folder, web URL and other metadata. Supports shared drives. |
| `export_text` | Read | Passed | Export a Google Doc as plain text, or the first tab of a Google Sheet as CSV. Use the matching format for the file type. |
| `create_folder` | Approval | Passed | Create a folder under the given parent ID or at the user's Drive root. |
| `move_file` | Approval | Passed | Move a file from its current parent to a destination folder. Read current metadata first to obtain the existing parent ID. |
| `trash_file` | Approval | Passed | Move a Drive file into trash. This preserves the ability to restore it. |
| `get_changes_start_token` | Read | Passed | Get the current cursor for future Drive changes. Save startPageToken and pass it to list_changes. |
| `list_changes` | Read | Passed | Read changes to Drive files, including removals. Continue with nextPageToken, or save newStartPageToken when caught up. |

## google-sheets

Read spreadsheet reports, append rows and update cells across tabs.

Sign in to read spreadsheets and reports. Choose “Create and edit spreadsheets” to add that permission to the same Google account. Administrators can reuse a Google web app with the Sheets API enabled.

[API 1](https://developers.google.com/workspace/sheets/api/reference/rest) · [API 2](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append) · [API 3](https://developers.google.com/identity/protocols/oauth2/web-server)

**skills** reporting

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `get_spreadsheet` | Read | Passed | Read workbook metadata including tab names and IDs, locale and grid sizes. |
| `read_values` | Read | Passed | Read cells in one bounded A1 range as rows. Choose UNFORMATTED_VALUE for numeric processing or FORMULA to inspect formulas. |
| `read_report` | Read | Passed | Summarize a small A1 range as a plain-text report for workflow handoffs. Uses the first row as headers when present. Returns text, rowCount and the resolved range. |
| `batch_read_values` | Read | Passed | Read multiple bounded ranges in one call. The valueRanges array follows the input range order. |
| `append_rows` | Approval | Passed | Append rows below the logical table identified by an A1 range. Defaults to literal RAW values; returns updates.updatedRange. Check the sheet before retrying an uncertain result. |
| `update_values` | Approval | Passed | Overwrite supplied cells in an explicit A1 range. Use empty strings to clear selected cells; null means skip the cell. |
| `clear_values` | Approval | Passed | Clear cell values in an A1 range while retaining formatting. |
| `create_spreadsheet` | Approval | Passed | Create a workbook and return its ID and URL. |
| `add_sheet` | Approval | Passed | Add a new tab to an existing workbook. Returns the new tab's properties and ID. |

## hetzner

Check servers, volumes and load balancers, create snapshots and manage power.

Connect a project-specific Hetzner Cloud API token. Use a read-only token for inventory or grant read-write access for snapshots and power actions.

[API 1](https://docs.hetzner.cloud/reference/cloud)

**skills** infrastructure

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_servers` | Read | Passed | Find servers in the connected Hetzner project, by name or label selector. Continue with meta.pagination.next_page. |
| `get_server` | Read | Passed | Read a server's current status, network addresses, location and protection flags. |
| `list_volumes` | Read | Passed | List block storage volumes, attached servers and availability status. Continue with meta.pagination.next_page. |
| `list_load_balancers` | Read | Passed | List load balancers, listener services and target health. Continue with meta.pagination.next_page. |
| `list_snapshots` | Read | Passed | List saved server snapshots with descriptions and creation times. Continue with meta.pagination.next_page. |
| `create_snapshot` | Approval | Passed | Create a billable image snapshot of the server disk. Track completion via its returned action ID. |
| `change_server_power` | Approval | Passed | Request power-on, graceful shutdown, or reboot. Shutdown and reboot can interrupt service; track the returned action ID. |
| `get_server_action` | Read | Passed | Check progress, status and errors for a previously returned server action ID. |

## hubspot

Find and update CRM contacts, companies and deals. Check deal pipeline stages.

Sign in to read contacts, companies, and deals. Choose “Create and edit CRM records” to make approved changes. Administrators can use one HubSpot app with the permissions for each purpose.

[API 1](https://developers.hubspot.com/docs/api-reference/latest/overview) · [API 2](https://developers.hubspot.com/blog/date-based-api-versioning-migration-playbook) · [API 3](https://developers.hubspot.com/docs/api-reference/auth-oauth-v1/guide)

**skills** crm

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_records` | Read | Passed | Page through accessible contacts, companies or deals. Pass paging.next.after to continue. |
| `search_records` | Read | Passed | Search one CRM record type by HubSpot full-text query or exact property match. Use paging.next.after to continue. |
| `get_record` | Read | Passed | Read a contact, company or deal by HubSpot record ID with selected properties and optional associated record IDs. |
| `create_record` | Approval | Passed | Create a contact, company or deal. Provide internal property names and their encoded string values. |
| `update_record` | Approval | Passed | Update specified properties on a contact, company or deal. Empty string clears a supported property. |
| `list_deal_pipelines` | Read | Passed | Discover available deal pipeline and stage IDs for create_record and update_record. |

## jira

Search Jira Cloud issues, post comments and move work through a workflow.

Sign in to Atlassian and list your sites. Choose “File issues, comment, set status” to make changes. Administrators can reuse an Atlassian app with Jira and User Identity API permissions.

[API 1](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/) · [API 2](https://developer.atlassian.com/cloud/jira/platform/rest/v3/)

**skills** issue_triage

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_sites` | Read | Passed | List Atlassian sites accessible through this account, with the site ID to use in Jira requests. |
| `list_projects` | Read | Passed | Find Jira projects by optional name or key search. |
| `search_issues` | Read | Passed | Search Jira using JQL and return matching issues and a next-page token. |
| `get_issue` | Read | Passed | Read a Jira issue including description, assignee, status, and due date. |
| `list_issue_types` | Read | Passed | List issue types available in a project before creating a work item. |
| `create_issue` | Approval | Passed | Open a Jira issue with a summary and optional plain text description. Requires approval. |
| `list_transitions` | Read | Passed | List workflow transitions available for a particular issue and their IDs. |
| `transition_issue` | Approval | Passed | Move an issue using an available Jira transition ID. Requires approval. |
| `comment_on_issue` | Approval | Passed | Post a plain text comment on a Jira issue. Requires approval. |

## linear

Triage issues across teams and projects, post comments and update status.

Sign in to your Linear workspace to read issues. Choose “Open, edit, or comment on issues” to make changes. Administrators can use one Linear app for both purposes.

[API 1](https://linear.app/developers/graphql) · [API 2](https://linear.app/developers/oauth-2-0-authentication) · [API 3](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql) · [API 4](https://linear.app/docs/mcp)

**skills** triage

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_teams` | Read | Passed | List accessible teams and their UUIDs and keys. |
| `list_projects` | Read | Passed | List accessible projects with their URLs and lifecycle summaries. |
| `list_workflow_states` | Read | Passed | Find the status UUIDs for a team before moving issues. |
| `search_issues` | Read | Passed | Search accessible issues by text, optionally restricting search to one Linear team. |
| `get_issue` | Read | Passed | Read a specific issue's description, status and assignment. Accepts an issue identifier or UUID. |
| `list_issue_comments` | Read | Passed | Read a page of comments on a specific issue. |
| `create_issue` | Approval | Passed | Create an issue in a team and return its identifier and URL. Requires approval. |
| `update_issue` | Approval | Passed | Change an issue's title, priority, workflow state or assignee. Requires approval. |
| `comment_on_issue` | Approval | Passed | Post a Markdown comment. Use the issue UUID from get_issue. Requires approval. |

## microsoft-365

Read and send Outlook email, schedule events and browse OneDrive files.

Sign in to read mail, calendars, and file details. Add permissions to the same account to save drafts, send mail, or create events. Administrators can use one web app in Microsoft Entra. Your organization may require admin consent.

[API 1](https://learn.microsoft.com/en-us/graph/overview) · [API 2](https://learn.microsoft.com/en-us/graph/paging) · [API 3](https://learn.microsoft.com/en-us/graph/permissions-reference) · [API 4](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)

**skills** outlook

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `get_profile` | Read | Passed | Read the connected account's ID, name and email address. |
| `list_messages` | Read | Passed | Read recent email previews from a selected mail folder, defaulting to Inbox. Continue with @odata.nextLink. |
| `get_message` | Read | Passed | Read an email with its body and content type, recipients and Outlook link. |
| `list_attachments` | Read | Passed | List attachment metadata for one Outlook message. Attachment bytes are excluded. |
| `create_draft` | Approval | Passed | Save a plain-text Outlook draft. Returns a message ID for locating the working copy. |
| `send_message` | Approval | Passed | Send a new plain-text Outlook message with the exact approved To, Cc, Bcc, subject and body. A successful response means Outlook accepted the request. |
| `list_calendars` | Read | Passed | List Outlook calendars available to the connected account. Continue with @odata.nextLink. |
| `list_events` | Read | Passed | Read event instances, including recurring occurrences, in a time window. Supply start and end on the first request and continue with @odata.nextLink. |
| `create_event` | Approval | Passed | Create an Outlook event and invite any supplied attendees. Use a unique transactionId and reuse it when retrying the same creation. |
| `list_drive_items` | Read | Passed | List files and folders in OneDrive root or a folder item. Returns file IDs and web links, with @odata.nextLink for pagination. |
| `get_drive_item` | Read | Passed | Read a OneDrive item's file or folder metadata and web link. |

## notion

Search pages, query databases and add notes to shared workspaces.

Sign in to Notion and select the pages to share. Administrators can use a public Notion integration with Read, Insert, and Update content permissions as needed.

[API 1](https://developers.notion.com/reference/intro) · [API 2](https://developers.notion.com/docs/upgrade-guide-2025-09-03) · [API 3](https://developers.notion.com/docs/authorization)

**skills** notes

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `search` | Read | Passed | Search shared pages and data sources by title. Returns next_cursor when another page is available. For rows in one data source use query_data_source. |
| `get_page` | Read | Passed | Read a shared page's properties, URL and parent. Use list_blocks for the page body. |
| `list_blocks` | Read | Passed | Read one level of page or block content. Call again for child blocks marked has_children, or continue with next_cursor. |
| `get_database` | Read | Passed | Read database metadata and discover the data source IDs it contains. |
| `get_data_source` | Read | Passed | Read a data source schema, including the names and types of its properties. |
| `query_data_source` | Read | Passed | List rows from a shared data source. Optionally filter by a title property and sort by last edit; pass next_cursor to continue. |
| `create_page` | Approval | Passed | Create a page below another page or as a row in a data source. For a data source, specify the name or ID of its title property. Returns the new page ID and URL. |
| `append_paragraphs` | Approval | Passed | Append plain-text paragraphs to a page or container block without replacing existing content. |
| `archive_page` | Approval | Passed | Move a shared page to trash. The workspace owner can restore it later. |

## postgresql

Read tables and views through PostgREST and insert a row with approval.

Enter your PostgREST HTTPS origin with no path. Link a short-lived JWT issued for a dedicated PostgreSQL role with grants only on the tables or views you want to expose. Set up PostgREST to verify the JWT and restrict its exposed schema.

[API 1](https://docs.postgrest.org/en/latest/references/auth.html) · [API 2](https://docs.postgrest.org/en/latest/references/api/tables_views.html) · [API 3](https://docs.postgrest.org/en/latest/references/api/pagination_count.html)

**skills** data_access

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_relations` | Read | Passed | List table and view endpoints visible to the linked PostgREST role. |
| `list_rows` | Read | Passed | Page through a table or view using a stable sort column and optional typed comparison. |
| `get_row` | Read | Passed | Find a single row by its primary or unique key. Returns null when no row matches. |
| `insert_row` | Approval | Passed | Insert one row and return its selected columns. Requires approval. |

## posthog

Query product analytics, find dashboards and switch feature flags on or off.

Select your PostHog Cloud region and connect a personal API key limited to the intended projects. Grant query, insights, dashboard and feature flag read access, plus feature flag write access if you need to change flag state.

[API 1](https://posthog.com/docs/api) · [API 2](https://posthog.com/docs/api/scopes) · [API 3](https://posthog.com/docs/sql)

**skills** analytics

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_projects` | Read | Passed | List projects visible to the connected key. Extract offset from the next URL to continue. |
| `run_query` | Read | Passed | Run a bounded read-only HogQL SELECT on a project. Use aggregation and LIMIT to keep responses small. |
| `list_insights` | Read | Passed | List saved product analytics insights. Filter by title search and use the next URL's offset to continue. |
| `list_dashboards` | Read | Passed | List analytics dashboards in a project. Use the next URL's offset to continue. |
| `list_feature_flags` | Read | Passed | List feature flags and their rollout definitions for a project. Use the next URL's offset to continue. |
| `get_feature_flag` | Read | Passed | Read a feature flag's active state, variants and targeting conditions by its numeric ID. |
| `set_feature_flag_active` | Approval | Passed | Enable or disable an existing feature flag without changing its rollout conditions. This can affect production traffic. |

## salesforce

Query CRM records, inspect object fields and sync changes by external ID.

Enter your Salesforce My Domain HTTPS origin and check your API, object, and field permissions. Administrators can use an External Client App with API and refresh token scopes. Match the authentication method to the registered web server flow.

[API 1](https://developer.salesforce.com/docs/platform/api-rest/overview) · [API 2](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-upsert-patch.html) · [API 3](https://developer.salesforce.com/docs/analytics/sdk/guide/sdk-access-token.md)

**skills** crm

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_objects` | Read | Passed | List standard and custom objects accessible to the connected Salesforce user. |
| `describe_object` | Read | Passed | Discover the fields, picklists and relationships of a Salesforce object by API name. |
| `query_records` | Read | Passed | Run a SOQL SELECT query. Select only the fields you need and use LIMIT for a small result. For further pages pass nextRecordsUrl to continue_query. |
| `continue_query` | Read | Passed | Read the next page of a Salesforce SOQL result using the returned nextRecordsUrl. |
| `get_record` | Read | Passed | Read a single Salesforce record; optionally select a small set of fields. |
| `create_record` | Approval | Passed | Create one record with Salesforce API field names and values. Returns the new record ID. |
| `update_record` | Approval | Passed | Update selected Salesforce fields on a known record without replacing other fields. |
| `upsert_record` | Approval | Passed | Create or update one Salesforce record by a unique external ID. Set updateOnly to prevent inserting a missing record. |

## sentry

Investigate errors and releases, review events and update issue status.

Connect a Sentry bearer token with event:read, project:read, and org:read scopes. Add event:write to update issues. This integration addresses organizations reachable via sentry.io.

[API 1](https://docs.sentry.io/api/auth/) · [API 2](https://docs.sentry.io/api/events/) · [API 3](https://docs.sentry.io/api/pagination/) · [API 4](https://mcp.sentry.dev/)

**skills** error_triage

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_organizations` | Read | Passed | List Sentry organizations visible to the connected token. |
| `list_projects` | Read | Passed | List projects and their IDs and slugs within a Sentry organization. |
| `list_issues` | Read | Passed | Find Sentry issues by search expression such as is:unresolved, project, and lookback window. |
| `get_issue` | Read | Passed | Read a Sentry issue's title, occurrence counts, status, assignee, and permalink. |
| `list_issue_events` | Read | Passed | Read occurrence summaries for a Sentry issue. Use get_issue_event to inspect stack traces and event details. |
| `get_issue_event` | Read | Passed | Read one event with its stack trace and context. Use latest, oldest, recommended, or an exact event ID. |
| `list_releases` | Read | Passed | List an organization's releases for regression triage. |
| `update_issue` | Approval | Passed | Change a Sentry issue's status, priority, or assignee. Requires approval. |

## slack

Read channels and threads, post updates and react to messages.

An editor chooses what the shared Slack bot can do and connects it once. Invite the bot to the channels it needs. Each post, edit or reaction needs approval. Slack requires an HTTPS callback.

[API 1](https://docs.slack.dev/reference/methods/) · [API 2](https://docs.slack.dev/apis/web-api/rate-limits/) · [API 3](https://docs.slack.dev/authentication/verifying-requests-from-slack/) · [API 4](https://docs.slack.dev/ai/slack-mcp-server/) · [API 5](https://docs.slack.dev/reference/methods/oauth.v2.access/)

**skills** coordination

**events** channel_message

**webhooks** messages

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_conversations` | Read | Passed | Find Slack conversation IDs by exact channel name or list visible conversations. Follow nextCursor even on empty pages. Private channels require bot membership. |
| `get_conversation` | Read | Passed | Get the name, topic, purpose and access details for a conversation ID. |
| `list_messages` | Read | Passed | Read a page of recent top-level messages in a conversation the token can access. |
| `list_thread_replies` | Read | Passed | Read replies in a direct-message thread accessible to the installed Slack bot. |
| `get_message_permalink` | Read | Passed | Turn a conversation ID and message timestamp into a shareable Slack link. |
| `get_user` | Read | Passed | Look up a Slack member by user ID to resolve their name and mention. |
| `post_message` | Approval | Passed | Send a Slack message to a conversation or reply in a thread. Requires approval. |
| `update_message` | Approval | Passed | Replace the text of a message posted by the connected Slack identity. Requires approval. |
| `add_reaction` | Approval | Passed | Add an emoji reaction to a message. Requires approval. |

## stripe

Review invoices, payments, disputes and refunds. Update billing contacts.

Connect a restricted Stripe key. Start with read access to customers, subscriptions, invoices, payment intents, disputes, refunds and balance. Grant customer write only to edit billing contacts. Start in test mode.

[API 1](https://docs.stripe.com/api) · [API 2](https://docs.stripe.com/api/pagination) · [API 3](https://github.com/stripe/openapi)

**skills** reconcile

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_customers` | Read | Passed | Find billing customers by exact, case-sensitive email or creation window. |
| `get_customer` | Read | Passed | Read a customer's billing contact, currency, balance and delinquency. |
| `list_subscriptions` | Read | Passed | Find subscriptions and cancellation dates for a customer. Use all to include canceled subscriptions. |
| `list_invoices` | Read | Passed | List invoices with amounts due, paid and outstanding in minor units. Filter by customer and status. |
| `get_invoice` | Read | Passed | Look up a specific invoice and its remaining balance by invoice ID. |
| `list_payments` | Read | Passed | List payment intents with status, amount received and latest charge. Filter by customer or creation time. |
| `get_payment` | Read | Passed | Inspect one payment intent without exposing payment secrets. |
| `list_disputes` | Read | Passed | Review charge disputes, reasons and current states, optionally since a Unix timestamp. |
| `list_refunds` | Read | Passed | Reconcile refund amounts, reasons and status for a payment intent. |
| `balance` | Read | Passed | Read available and pending balances grouped by currency, in minor units. |
| `update_contact` | Approval | Passed | Change the billing email for the specified customer after review. Future receipts may use this address. |

## supabase

Check project health, create database branches and list Edge Functions.

Connect a Supabase Management API token. Scope it to the organization and projects you need, with read access to projects and Edge Functions. Add branch creation permission only if needed. Create the token in your Supabase account settings.

[API 1](https://supabase.com/docs/reference/api/introduction) · [API 2](https://api.supabase.com/api/v1/) · [API 3](https://supabase.com/docs/reference/api/v1-list-all-branches)

**skills** project_operations

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_organizations` | Read | Passed | List Supabase organizations accessible to the linked management token. |
| `list_projects` | Read | Passed | List a Supabase organization's projects with optional name search. |
| `get_project` | Read | Passed | Read a project's name, organization, region, and current lifecycle status. |
| `get_project_health` | Read | Passed | Check status for database, Auth, REST, Storage, Realtime or connection pooler services. |
| `list_branches` | Read | Passed | List database branches for a Supabase project, with their references and statuses. |
| `get_branch` | Read | Passed | Read the current status of a specific database branch by name. |
| `create_branch` | Approval | Passed | Create a Supabase database branch, which may incur charges. Requires approval. |
| `list_edge_functions` | Read | Passed | List metadata and deployment status for a project's Edge Functions. |

## telegram

Inspect chats, count members, list admins and send or edit bot messages.

Create a bot with @BotFather and add it to your chat. Connect its token at https://api.telegram.org using the path prefix bot. Telegram requires the token in request URLs, so keep provider logs private. Start a private chat with the bot before messaging.

[API 1](https://core.telegram.org/bots/api) · [API 2](https://core.telegram.org/bots/faq)

**skills** publish

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `get_bot` | Read | Passed | Identify the connected bot and its messaging capabilities. |
| `get_chat` | Read | Passed | Inspect chat details, type and permissions before sending. |
| `count_members` | Read | Passed | Count the members of a Telegram chat. |
| `list_administrators` | Read | Passed | List chat administrators and their moderation permissions. |
| `send_message` | Approval | Passed | Post plain text to a chat or reply to a specific message, without a link preview. |
| `edit_message` | Approval | Passed | Replace the text of a message sent by this bot. |

## vercel

Inspect deployment logs, redeploy a build or cancel a deployment.

Connect a Vercel access token scoped to the intended team. Use the team ID to select the project context when needed.

[API 1](https://vercel.com/docs/rest-api) · [API 2](https://vercel.com/docs/deployments/managing-deployments) · [API 3](https://vercel.com/docs/webhooks/webhooks-api)

**skills** releases

**events** deployment_changed

**webhooks** deployment_updates

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_projects` | Read | Passed | List projects in the selected Vercel team or token's default team. Pass pagination.next as until. |
| `list_deployments` | Read | Passed | Find Vercel deployments by project, environment or build state. Pass pagination.next as until. |
| `get_deployment` | Read | Passed | Read a deployment's URL, readyState, aliases and commit metadata. |
| `get_build_events` | Read | Passed | Read a bounded batch of build events and logs for a deployment. Use since and until to select a time window. |
| `redeploy` | Approval | Passed | Create a new deployment from a previous deployment's source. Set production only when the production aliases should move. |
| `cancel_deployment` | Approval | Passed | Cancel a queued or in-progress Vercel deployment. Use get_deployment to verify readyState afterward. |

## zoom

Schedule meetings, check attendance and find recording summaries.

Sign in to Zoom. Attendance reports and cloud recordings require eligible Zoom plans. Administrators can use a user-managed Zoom app with the requested granular scopes.

[API 1](https://developers.zoom.us/docs/integrations/oauth/) · [API 2](https://developers.zoom.us/docs/api/meetings/) · [API 3](https://developers.zoom.us/docs/mcp/zoom-meetings-mcp-server/)

**skills** meetings

| Tool | Decision | Direct fixture | Purpose |
| --- | --- | --- | --- |
| `list_meetings` | Read | Passed | List the signed-in user's meetings, optionally restricted to upcoming or previous meetings. |
| `get_meeting` | Read | Passed | Read a meeting's time, agenda, status, and participant join URL. |
| `create_meeting` | Approval | Passed | Schedule a new meeting as the connected Zoom user. Requires approval. |
| `update_meeting` | Approval | Passed | Reschedule a meeting or edit its topic, duration, or agenda. Requires approval. |
| `list_past_instances` | Read | Passed | Find the occurrence UUIDs of an ended Zoom meeting. |
| `list_past_participants` | Read | Passed | Read attendance for a past occurrence. Requires an eligible Zoom plan. |
| `list_recordings` | Read | Passed | List the connected user's cloud recordings in a date window of up to one month. Requires an eligible Zoom plan. |
