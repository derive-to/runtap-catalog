# Catalog journeys

These journeys build a temporary catalog with the same publisher used for releases. The Runtap daemon loads and installs applications from that catalog over TLS. Chromium installs GitHub from the dashboard, completes the fixture OAuth callbacks, and reviews every sensitive action. The official MCP TypeScript client discovers and calls the installed tools. The scheduled report runs in Runtap's scheduler and passes the Sheets result to the Slack approval step.

| Journey | Verified outcome |
| --- | --- |
| GitHub Actions triage | MCP reads a pull request's commit, finds the corresponding Actions run and reports the failed job URL and step. |
| GitHub → Linear → Slack | The Linear issue links to the original GitHub issue. Slack receives the resulting Linear identifier after approval. |
| Calendar → Gmail → Notion | Calendar provides the meeting details. Gmail creates and sends a reviewed draft. Notion records the sent message ID. |
| Sentry → GitHub → Linear | GitHub receives the original Sentry incident link. Linear receives the GitHub issue link after approval. |
| Scheduled Sheets → Slack | A scheduled workflow formats a report from Sheets. The reviewer sees the computed Slack message. Slack receives that same text after approval. |

The fixture issues short-lived OAuth test credentials and checks PKCE, Notion token headers, and scope isolation. Calendar, Gmail and Sheets share one saved identity with four grants. Gmail read access still works after compose access is added. A Microsoft 365 fixture also authorizes separate read and send grants and verifies that the approved recipients and revised message reach Microsoft Graph. The provider interactions are deterministic fixture calls.

## Run locally

Build the fixture executable from the Runtap checkout and use the exact binary path printed by Cargo. The executable starts an ordinary daemon with a test-only loopback HTTPS map.

```sh
cargo test --locked --lib --no-run
```

From the catalog checkout, install its dependencies and use Node 24, OpenSSL and Chromium. Set the runner asset directory to an approved runtime package. Set a Chromium path if the default Playwright browser is unavailable.

```sh
npm ci
RUNTAP_FIXTURE_BIN=/path/to/runtap-test-executable \
RUNTAP_RUNNER_ASSETS=/path/to/runtap/libexec/runner \
RUNTAP_BROWSER_EXECUTABLE=/path/to/chromium \
node --test journeys/ecosystem.test.mjs
```

## Release verification

Set the same environment variables as above and use a newly built fixture
executable. Use a fresh output directory so evidence cannot leak across runs.

```sh
export RUNTAP_EVIDENCE="$(mktemp -d)"
export RUNTAP_CONTRACT_LOG="$RUNTAP_EVIDENCE/contracts"
npm run verify && node scripts/matrix.mjs "$RUNTAP_EVIDENCE" > docs/matrix.md
```

For the packaged CLI, use a temporary profile with live read access to public
GitHub. The Slack delivery is denied before dispatch.

```sh
RUNTAP_TRACE_PROOF=1 RUNTAP_COMPOSITION_PROOF=1 RUNTAP_JOB_PROOF=1 \
RUNTAP_SLACK_APPROVAL_PROOF=1 node journeys/repository-handoff.mjs /path/to/runtap
```
