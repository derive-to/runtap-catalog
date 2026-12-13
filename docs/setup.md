# Connect a provider account

Open **Connections → Integrations** and select an installed integration.
In **Overview**, choose **Account purpose** if more than one is offered.
The form shows who can use the account and where requests go.

- A **Personal account** is yours. Other members connect their own accounts.
- A **Shared account** is chosen by an editor. Anyone allowed to use the
  corresponding tools can act through that account.

To reuse a saved identity, choose it under **Connected account** and review
the link before saving. For integrations with several linked identities, use
**Add a connected account** and **Link account**. Review each agent's tool and
account access separately under **Connections → Agents**.

## Use an access token

1. Create a token with the provider. Limit it to the resources and permissions you
   need. For GitHub issue, pull request, and Actions reads, create a fine-grained
   token for the selected repositories with **Issues**, **Pull requests**, and
   **Actions** read access. [GitHub token permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).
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

## Use an OAuth client

1. In **Connect with OAuth**, select a saved account or give a new one
   a recognizable name. If an **OAuth client** is offered, select it.
2. When entering a client manually, register the exact **Provider callback URL**
   shown for this instance at the provider. Enter the client ID and any
   required secret. The integration can preselect **Client authentication**.
   Change it only if your registered client needs another method.
3. Choose **Continue to provider** and review the requested access. To add
   a write permission, change **Account purpose** and select the same account
   if the provider and integration support it.

For Gmail, Calendar, Drive, Docs, or Sheets, enable the relevant API in the Google
Cloud project. Configure its OAuth consent screen and add the intended user if
it's an external app in testing. Create a **Web application** OAuth client and
use **Client secret (request body)** for that client in Runtap.
[Enable Workspace APIs](https://developers.google.com/workspace/guides/enable-apis) ·
[Set up consent](https://developers.google.com/workspace/guides/configure-oauth-consent) ·
[Create OAuth credentials](https://developers.google.com/workspace/guides/create-credentials).

For Gmail, connect read access and call `search_messages` with
`{"query":"newer_than:7d","pageSize":5}`. Grant compose access to prepare
and send drafts or organize access to change labels. Choose the same
saved Google account to add a permission for that identity.

For Slack, [register the HTTPS callback](https://docs.slack.dev/authentication/installing-with-oauth/)
of a self-hosted instance. Slack does not accept a local HTTP callback. Use
[Client secret (Basic)](https://docs.slack.dev/reference/methods/oauth.v2.access/)
and invite the bot to your channel. Choose **Publishing** to post an approved
message by channel ID. Add read access to find a channel by name.

## Resolve setup errors

- If an account is missing, check its destination and whether the selected
  purpose uses OAuth, a bearer token, a bot token or a URL path token.
- If OAuth reports a redirect mismatch, compare the registered callback against
  **Provider callback URL** for this account purpose and instance.
- If the provider denies access or hides a resource, check its scopes and the
  identity's access to that repository, channel, workspace, or document. A linked
  account can still lack permission for an individual resource.
- If an app requires a tenant, enter its HTTPS origin during installation. The
  actual origin appears in the review. Figma's folder tools require a private
  OAuth app. PostgreSQL requires an operator-run PostgREST HTTPS endpoint and a
  database role with grants for the tables it should expose.

## Post a weekly Slack report

For a known channel, choose **Publishing · Shared** and invite the bot to
that channel. Sending and updating messages request only
[chat:write](https://docs.slack.dev/reference/methods/chat.postMessage/).
If your agent knows only a channel name, connect read access and ask it to
call `list_conversations` with `{"name":"#ops"}`. Follow `nextCursor` even
when a page has no matches. Confirm the destination if multiple IDs match.
For an emoji reaction, grant [reactions:write](https://docs.slack.dev/reference/methods/reactions.add/)
to the reactions account. Each write needs approval. The bot can identify
itself using [auth.test](https://docs.slack.dev/reference/methods/auth.test/)
without reading channel history. Slack can retain grants from earlier installs
of the same bot. Check the installed app’s permissions in Slack too.
