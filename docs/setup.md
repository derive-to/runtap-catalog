# Connect a provider account

Use the setup text and account names shown during installation. A personal slot
uses the caller's linked identity. An app slot uses an identity linked by an app
editor and available to authorized callers of that app. Linking a slot does not
grant an agent access to the app's tools. Manage that separately in **Connection**.

## Use an access token

1. Create a token with the provider. Limit it to the resources and permissions you
   need. For GitHub issue, pull request, and Actions reads, create a fine-grained
   token for the selected repositories with **Issues**, **Pull requests**, and
   **Actions** read access. [GitHub token permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).
2. Open **Accounts → Connect with an access token** and save the token against the
   API origin shown in the install review. For GitHub, use `https://api.github.com`.
3. Open the installed app's **Access** tab. Select the **Slot** and the saved
   **Connected account**, then select **Save account link**. If the slot offers
   **Check connection**, run it before calling a tool.

To investigate a failing GitHub Actions run on a pull request, pass its owner,
repository, and number to `get_pull_request`. Use its `head.sha` as `headSha`
in `list_workflow_runs`. Pass the failed run's `id` as `runId` to
`list_workflow_jobs`. The response contains each job's link and step conclusions.
Use `nextPage` to continue through the runs or jobs if the first page lacks the failure.
[GitHub Actions workflow jobs](https://docs.github.com/en/rest/actions/workflow-jobs).

Telegram uses a bot token in the request path. Use the integration's
**Connect a URL path token** form and link the saved account. Limit access to
provider URL logs because the token is part of the URL.

## Use an OAuth client

1. In the installed app's **Access** tab, select the slot and find **Connect with
   OAuth**. Copy its **Provider callback URL** to the provider's allowed redirect
   URLs. Use the exact value shown for this instance.
2. Select a saved **OAuth client**, or select **Enter a client** and fill in the
   provider's client ID, token endpoint authentication, and secret where required.
3. Select **Continue to provider** and grant the requested access. For a separate
   write grant, switch to its slot and select the existing account if the provider
   and integration support adding access to that identity.

For Gmail, Calendar, Drive, Docs, or Sheets, enable the relevant API in the Google
Cloud project. Configure its OAuth consent screen and add the intended user if
it's an external app in testing. Create a **Web application** OAuth client and
use **Client secret (request body)** for that client in Runtap.
[Enable Workspace APIs](https://developers.google.com/workspace/guides/enable-apis) ·
[Set up consent](https://developers.google.com/workspace/guides/configure-oauth-consent) ·
[Create OAuth credentials](https://developers.google.com/workspace/guides/create-credentials).

For a Gmail read, connect the `google` slot and call `search_messages` with a
query such as `{"query":"newer_than:7d","pageSize":5}`. Connect `google_compose` to
prepare and send drafts, or `google_organize` to change labels. Choose the same
saved Google account when adding a grant. For Slack, invite the app's bot to the
channels you want it to access, then call `list_conversations` with the `slack`
slot. Connect `publishing` separately for reviewed writes.

## Resolve setup errors

- If the account is missing from the slot's list, check the exact API origin and
  whether the slot uses OAuth, a bearer token, a bot token, or a URL path token.
- If OAuth reports a redirect mismatch, compare the registered callback against
  **Provider callback URL** for the selected slot and instance.
- If the provider denies access or hides a resource, check its scopes and the
  identity's access to that repository, channel, workspace, or document. A linked
  account can still lack permission for an individual resource.
- If an app requires a tenant, enter its HTTPS origin during installation. The
  actual origin appears in the review. Figma's folder tools require a private
  OAuth app. PostgreSQL requires an operator-run PostgREST HTTPS endpoint and a
  database role with grants for the tables it should expose.

## Post a weekly Slack report

For a known conversation, connect the publishing account and invite the bot to
that channel. Sending and updating messages request only
[chat:write](https://docs.slack.dev/reference/methods/chat.postMessage/).
For an emoji reaction, grant [reactions:write](https://docs.slack.dev/reference/methods/reactions.add/)
to the reactions account. Each write needs approval. The bot can identify
itself using [auth.test](https://docs.slack.dev/reference/methods/auth.test/)
without reading channel history. Slack can retain grants from earlier installs
of the same bot. Check the installed app’s permissions in Slack too.
