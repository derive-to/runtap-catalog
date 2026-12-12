# Runtap Catalog

Install native apps for GitHub, Gmail, Slack, and other services. Each app has
its own release, tools, account slots, and permission review. See the
[full list of apps and tools](docs/matrix.md).

## Install an app

1. Open **Catalog** in the Runtap dashboard. The full Runtap package opens the
   **Runtap catalog** feed. To use a separately hosted feed, open **Custom catalog**
   and enter the public HTTPS address of its `index.json` file.
2. Find an app and select **Install** to inspect its tools, destinations, and
   account access. Confirm the installation after reviewing the release.
3. For an authenticated tool, open the app's **Access** tab and link the account
   needed by its slot. Start with a read slot where available.
   [Connect a provider account](docs/setup.md).
4. Open **Tools** and run a read tool. Under **Connection**, grant your agent the
   tools it needs. Review the destination and inputs of any request that pauses
   for approval.

For a first call without credentials, install GitHub and run
`get_public_repository` with `{"owner":"rust-lang","repo":"rust"}`. The result
includes the URL, default branch and star count. GitHub counts open pull
requests in `openIssues`. Add `"includeIssueCount": true` to get
`openIssueCount` from a second public lookup that excludes pull requests.
An incomplete search fails the call to avoid saving an inaccurate count.

Ledger, the offline
example app included in Runtap, works without reaching GitHub or another service.

To list the packaged feed in the CLI, run `runtap app catalog --feed local`.

Return to **Catalog** to review app updates, new permissions, and affected jobs.
Use the app's **Settings** to remove it. Unlink or remove any accounts you no
longer use from the account settings separately.

## Build the catalog

Use Node.js 24 and npm. The catalog builds from this checkout.

```sh
npm ci
npm run check
npm test
npm run build
```

Serve the complete `dist/` feed over publicly reachable HTTPS to use it as a
custom catalog.
`npm run build -- github` builds a separate single-app feed in `selection/`.
Follow the [release guide](docs/releasing.md) for immutable archives, version
checks, and partial updates. Use the [Runtap fixture and browser](journeys/README.md)
to verify a candidate against the daemon.

## Build your own integration

```sh
npm run create -- incident-summary ../incident-summary
```

The new project includes a typed tool, fixture test, build and release commands,
and a pinned SDK archive. You can move it to its own repository. Follow the
[developer guide](docs/developer.md) to add your tool and install a release.

[Icon sources](docs/icons.md) · [Design decisions](docs/design.md) · [Verification journeys](journeys/README.md)
