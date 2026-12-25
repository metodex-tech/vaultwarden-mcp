import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";
import { startHttp, userDirName } from "../src/http.js";

const mockCliPath = fileURLToPath(new URL("../fixtures/mock-bw.js", import.meta.url));
const allowedId = "11111111-2222-3333-4444-555555555555";
const TOKEN = "test-token-0123456789abcdef0123456789";

function tempPolicy() {
  const path = join(mkdtempSync(join(tmpdir(), "vw-http-")), "policy.json");
  writeFileSync(path, JSON.stringify({ items: { [allowedId]: ["password"] } }));
  return path;
}

async function start(env, t) {
  const config = loadConfig({ BW_CLI_PATH: mockCliPath, VW_HTTP_PORT: "0", ...env });
  const handle = await startHttp(config, { log: () => {} });
  t.after(() => handle.close());
  return `http://127.0.0.1:${handle.port}`;
}

function parseResponse(text, contentType) {
  if (contentType.includes("text/event-stream")) {
    const data = text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim());
    return JSON.parse(data.at(-1));
  }
  return JSON.parse(text);
}

function client(base, token = TOKEN) {
  let sessionId;
  let nextId = 1;
  return {
    async rpc(method, params = {}, { notification = false } = {}) {
      const headers = {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(sessionId ? { "mcp-session-id": sessionId, "mcp-protocol-version": "2025-06-18" } : {}),
      };
      const body = notification ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: nextId++, method, params };
      const response = await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
      sessionId = response.headers.get("mcp-session-id") ?? sessionId;
      const text = await response.text();
      return { status: response.status, message: text ? parseResponse(text, response.headers.get("content-type") ?? "") : undefined };
    },
    get sessionId() { return sessionId; },
  };
}

const initParams = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "http-test", version: "1.0.0" } };

test("HTTP transport with token auth serves the vault tools", async (t) => {
  const base = await start({ VW_AUTH: "token", VW_HTTP_TOKEN: TOKEN, VW_POLICY: tempPolicy() }, t);

  const health = await fetch(`${base}/healthz`);
  assert.equal((await health.json()).status, "ok");

  const anonymous = await client(base, null).rpc("initialize", initParams);
  assert.equal(anonymous.status, 401);
  const wrong = await client(base, "x".repeat(40)).rpc("initialize", initParams);
  assert.equal(wrong.status, 401);

  const c = client(base);
  const init = await c.rpc("initialize", initParams);
  assert.equal(init.status, 200);
  assert.equal(init.message.result.serverInfo.name, "vaultwarden-mcp");
  assert.ok(c.sessionId);
  await c.rpc("notifications/initialized", {}, { notification: true });

  const tools = await c.rpc("tools/list");
  assert.deepEqual(tools.message.result.tools.map((tool) => tool.name).sort(), [
    "describe_item_access", "get_secret", "list_item_metadata", "use_secret", "vault_status",
  ]);
  const access = await c.rpc("tools/call", { name: "describe_item_access", arguments: { id: allowedId, field: "password" } });
  assert.equal(JSON.parse(access.message.result.content[0].text).read.allowed, true);
  assert.doesNotMatch(access.message.result.content[0].text, /mock-password/);
  const secret = await c.rpc("tools/call", { name: "get_secret", arguments: { id: allowedId, field: "password" } });
  assert.equal(JSON.parse(secret.message.result.content[0].text).value, "mock-password");
});

test("requests without a session must be initialize requests", async (t) => {
  const base = await start({ VW_AUTH: "token", VW_HTTP_TOKEN: TOKEN, VW_POLICY: tempPolicy() }, t);
  const result = await client(base).rpc("tools/list");
  assert.equal(result.status, 400);
});

test("multi-user mode rejects users without a provisioned directory", async (t) => {
  const usersDir = mkdtempSync(join(tmpdir(), "vw-users-"));
  const base = await start({ VW_AUTH: "token", VW_HTTP_TOKEN: TOKEN, VW_USERS_DIR: usersDir }, t);
  assert.equal((await client(base).rpc("initialize", initParams)).status, 403);

  mkdirSync(join(usersDir, userDirName("default")));
  assert.equal((await client(base).rpc("initialize", initParams)).status, 200);
});

test("unsafe configurations are refused", async () => {
  await assert.rejects(startHttp(loadConfig({ VW_AUTH: "none", VW_HTTP_HOST: "0.0.0.0", VW_HTTP_PORT: "0" }), { log: () => {} }), /loopback/);
  await assert.rejects(startHttp(loadConfig({ VW_AUTH: "token", VW_HTTP_TOKEN: "short", VW_HTTP_PORT: "0" }), { log: () => {} }), /at least/);
  assert.equal(userDirName("../../etc"), userDirName("../../etc"));
  assert.match(userDirName("../../etc"), /^u-[0-9a-f]{32}$/);
});
