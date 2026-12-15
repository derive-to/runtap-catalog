# Catalog releases

Increase `version` in an integration’s `integration.json` when its metadata
or published bytes change. A shared helper can change several bundles.
Tests and formatting can keep their existing versions if the resulting
artifacts are identical.

Use [catalog.json](../integrations/catalog.json) to feature integrations and
group them for search. The full catalog lists featured integrations first,
then the rest by ID. Changing this file does not change any app’s version,
permissions or standalone archive. Independent catalogs can omit the file.

On pull requests, pushes to `main` and manual runs, CI rebuilds the comparison
commit with its locked dependencies, verifies checksums and attaches artifacts
to the workflow run. Manual runs require a comparison commit.

After the first release, set `CATALOG_RELEASE_MANIFEST_URL` to the HTTPS URL
of the last published whole-feed manifest. Update it after each release.
CI checks both the branch and published versions, including integrations
that have left the feed.

## Prepare an archive

Use Git, Node.js 24, npm, Python 3 (`python3`) and `tar`. Python’s standard
library writes the release archives. The tests use `tar` to read them.
Check out the exact commit to release and choose a fresh output directory.

```sh
npm ci
npm run check
npm test
```

For the first release, use `--initial` once.

```sh
npm run release -- --id "$(git rev-parse HEAD)" --initial --output dist/first-release
(cd dist/first-release && shasum -a 256 -c SHA256SUMS)
```

For each subsequent release, supply the last published manifest.

```sh
npm run release -- --id "$(git rev-parse HEAD)" \
  --baseline /path/to/previous/release-manifest.json \
  --output /path/to/new/release-directory
```

The output contains the complete feed in `catalog-<id>.tar.gz`, a standalone
`apps/<id>/<version>.tar.gz` per app, `release-manifest.json`, and
`SHA256SUMS`. From that directory, verify the checksums with
`shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS`.

Each archive contains a usable `index.json` and every file it references.
For a custom catalog, extract the complete archive or use a standalone
archive as a separate feed for one integration.

An index with categories uses format 2. Plain indexes and single-integration
archives use format 1. Both contain the same app files. If you add categories
to a published feed, serve it at a new URL until all readers support format 2.
Changing the order or categories alone leaves installed app versions intact.

Retain the prior artifacts and use the manifest as the next release's baseline.

## Pair a release with Runtap

The host and catalog ship independently. Run the [browser and MCP checks](../journeys/README.md)
against the intended host revision before changing its bundled catalog.
Take the whole-feed archive's SHA-256 and filename from `SHA256SUMS` and
put that single line in the host's `deploy/catalog.lock`. Supply that exact
archive to both package builders as described in Runtap's `DEVELOPMENT.md`.
Keep the archive available to everyone building the release.

## Refresh the authoring SDK

Set `RUNTAP_SOURCE` to the absolute path of a clean Runtap checkout.
From the catalog root, package its TypeScript SDK and record the local
archive and integrity hash with npm.

```sh
sdk=$(npm pack "$RUNTAP_SOURCE/sdk" --pack-destination vendor --silent)
npm install --save-dev --ignore-scripts "./vendor/$sdk"
npm ci
npm run check
npm test
```

Review the archive and npm lockfile together. Keep only the referenced
SDK in `vendor/`. New integrations use that same pin. Run the browser
checks again before shipping a change to the SDK.

## Update one integration

To update selected integrations while preserving the other entries in a hosted feed, extract the previous whole-feed archive and point the builder to its index and manifest. This uses the exact released binaries for the unselected entries and verifies their checksums.

```sh
node scripts/build.mjs --output /path/to/staged-feed \
  --merge-from /path/to/previous/index.json \
  --baseline /path/to/previous/release-manifest.json github
```

A plain `npm run build -- github` instead prepares a single-app feed under `selection/`. Keep its index with that selection. To remove an app from a feed, prepare a full snapshot without it and carry the previous release manifest forward.

For a custom catalog, serve release files from a public HTTPS origin. Give
installers a direct `index.json` URL without a query string. Upload immutable app
files before replacing the feed index so every visible index references
available bytes. Keep files under their integration, version, and SHA-256
paths and retain earlier versions. Publish the release manifest with the new
index so future releases can enforce the same version history.
