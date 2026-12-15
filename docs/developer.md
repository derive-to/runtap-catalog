# Build and publish a Runtap integration

Use Node.js 24 and npm, plus Python 3 for release archives. Start in the
catalog checkout and create an integration in a new directory outside it.

```sh
npm run create -- helpdesk-status ../helpdesk-status
cd ../helpdesk-status
npm ci
npm run check
npm test
npm run build
```

The test calls a typed tool and checks the result. The build prints the app ID,
release, byte size, and digest. Keep the project's scripts and `vendor/` SDK
archive when you move it to its own repository. The starter includes its own
`package-lock.json`. Commit it and install with `npm ci`.

## Author a tool

Edit `integrations/helpdesk-status/app.ts`. Import `defineApp` from
`@runtap/sdk` and default-export the declaration. Give each tool a description
and an input schema. The SDK infers tool arguments from that schema. Return
JSON results with the identifiers and continuation cursors that callers need.

The starter summarizes incident counts offline. To use an authenticated API,
declare its HTTPS origin and account scope in `accounts`, then use
`ctx.account("slot").fetch`. Use `publicOrigins` and `ctx.http.fetch` for
requests that require no credentials. Check the broker response's status
before reading its JSON. Use `readOnly: true` for reads and `approval: true`
for writes that should pause for review.

For an app with multiple destinations, narrow each tool to the network
access it uses. A tool with `network: { accounts: ["helpdesk"] }` can only
use the helpdesk account. A tool with `network: {}` can only work locally.
The host checks these limits even when code tries to access another account.

Extend the fixture test beside the app. Supply a fake response through the
context's broker and assert the request's method, path, and body as well as the
result. Keep actual credentials in Runtap accounts. See the [GitHub app](../integrations/github/app.ts)
and [its fixture tests](../integrations/github/test.mjs) for public requests,
account-bound requests, and an approved write.

## Test a tool that reads from an account

To adapt the starter to a helpdesk API, add an `accounts` property alongside
`tools` in `defineApp`.

```ts
accounts: {
  helpdesk: { scope: "personal", origin: "https://api.example.com", purpose: "Read incidents" },
},
```

In `summarize_incidents`, replace `input` and `run` so the counts come from
the helpdesk account. The provider here is an example, so use a fixture response.

```ts
input: { type: "object", properties: {}, additionalProperties: false },
async run(context) {
  const response = await context.account("helpdesk").fetch("https://api.example.com/status");
  if (!response.ok) throw new Error("Status API returned HTTP " + response.status);
  const { open, resolved } = await response.json() as { open: number; resolved: number };
  if (!Number.isSafeInteger(open) || open < 0 || !Number.isSafeInteger(resolved) || resolved < 0) {
    throw new Error("Status API returned invalid incident counts.");
  }
  return { total: open + resolved, text: open + " open, " + resolved + " resolved" };
},
```

In the starter test, replace the final assertion with this fixture and the
assertions below it. The test verifies that the handler reads the expected
URL through the expected slot.

```js
let requests = 0;
const context = {
  account(slot) {
    assert.equal(slot, "helpdesk");
    return {
      async fetch(url, options) {
        assert.equal(url, "https://api.example.com/status");
        assert.equal(options?.method ?? "GET", "GET");
        requests += 1;
        return Response.json({ open: 3, resolved: 8 });
      },
    };
  },
};
assert.deepEqual(await result.default.tools.summarize_incidents.run(context, {}), {
  total: 11,
  text: "3 open, 8 resolved",
});
assert.equal(requests, 1);
```

Remove `summarize_incidents` from `without_account` in `integration.json` now
that it needs the helpdesk account. Run `npm run check` and `npm test`.

## Publish and install

Set the version, description, setup instructions, and [tool lists](#help-people-find-your-integration)
in `integration.json`. Run `npm run check` and `npm test`. Prepare a first release.

```sh
npm run release -- --initial --id first --output dist/first-release
```

Both `npm run release` and [`--merge-from`](releasing.md#update-one-integration)
check all outgoing bundles, including unchanged files, without running your app.
If an older bundle has an incorrect listing, include that integration in the
update with a corrected listing and a new release version.
If a list differs, update the field named in the error and try again.
If the publisher cannot determine the declarations, use literal tool names,
`readOnly` flags, and account lists. For example, replace a computed key like
`[name]: read` with `get_status: read`. To override a flag, write
`{ ...tool, readOnly: false }`. The publisher cannot reliably infer overrides
from `Object.assign` or function parameters, or detect changes made at runtime.

Extract `dist/first-release/catalog-first.tar.gz` and serve the files at a
public HTTPS origin. In Runtap, open **Connections → Integrations** and choose
**Add integration** or **Browse catalog**. Open **Catalog sources** and load
the direct `index.json` URL without a query string. Review and install the
integration. Connect any required accounts in **Overview**. Run the tool
from **Tools** or grant access to an agent under **Connections → Agents**.

To update the app, increment the version in `integration.json` and prepare a
new release against the previous manifest. Its version check covers both
metadata and compiled app content.

```sh
npm run release -- --baseline dist/first-release/release-manifest.json \
  --id second --output dist/second-release
```

Upload the new app files before replacing the index at the same feed URL.
Keep earlier app files and store the latest release manifest with your release
artifacts so it survives a fresh checkout. In Runtap, review the update and any
added permissions before activating it.

## Verify the publishing path

Run these tests in the catalog checkout. They create separate projects, install
their pinned dependencies from the local npm cache, and check a build,
first archive, versioned update, and rejection of stale tool lists.
The [fixture daemon](../journeys/README.md)
also verifies installation, an MCP call, a reviewed permission change, and removal.

```sh
node --test testing/developer.test.mjs
```

## Installing against a tenant

For one fixed service, declare its exact HTTPS origin directly. For a service with
a different origin per installation, use the literal string
`https://tenant.invalid` once as the app's origin constant. Use that constant
for the account declaration and all request paths. In the integration metadata
choose exactly one of these forms.

```json
{"configuration":{"label":"Organization","suffix":".example.org"}}
```

```json
{"configuration":{"label":"Region","choices":["https://us.example.org","https://eu.example.org"]}}
```

```json
{"configuration":{"label":"Service origin","custom":true}}
```

Use a suffix or a fixed choice whenever possible. A custom origin is for an
operator-controlled endpoint such as PostgREST. Only HTTPS domain origins with no
credentials, path, query, port or fragment are accepted. Private destinations
remain blocked by the broker. The publisher checks the marker and configuration.
After verifying downloaded bytes, Runtap substitutes every occurrence of the marker
in the compiled entry file. Never use it in unrelated strings. The user reviews
the resulting build, including the actual origin. Changing the origin requires
another installation.

## Describe what each account does

When your integration offers several accounts, give each slot a distinct
`purpose` in `app.ts`. Write a short action in plain text, up to 96 characters.
Use the tasks the tools actually support. [Gmail](../integrations/gmail/app.ts)
offers **Read mail**, **Draft and send mail**, and **Change message labels**.
Use the slot key in `ctx.account()` and `network.accounts`. The label grants
no access and can change without renaming the slot.

Choose `scope: "personal"` for a member who signs in to their own account.
Use `scope: "app"` when an editor intentionally links one account for everyone
who can use the tools. [Slack](../integrations/slack/app.ts) uses a shared bot.

For OAuth, declare the provider endpoints, the permissions each task needs,
and the provider's `clientAuthentication` method. Keep credentials out of the
integration. Runtap suggests those settings when an administrator chooses
**Set up for workspace**. The administrator can reuse a provider app for
another purpose on the same authorization server and choose a different
audience for each permission set. Members sign in separately.

Write `onboarding` for the person connecting the account. Identify provider
prerequisites for administrators separately. Explain if the provider asks
for broader permissions than the task requires. See the
[workspace setup guide](setup.md#set-up-a-provider-for-your-workspace).

## Account boundaries

Use the default bearer header for access tokens. For a bot header, declare
`authorization: "Bot"`. A service using an initial path segment such as
`/bot<TOKEN>/getMe` can declare `authorization: "path:bot"`. The operator must
save a separate account with that exact prefix. Call `/getMe` without any token.
Do not log credential-bearing URLs. Neither form gives app code the token.
Keep read and write scopes separate where the provider allows it. Check the
Google and Atlassian helpers for shared identities with independent grants.

The catalog reserves `ledger` for the offline example. Use a lowercase ID starting
with a letter, followed by up to 63 lowercase letters, digits or hyphens.
Use a three-part numeric version. Keep upstream API links in `docs` in the
integration metadata for maintainers. The installer shows the onboarding text.

## Help people find your integration

Write the description around a task someone can finish, such as finding a
failed build or appending a spreadsheet row. Keep account setup in
`onboarding`. Use these fields in `integration.json` to describe the integration
before installation.

- `capabilities` must list every tool name in sorted order without the app
  prefix. For the starter, use `["summarize_incidents"]`. The list grants no access.
- `without_account` lists every `readOnly: true` tool with no account access,
  also in sorted order. Omit the field if none qualify. A tool inherits the
  app's accounts unless it declares `network`. With `network: {}` or just
  `network.publicOrigins`, a tool has no account access.
- The optional `icon` contains integer `width` and `height` between 1 and 512 and an array
  of up to eight `paths`. Each path contains a solid `fill` such as
  `"#2166ff"` and SVG path data in `d` starting with a move command. Use only
  coordinates and path commands, with a limit of 8 KiB per path and 16 KiB
  per icon. See [icon sources](icons.md) and
  [the GitHub entry](../integrations/github/integration.json).

Bump the integration version when changing any field. Run `npm run build`
and check the resulting entry in `dist/index.json` before publishing.
