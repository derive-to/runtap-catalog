# Connect a provider account

Open **Connections → Integrations** and select an installed integration.
In **Overview**, choose **Account purpose** if you see more than one choice.
Check where requests go and who can use the account.

- A **Personal account** is yours. Other members sign in to their own accounts.
- An editor connects a **Shared account**, such as a Slack app. Anyone who can
  use the corresponding tools can act through that account.

## Sign in with your provider

1. Choose the task you need. For Gmail, start with **Read mail**. If Runtap
   offers several options under **Connection setup**, choose your workspace's
   setup.
2. If **Account** appears, choose your saved identity. To use another one,
   select **Connect a new account** and enter a **New account name**.
3. Select **Connect Gmail** or the matching button for your integration.
   Sign in with your provider, review the permissions, and approve the request.
4. When you see **Your account is connected**, select **Return to app access**.
   To check Gmail, open **Tools**, choose **Get profile**, and select **Run tool**.
   The result includes your mailbox address.

To find recent mail, choose **Search messages**. Enter `newer_than:7d` under
**Gmail query** and `5` under **Number of results per page**. Select **Run tool**.

If the task is unavailable, choose **Copy setup link** and send the link to
your [workspace administrator](#set-up-a-provider-for-your-workspace).
The link identifies the integration and purpose. Select **Check again**
after the administrator enables access.

To add a permission, change **Account purpose**. For Gmail, choose **Draft
and send mail** or **Change message labels**. Under **Account**, choose
**Authorize access for** your saved identity if offered, then sign in again.
Google requests broader mailbox access for label changes. Review the
permissions before you approve.

To reuse an account that already has the required access, select it under
**Connected account** and choose **Save account link**. For integrations with
several linked identities, use **Add a connected account** and **Link account**.
Review agent access separately under **Connections → Agents**.

## Set up a provider for your workspace

As the administrator of a self-hosted workspace, register a provider app
once. You decide which permissions people can request. Each member still
signs in and grants access to their own account.

1. Follow a member's setup link, or open **Connections → Integrations** and
   select the installed integration. In **Overview** (**Access** for an app),
   choose the **Account purpose** you want to enable. If the account is
   already linked, expand **Connect or reconnect an account**.
2. Choose **Set up for workspace**. Review the API destination and requested
   permissions. Check the identity provider if shown. Enable the API at the
   provider and register the exact **Provider callback URL** that Runtap shows.
3. Give the setup a recognizable **Client name**. Enter the provider's
   **Client ID** and **Client secret** if required. Keep the suggested
   **Client authentication** unless the registration requires another method.
4. Under **Who can connect**, leave **Only me** selected to try the setup
   privately. To share it, choose **Selected groups** and select the groups,
   or choose **Everyone** for the whole workspace. Select **Save setup**.

Compatible integrations can request those permissions for the people you
select. Runtap keeps each member's personal account and tokens separate.
The integration owner grants access to the integration under
**Sharing and permissions**. An editor must still link any shared account.

**Who can connect** applies to the whole permission set shown in the form.
Changing it affects new connections and reconnections. Existing accounts keep
their access. If another set also grants access, follow **all provider
permissions** to review who can still connect.

### Add a task or another integration

Open the next purpose or integration and choose **Set up for workspace**.
For the same authorization server, select the existing **Provider setup**.
Runtap selects it automatically if there is one match. Review the additional
API permissions, choose **Who can connect**, and select **Save setup**.
The saved credentials and other permissions stay in place.

For example, share Gmail's **Read mail** with **Everyone** and keep **Draft
and send mail** set to **Only me**. To add Calendar or Sheets, enable its API
in the same Google project and reuse the Google setup in that integration.
Members approve each new purpose as they need it.

### Register the provider app

On a standalone runtime, you may also see **Connect with OAuth**. To use
a registration for an individual connection, enter the client details there
and select **Continue to provider**.

For Gmail, Calendar, Drive, Docs, or Sheets, enable the relevant API in the Google
Cloud project. Configure its OAuth consent screen and add the intended user if
it's an external app in testing. Create a **Web application** OAuth client and
use **Client secret (request body)** for that client in Runtap.
[Enable Workspace APIs](https://developers.google.com/workspace/guides/enable-apis) ·
[Set up consent](https://developers.google.com/workspace/guides/configure-oauth-consent) ·
[Create OAuth credentials](https://developers.google.com/workspace/guides/create-credentials).

For Slack, [register the HTTPS callback](https://docs.slack.dev/authentication/installing-with-oauth/)
of a self-hosted instance. Slack does not accept a local HTTP callback. Use
[Client secret (Basic)](https://docs.slack.dev/reference/methods/oauth.v2.access/).

For Salesforce, register an External Client App with API and refresh token
scopes. Select **Public client (no secret)** only if your web server flow
allows it.

## Use an access token

1. Create a token with the provider. Limit it to the resources and permissions you
   need. For GitHub code, issue, pull request, and Actions reads, create a fine-grained
   token for the selected repositories with **Contents**, **Issues**, **Pull requests**,
   and **Actions** read access. [GitHub token permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).
2. On the integration's **Overview**, check the destination. For GitHub it
   should be `https://api.github.com`. Enter an **Account name** and
   **Provider access token**. Use **Connect another account** if a saved
   identity is already listed.
3. For a first personal GitHub account, **Connect account** saves and links
   it in one step. If the form says **Save token account**, save it and
   confirm the account link separately. Use **Check connection** where available
   and confirm the provider identity before granting access to an agent.

To investigate a failing GitHub Actions run on a pull request, pass its owner,
repository, and number to `get_pull_request`. Use its `head.sha` as `headSha`
in `list_workflow_runs`. Pass the failed run's `id` as `runId` to
`list_workflow_jobs`. The response contains each job's link and step conclusions.
Use `nextPage` to continue through the runs or jobs if the first page lacks the failure.
[GitHub Actions workflow jobs](https://docs.github.com/en/rest/actions/workflow-jobs).

Telegram puts its bot token in the request path. Use the token form in
Telegram’s **Overview** and review the shared account before linking it.
Limit access to provider URL logs because the token is part of the URL.

## Resolve setup errors

- If an account is missing, check its destination and whether the selected
  purpose uses OAuth, a bearer token, a bot token or a URL path token.
- If the provider reports a redirect mismatch, ask the administrator to compare
  the registered callback with **Provider callback URL** for this instance.
- If the provider denies access or hides a resource, check its scopes and the
  identity's access to that repository, channel, workspace, or document. A linked
  account can still lack permission for an individual resource.
- If an app requires a tenant, enter its HTTPS origin during installation. The
  actual origin appears in the review. Figma's folder tools require a private
  OAuth app. PostgreSQL requires an operator-run PostgREST HTTPS endpoint and a
  database role with grants for the tables it should expose.

## Post a weekly Slack report

As an editor, open Slack in **Connections** and choose what people with
access to this integration can do through the shared Slack app.
Select **Post and edit messages** for a known channel ID. This alone requests
[chat:write](https://docs.slack.dev/reference/methods/chat.postMessage/).
If your agent knows only a channel name, also select **Read conversations**.
For emoji reactions, choose **Add reactions** ([reactions:write](https://docs.slack.dev/reference/methods/reactions.add/)).

Choose **Connect Slack** to sign in or **Use saved connection** to reuse
an existing Slack app. If you have several connections, choose the one
to use first. Use **Manage permissions** to change access later.

Invite the Slack app to the channel and ask your agent to
call `list_conversations` with `{"name":"#ops"}`. Follow `nextCursor` even
when a page has no matches. Confirm the destination if multiple IDs match.
Each write needs approval. **Check connection** identifies the Slack app
using [auth.test](https://docs.slack.dev/reference/methods/auth.test/)
without reading channel history. Turning off access in Runtap leaves the
app's permissions in Slack unchanged.
