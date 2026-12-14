# Catalog journeys

These journeys build a temporary catalog with the same publisher used for releases. The Runtap daemon installs Gmail from a local catalog and the other integrations from a custom HTTPS feed. Chromium installs GitHub from the dashboard, completes the fixture OAuth callbacks, and reviews every sensitive action. The official MCP TypeScript client discovers and calls the installed tools. The scheduled report runs in Runtap's scheduler and passes the Sheets result to the Slack approval step.

| Journey | Verified outcome |
| --- | --- |
| Workspace sign-in | Two members see the Gmail logo and task names on mobile and desktop. They can request setup for private draft access and connect their own inboxes without entering provider settings. |
| GitHub → Gmail and Slack | The same read-only MCP program finds each member’s private GitHub issue and matching mail thread, then resolves the team’s shared Slack channel. The public GitHub lookup sends no credentials. |
| GitHub Actions triage | MCP reads a pull request's commit, finds the corresponding Actions run and reports the failed job URL and step. |
| GitHub → Linear → Slack | The Linear issue links to the original GitHub issue. Slack receives the resulting Linear identifier after approval. |
| Calendar → Gmail → Notion | Calendar provides the meeting details. Gmail creates and sends a reviewed draft. Notion records the sent message ID. |
| Sentry → GitHub → Linear | GitHub receives the original Sentry incident link. Linear receives the GitHub issue link after approval. |
| Scheduled Sheets → Slack | A scheduled workflow formats a report from Sheets. The reviewer sees the computed Slack message. Slack receives that same text after approval. |

The fixture issues short-lived OAuth test credentials and checks PKCE, Notion token headers, and scope isolation. Calendar, Gmail and Sheets share one saved identity with four grants. Gmail read access still works after compose access is added. A Microsoft 365 fixture also authorizes separate read and send grants and verifies that the approved recipients and revised message reach Microsoft Graph. The provider interactions are deterministic fixture calls.

## Run the browser and MCP checks

These commands use an Apple silicon Mac. Set `RUNTAP_SOURCE` to the absolute
path of a clean Runtap checkout at the revision you want to test. Follow
its `DEVELOPMENT.md` for Rust and Node.js. Install Python 3, `tar` and OpenSSL
3. Check `openssl version` in the same shell.

Start in the catalog checkout. Build the host's library test executable,
which contains the loopback HTTPS fixture, and stage the pinned app runner.

```sh
proof=$(mktemp -d)
(
  set -e
  cd "$RUNTAP_SOURCE"
  node deploy/runner.mjs macos-arm64 "$proof/runner"
  cargo test --locked --lib --no-run --message-format=json > "$proof/build.jsonl"
)
export RUNTAP_FIXTURE_BIN
RUNTAP_FIXTURE_BIN=$(python3 -c '
import json, sys
print(next(row["executable"] for row in map(json.loads, sys.stdin) if row.get("executable")))
' < "$proof/build.jsonl")
test -x "$RUNTAP_FIXTURE_BIN"
export RUNTAP_RUNNER_ASSETS="$proof/runner"
npm ci
npx playwright install --only-shell chromium
```

Run the release checks in that shell. For a focused run, use
`node --test journeys/catalog.test.mjs` or `node --test journeys/ecosystem.test.mjs`.

```sh
export RUNTAP_EVIDENCE="$(mktemp -d)"
export RUNTAP_CONTRACT_LOG="$RUNTAP_EVIDENCE/contracts"
npm run verify
node scripts/matrix.mjs "$RUNTAP_EVIDENCE" > "$RUNTAP_EVIDENCE/matrix.md"
diff -u docs/matrix.md "$RUNTAP_EVIDENCE/matrix.md"
```

Review any differences before updating `docs/matrix.md`. Screenshots, inspected
manifests and fixture receipts stay in `RUNTAP_EVIDENCE`. Use a fresh evidence
directory for each build.

## Optional live GitHub check

Supply the installed Runtap launcher. The test starts its own temporary
profile, reads a public GitHub repository and saves the result in Ledger.
It denies Slack delivery before dispatch.

```sh
RUNTAP_TRACE_PROOF=1 RUNTAP_COMPOSITION_PROOF=1 RUNTAP_JOB_PROOF=1 \
RUNTAP_SLACK_APPROVAL_PROOF=1 node journeys/repository-handoff.mjs "$HOME/.local/bin/runtap"
```
