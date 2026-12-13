# Where integration code lives

Each provider is a directory containing a manifest, an app entry and contract
tests. The publisher discovers directories, bundles their local dependencies,
and publishes a separate content-addressed file per version. Shared helpers change
only the bundles that import them. Compare those bundles with the prior release
manifest before choosing which versions to increase.

## What to import

- Use upstream specifications to check field names, query documents and scope
  requirements. A generated API dump exposes too many unrelated operations for a
  scoped agent. For example, the Linear integration selects GraphQL fields for an
  issue workflow. Its query documents can be validated against the upstream schema.
- Prefer a small broker request when the provider SDK owns transport, credentials
  or retries. Runtap owns those boundaries. Google APIs use a shared grant
  declaration and distinct scopes. Microsoft Graph uses its stable API, preserving
  opaque continuation links within a validated collection. Stripe returns selected
  billing fields and keeps provider secrets out of results.
- Use **Connections → Integrations → Import remote MCP** when a server already provides
  the required tools and trust boundary. A native integration is useful for local
  composition, stable approval inputs, signed event handling and durable runs.
- Keep provider-specific logic in the app. Examples include MIME encoding for
  Gmail, signed Slack events and the choice of a PostgreSQL role via PostgREST.
  The daemon implements account routing, bounded requests, isolation, storage,
  approval and scheduling.

## Costs and limits

A new provider normally adds three files and no runtime dependencies. Shared
helpers are copied into published app bundles by esbuild. This trades a small
amount of per-app duplication for independent upgrades and removal. Rebuilds
must account for that duplication. No generated provider source is checked in.

The release matrix distinguishes loading an app, exercising its handlers with
fixtures, and observing the actual service. Fixtures cannot establish that a
provider approved your OAuth app, granted the requested scopes or delivered a
message. Verify those outcomes in a dedicated provider workspace before relying
on them in production.
