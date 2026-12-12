# Catalog releases

Each integration's `integration.json` declares its release version. Increase that version whenever the published app bytes or any integration metadata changes. That includes changes to a shared helper when the change affects the emitted bundle. CI rebuilds the comparison commit using its own locked dependencies and checks the result before assembling archives. Changes limited to tests or source formatting may keep the existing version when their artifacts are identical.

The CI workflow runs on pull requests, pushes to `main`, and manual requests with an explicit comparison commit. It verifies checksums and attaches artifacts to the workflow run. Set the repository variable `CATALOG_RELEASE_MANIFEST_URL` to the last published release manifest over HTTPS before distributing a release. This also reserves historical versions after an app leaves the feed. Keep that manifest updated with each published whole-feed release. CI uses both the branch and published histories when available.

## Prepare an archive

Use Node.js 24, npm, and `tar`. For release preparation, use the manifest from
your previous published release. On the first release, use `--initial` in
place of `--baseline` and its path. Choose a fresh output directory.

```sh
npm ci
npm run check
npm test
npm run release -- --id "$(git rev-parse HEAD)" \
  --baseline /path/to/previous/release-manifest.json \
  --output /path/to/new/release-directory
```

The output contains the complete feed in `catalog-<id>.tar.gz`, a standalone
`apps/<id>/<version>.tar.gz` per app, `release-manifest.json`, and
`SHA256SUMS`. From that directory, verify the checksums with
`shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS`.

Each archive contains a usable `index.json` and every file it references.
Extract the complete archive to stage a release for the Runtap package or a
custom catalog. A standalone archive can be served as a separate feed for
one app.

The manifest records the latest checked release and metadata for each app, including entries removed from the current feed. Use it as the baseline for the next release and retain the prior artifacts.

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
