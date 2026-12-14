import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";
import { once } from "node:events";

export const feed = "https://catalog.runtap.test/index.json";
const defaultHosts = [
  "catalog.runtap.test", "accounts.google.com", "oauth2.googleapis.com",
  "openidconnect.googleapis.com", "www.googleapis.com", "gmail.googleapis.com",
  "sheets.googleapis.com", "api.notion.com", "api.github.com", "linear.app",
  "api.linear.app", "slack.com", "sentry.io", "login.microsoftonline.com", "graph.microsoft.com",
];
const pullRequestHead = "0123456789abcdef0123456789abcdef01234567";
const assignments = {
  marin: { repo: "acme/billing", number: 31, title: "Repair invoice export" },
  drew: { repo: "acme/maps", number: 64, title: "Restore missing annotations" },
};

async function certificate(directory, hosts) {
  const ca = join(directory, "ca.pem");
  const openssl = args => execFileSync("openssl", args, { cwd: directory, stdio: ["ignore", "ignore", "pipe"] });
  openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=Runtap journey local CA", "-keyout", "ca.key", "-out", ca]);
  openssl(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=catalog.runtap.test",
    "-keyout", "server.key", "-out", "server.csr"]);
  await writeFile(join(directory, "server.ext"), "subjectAltName=" + hosts.map(host => "DNS:" + host).join(",") + "\nextendedKeyUsage=serverAuth\n");
  openssl(["x509", "-req", "-in", "server.csr", "-CA", ca, "-CAkey", "ca.key",
    "-CAcreateserial", "-out", "server.pem", "-days", "1", "-extfile", "server.ext"]);
  return ca;
}

export async function providers(directory, catalog, extra = {}) {
  const hosts = [...new Set([...defaultHosts, ...Object.keys(extra)])];
  const ca = await certificate(directory, hosts);
  const codes = new Map();
  const grants = new Map();
  const writes = [];
  const problems = [];
  const authorizationPaths = new Set([
    "accounts.google.com/o/oauth2/v2/auth", "api.notion.com/v1/oauth/authorize",
    "linear.app/oauth/authorize", "slack.com/oauth/v2/authorize",
    "login.microsoftonline.com/common/oauth2/v2.0/authorize",
  ]);
  const tokenHosts = new Map([
    ["oauth2.googleapis.com/token", "google"], ["api.notion.com/v1/oauth/token", "notion"],
    ["api.linear.app/oauth/token", "linear"], ["slack.com/api/oauth.v2.access", "slack"],
    ["login.microsoftonline.com/common/oauth2/v2.0/token", "microsoft"],
  ]);
  const providerByAuthorization = new Map([
    ["accounts.google.com", "google"], ["api.notion.com", "notion"], ["linear.app", "linear"], ["slack.com", "slack"],
    ["login.microsoftonline.com", "microsoft"],
  ]);

  function authorize(address, user = "team") {
    const url = new URL(address);
    assert.ok(authorizationPaths.has(url.hostname + url.pathname), "Unexpected provider authorization endpoint");
    const clientId = url.searchParams.get("client_id");
    const species = providerByAuthorization.get(url.hostname);
    assert.equal(clientId, "journey-" + species);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    if (species === "google") {
      assert.equal(url.searchParams.get("access_type"), "offline");
      assert.equal(url.searchParams.get("include_granted_scopes"), null);
      assert.ok(url.searchParams.get("scope").split(" ").includes("openid"));
    }
    const redirect = new URL(url.searchParams.get("redirect_uri"));
    assert.equal(redirect.hostname, "127.0.0.1");
    assert.ok(redirect.pathname.startsWith("/api/"));
    const code = randomUUID();
    codes.set(code, { species, user, scope: url.searchParams.get("scope"), challenge: url.searchParams.get("code_challenge") });
    redirect.searchParams.set("code", code);
    redirect.searchParams.set("state", url.searchParams.get("state"));
    return redirect.href;
  }

  function exchange(url, headers, raw) {
    const species = tokenHosts.get(url.hostname + url.pathname);
    if (!species) return;
    const input = headers["content-type"]?.includes("application/json") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    assert.equal(input.grant_type, "authorization_code");
    const grant = codes.get(input.code);
    assert.equal(grant?.species, species);
    codes.delete(input.code);
    assert.equal(createHash("sha256").update(input.code_verifier).digest("base64url"), grant.challenge);
    if (species === "notion") {
      assert.equal(headers.authorization, "Basic " + Buffer.from("journey-notion:fixture-secret").toString("base64"));
      assert.equal(headers["notion-version"], "2025-09-03");
    } else if (species === "slack" && grant.scope.includes("channels:read")) {
      assert.equal(headers.authorization, "Basic " + Buffer.from("journey-slack:fixture-secret").toString("base64"));
      assert.equal(input.client_secret, undefined);
    } else {
      assert.equal(input.client_id, "journey-" + species);
      assert.equal(input.client_secret, "fixture-secret");
    }
    if (species === "microsoft") {
      const scopes = grant.scope.split(" ");
      assert.ok(scopes.includes("offline_access"));
      grant.scope = scopes.filter(scope => scope !== "offline_access").join(" ");
      assert.equal(input.scope, grant.scope);
    }
    const access_token = `fixture-${species}-${randomUUID()}`;
    grants.set(access_token, grant);
    return { access_token, refresh_token: "unused-refresh-token", expires_in: 3600,
      ...(grant.scope ? { scope: grant.scope } : {}),
      ...(species === "slack" ? { token_type: "bot", ok: true, team: { id: "T123" } } : { token_type: "Bearer" }),
      ...(species === "notion" ? { bot_id: "fixture-notion-bot" } : {}),
    };
  }

  function dispatch(url, method, headers, raw) {
    const authorization = headers.authorization?.replace(/^Bearer /i, "");
    const grant = grants.get(authorization);
    const path = url.pathname;
    if (Object.hasOwn(extra, url.hostname)) return extra[url.hostname]({ url, method, headers, raw });
    const body = () => JSON.parse(raw);
    switch (url.hostname) {
      case "openidconnect.googleapis.com":
        assert.equal(grant?.species, "google");
        assert.equal(path, "/v1/userinfo");
        return { sub: grant.user + "-google-identity" };
      case "api.github.com": {
        if (path === "/repos/rust-lang/rust" && method === "GET") {
          assert.equal(headers.authorization, undefined);
          return { full_name: "rust-lang/rust", stargazers_count: 77, open_issues_count: 15 };
        }
        const member = Object.keys(assignments).find(name => authorization === "fixture-github-" + name);
        if (member) {
          const { repo, number, title } = assignments[member];
          assert.equal(method, "GET");
          if (path === "/user") return { login: member };
          if (path === "/user/repos") return [{ full_name: repo, private: true }];
          assert.equal(path, "/search/issues");
          assert.equal(url.searchParams.get("q"), "repo:" + repo + " is:issue is:open assignee:@me");
          return { items: [{ number, title, labels: [{ name: "ops" }], html_url: `https://github.com/${repo}/issues/${number}` }] };
        }
        assert.equal(authorization, "fixture-github");
        if (path === "/user") return { login: "sam" };
        if (path === "/repos/acme/app/pulls/12" && method === "GET") {
          return { number: 12, head: { sha: pullRequestHead } };
        }
        if (path === "/repos/acme/app/actions/runs" && method === "GET") {
          assert.equal(url.searchParams.get("head_sha"), pullRequestHead);
          return { workflow_runs: [{ id: 55, conclusion: "failure" }] };
        }
        if (path === "/repos/acme/app/actions/runs/55/jobs" && method === "GET") {
          return { jobs: [{
            name: "CI", conclusion: "failure", html_url: "https://github.com/acme/app/actions/runs/55/job/23",
            steps: [{ name: "Run tests", conclusion: "failure" }],
          }] };
        }
        if (path === "/repos/acme/app/issues/5") return {
          number: 5, title: "Export fails", html_url: "https://github.com/acme/app/issues/5",
        };
        if (path === "/repos/acme/app/issues" && method === "POST") {
          writes.push({ tool: "github.create_issue", ...body() });
          return { number: 6, title: body().title, html_url: "https://github.com/acme/app/issues/6" };
        }
        break;
      }
      case "api.linear.app":
        assert.equal(grant?.species, "linear");
        assert.equal(path, "/graphql");
        if (method === "GET") return { data: { viewer: { name: "Sam" } } };
        if (body().variables?.term === "throttled") {
          return Response.json({ errors:[{message:"private-diagnostic", extensions:{code:"RATELIMITED"}}] },
            {status:429, headers:{"Retry-After":"17"}});
        }
        if (body().variables?.term === "limited") {
          assert.equal(grant.scope,"read");
          return { errors:[{message:"private-diagnostic", extensions:{code:"RATELIMITED"}}] };
        }
        if (body().query.includes("mutation Create")) {
          assert.equal(grant.scope,"read,write");
          const input = body().variables.input;
          writes.push({ tool: "linear.create_issue", ...input });
          const identifier = input.description.includes("/issues/6") ? "ENG-6" : "ENG-5";
          return { data: { issueCreate: {
            success: true, issue: { id: identifier, identifier, url: "https://linear.app/acme/issue/" + identifier },
          } } };
        }
        break;
      case "slack.com":
        assert.equal(grant?.species, "slack");
        if (path === "/api/auth.test") return { ok: true, team: "Acme", user: "Updates" };
        if (path === "/api/conversations.list" && url.searchParams.get("cursor") === "invalid") {
          return { ok:false, error:"invalid_cursor", detail:"private-diagnostic" };
        }
        if (path === "/api/conversations.list" && url.searchParams.get("cursor") === "denied") {
          assert.ok(!grant.scope.includes("chat:write"));
          return { ok:false, error:"missing_scope", needed:"private-diagnostic" };
        }
        if (path === "/api/conversations.list") {
          assert.equal(grant.user, "team");
          assert.ok(grant.scope.includes("channels:read"));
          assert.ok(!grant.scope.includes("chat:write"));
          assert.ok(!url.searchParams.has("name"));
          if (url.searchParams.get("cursor") === "next=") {
            return { ok: true, channels: [{ id: "C123", name: "ops" }, { id: "C404", name: "devops" }] };
          }
          return { ok: true, channels: [{ id: "C111", name: "ops-alerts" }], response_metadata: { next_cursor: "next=" } };
        }
        if (path === "/api/chat.postMessage" && method === "POST") {
          assert.equal(grant.scope, "chat:write");
          writes.push({ tool: "slack.post_message", ...body() });
          return { ok: true, channel: body().channel, ts: "1766000000.001" };
        }
        break;
      case "sentry.io":
        assert.equal(authorization, "fixture-sentry");
        if (path === "/api/0/organizations/") return [{ slug: "acme" }];
        if (path === "/api/0/organizations/acme/issues/101/") return {
          id: "101", title: "Unexpected report timeout", permalink: "https://sentry.io/organizations/acme/issues/101/",
        };
        break;
      case "www.googleapis.com":
        assert.equal(grant?.species, "google");
        assert.deepEqual(grant.scope.split(" ").sort(), [
          "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
          "https://www.googleapis.com/auth/calendar.events.readonly",
          "https://www.googleapis.com/auth/calendar.freebusy", "openid",
        ]);
        assert.equal(path, "/calendar/v3/calendars/primary/events");
        return { items: [{ id: "planning-1", summary: "Planning review" }] };
      case "gmail.googleapis.com": {
        assert.equal(grant?.species, "google");
        const serviceScope = grant.scope.split(" ").filter(scope => scope !== "openid");
        if (path === "/gmail/v1/users/me/profile") {
          assert.deepEqual(serviceScope, ["https://www.googleapis.com/auth/gmail.readonly"]);
          return { emailAddress: grant.user + "@example.com", historyId: "mailbox-history" };
        }
        if (path === "/gmail/v1/users/me/messages" && method === "GET") {
          assert.deepEqual(serviceScope, ["https://www.googleapis.com/auth/gmail.readonly"]);
          assert.equal(url.searchParams.get("q"), `subject:"${assignments[grant.user].title}"`);
          return { messages: [{ id: "message-" + grant.user, threadId: "thread-" + grant.user }] };
        }
        assert.deepEqual(serviceScope, ["https://www.googleapis.com/auth/gmail.compose"]);
        if (path === "/gmail/v1/users/me/drafts" && method === "POST") {
          const mime = Buffer.from(body().message.raw, "base64url").toString();
          writes.push({ tool: "gmail.create_draft", mime });
          return { id: "draft-1", message: { id: "message-1" } };
        }
        if (path === "/gmail/v1/users/me/drafts/send" && method === "POST") {
          const { id, message } = body();
          const mime = Buffer.from(message.raw, "base64url").toString();
          writes.push({ tool: "gmail.send_draft", id, mime });
          return { id: "sent-1" };
        }
        break;
      }
      case "api.notion.com":
        assert.equal(grant?.species, "notion");
        assert.equal(headers["notion-version"], "2025-09-03");
        if (path === "/v1/pages" && method === "POST") {
          writes.push({ tool: "notion.create_page", ...body() });
          return { id: "page-1", url: "https://www.notion.so/page-1" };
        }
        break;
      case "graph.microsoft.com":
        assert.equal(grant?.species, "microsoft");
        if (path === "/v1.0/me") {
          if (url.searchParams.has("$select")) {
            assert.deepEqual(grant.scope.split(" ").sort(), ["Calendars.Read", "Files.Read", "Mail.Read", "User.Read"]);
          }
          return { id: "microsoft-identity", displayName: "Sam" };
        }
        if (path === "/v1.0/me/sendMail" && method === "POST") {
          assert.deepEqual(grant.scope.split(" ").sort(), ["Mail.Send", "User.Read"]);
          writes.push({ tool: "microsoft-365.send_message", ...body() });
          return new Response(null, { status: 202 });
        }
        break;
      case "sheets.googleapis.com":
        assert.equal(grant?.species, "google");
        assert.deepEqual(grant.scope.split(" ").sort(), ["https://www.googleapis.com/auth/spreadsheets.readonly", "openid"]);
        assert.equal(decodeURIComponent(path), "/v4/spreadsheets/metrics/values/Week!A1:B3");
        assert.equal(url.searchParams.get("valueRenderOption"), "FORMATTED_VALUE");
        return { range: "Week!A1:B3", values: [["Team", "Tickets"], ["Support", "12"], ["Engineering", "8"]] };
    }
    throw new Error("Unmapped provider operation " + method + " " + url.hostname + path);
  }

  const server = createServer({
    key: await readFile(join(directory, "server.key")), cert: await readFile(join(directory, "server.pem")),
  }, async (request, response) => {
    try {
      const url = new URL(request.url, "https://" + request.headers.host);
      if (url.hostname === "catalog.runtap.test") {
        assert.match(url.pathname, /^\/(?:index\.json|[a-z0-9-]+\/[0-9]+\.[0-9]+\.[0-9]+\/[a-f0-9]{64}\/app\.ts)$/);
        const body = await readFile(join(catalog, url.pathname.slice(1)));
        return response.writeHead(200, {
          "content-type": url.pathname.endsWith(".json") ? "application/json" : "text/plain",
          "content-length": body.length,
        }).end(body);
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const value = await (exchange(url, request.headers, raw) ?? dispatch(url, request.method, request.headers, raw));
      if (value instanceof Response) {
        return response.writeHead(value.status, Object.fromEntries(value.headers)).end(Buffer.from(await value.arrayBuffer()));
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    } catch (error) {
      problems.push(error);
      response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "Unexpected fixture request" }));
    }
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  return {
    ca, hosts, port: server.address().port, writes, problems, authorize,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
