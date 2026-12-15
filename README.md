# Runtap Catalog

Connect services to Runtap once and choose which agents can use them.
This repository publishes the integrations bundled with Runtap. Each one
has its own version, tools and permissions.

[Browse integrations and tools](docs/matrix.md) · [Connect an account](docs/setup.md) · [Build an integration](docs/developer.md)

## Try GitHub without a token

Ask a connected agent “How many stars and open issues does rust-lang/rust
have? Exclude pull requests.” Review the proposed GitHub installation and
allow `get_public_repository`. The public read needs no GitHub account.

You can also try it from the dashboard.

1. Open **Connections → Integrations** and search for GitHub. If it’s already
   installed, choose **Get public repository** and skip to step 3.
2. Select **Review and install** on the GitHub card. Check the tools,
   destinations and account permissions, then confirm **Install GitHub**.
   In **Overview**, choose **Get public repository**.
3. Enter `rust-lang` for
   **Repository owner** and `rust` for **Repository name**, then choose
   **Run tool**.

The result includes the URL, default branch and star count. GitHub includes
pull requests in `openIssues`. Select **Count open issues separately from
pull requests** (`includeIssueCount` in the API) for a second lookup that
returns `openIssueCount`. An incomplete search fails the call to avoid
saving an inaccurate count.

## Manage integrations

- Open an integration's **Overview** to choose a task and sign in. If you see
  **Copy setup link**, send the link to your workspace administrator.
- On a self-hosted workspace, [set up the provider once](docs/setup.md#set-up-a-provider-for-your-workspace).
  Each member connects their own personal account. Manage agent permissions
  under **Connections → Agents**.
- To load another catalog, open **Add integration** or **Browse catalog**
  on a standalone runtime. Choose **Catalog sources**, enter the public HTTPS
  URL of its `index.json` and select **Load catalog**.
- Return to the catalog to inspect changes to permissions
  and affected automations. Use the integration’s **Settings** to remove it.
  **Unlink account** keeps the saved account available to other apps.
  After the last link, the account owner can choose **Review saved account**
  to remove it or simply keep it for later. You can also remove it from
  **Connections → Integrations → Connected accounts**.

List the bundled integrations with `runtap app catalog --feed local`. For
an offline example, install Ledger from **Apps** in Runtap.

## Build the catalog

Use Node.js 24, npm, Python 3 (`python3`) and `tar`. The build uses the
SDK archive pinned in this checkout. Only the [browser and MCP checks](journeys/README.md)
need a Runtap source checkout.

```sh
npm ci
npm run check
npm test
npm run build
```

The full feed is in `dist/`. Run `npm run build -- github` to build a single
integration in `selection/`. Follow the [release guide](docs/releasing.md)
for immutable archives, version checks and partial updates.

## Build your own integration

```sh
npm run create -- incident-summary ../incident-summary
```

The new project includes a typed tool, fixture test, build and release commands,
and a pinned SDK archive. You can move it to its own repository. Follow the
[developer guide](docs/developer.md) to add your tool and install a release.

[Icon sources](docs/icons.md) · [Design decisions](docs/design.md) · [Verification journeys](journeys/README.md)
