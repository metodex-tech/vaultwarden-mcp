import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const serverPath = fileURLToPath(new URL("../src/server.js", import.meta.url));
const mockCliPath = fileURLToPath(new URL("../fixtures/mock-bw.js", import.meta.url));
const allowedId = "11111111-2222-3333-4444-555555555555";
const allowlistPath = join(mkdtempSync(join(tmpdir(), "vw-mcp-")), "allowlist.json");
writeFileSync(allowlistPath, JSON.stringify({ items: { [allowedId]: ["password"] } }));

function createMessageReader(stream) {
  let buffer = "";
  const messages = [];
  const waiters = [];

  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line) {
        const message = JSON.parse(line);
        const waiter = waiters.shift();
        if (waiter) waiter(message);
        else messages.push(message);
      }
      newline = buffer.indexOf("\n");
    }
  });

  return {
    next() {
      if (messages.length) return Promise.resolve(messages.shift());
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

test("stdio MCP exposes status, metadata, and allowlisted secret tools", async (t) => {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, BW_CLI_PATH: mockCliPath, VW_ALLOWLIST: allowlistPath },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  t.after(() => child.kill());
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const reader = createMessageReader(child.stdout);
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = async (id, method, params = {}) => {
    send({ jsonrpc: "2.0", id, method, params });
    const response = await reader.next();
    assert.equal(response.id, id);
    assert.equal(response.error, undefined);
    return response.result;
  };

  const initialized = await request(1, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "local-test", version: "1.0.0" },
  });
  assert.equal(initialized.serverInfo.name, "vaultwarden-mcp");
  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  const tools = await request(2, "tools/list");
  assert.deepEqual(tools.tools.map((tool) => tool.name).sort(), [
    "describe_item_access",
    "get_secret",
    "list_item_metadata",
    "use_secret",
    "vault_status",
  ]);

  const status = await request(3, "tools/call", {
    name: "vault_status",
    arguments: {},
  });
  assert.equal(status.content[0].text, '{"status":"unlocked"}');

  const metadata = await request(4, "tools/call", {
    name: "list_item_metadata",
    arguments: {},
  });
  assert.equal(metadata.content[0].text, '[{"id":"test-id","name":"Test item","type":"login"}]');

  const granted = await request(5, "tools/call", {
    name: "get_secret",
    arguments: { id: allowedId, field: "password" },
  });
  assert.equal(granted.isError, undefined);
  assert.equal(JSON.parse(granted.content[0].text).value, "mock-password");

  const denied = await request(6, "tools/call", {
    name: "get_secret",
    arguments: { id: allowedId, field: "notes" },
  });
  assert.equal(denied.isError, true);
  assert.doesNotMatch(denied.content[0].text, /hidden-note/);

  const access = await request(7, "tools/call", {
    name: "describe_item_access",
    arguments: { id: allowedId, field: "password" },
  });
  assert.equal(JSON.parse(access.content[0].text).read.allowed, true);
  assert.equal(JSON.parse(access.content[0].text).use.configured, false);
  assert.doesNotMatch(access.content[0].text, /mock-password|hidden-note/);

  child.stdin.end();
  await new Promise((resolve) => child.on("close", resolve));
  const auditLines = stderr.trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(auditLines.map(({ field, result }) => [field, result]), [
    ["password", "granted"],
    ["notes", "denied"],
    ["password", "described"],
  ]);
  assert.doesNotMatch(stderr, /mock-password|hidden-note/);
});

