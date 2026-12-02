import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../src/server.js", import.meta.url));
const toolName = process.argv[2] || "vault_status";
const allowedTools = new Set(["vault_status", "list_item_metadata"]);

if (!allowedTools.has(toolName)) {
  process.stderr.write("Choose vault_status or list_item_metadata.\n");
  process.exit(2);
}

const child = spawn(process.execPath, [serverPath], {
  env: process.env,
  stdio: ["pipe", "pipe", "ignore"],
  windowsHide: true,
});
let buffer = "";
const messages = [];
const waiters = [];

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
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

function request(id, method, params = {}) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  if (messages.length) return Promise.resolve(messages.shift());
  return new Promise((resolve) => waiters.push(resolve));
}

try {
  const initialized = await request(1, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "local-smoke-test", version: "1.0.0" },
  });
  if (initialized.error || initialized.result?.serverInfo?.name !== "vaultwarden-readonly") {
    throw new Error("MCP server initialization failed.");
  }

  child.stdin.write(`${JSON.stringify({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  })}\n`);
  const result = await request(2, "tools/call", {
    name: toolName,
    arguments: {},
  });

  if (result.error || result.result?.isError) {
    const safeMessage = result.result?.content?.find((item) => item.type === "text")?.text;
    throw new Error(safeMessage || "MCP tool call failed.");
  }

  for (const item of result.result?.content ?? []) {
    if (item.type === "text") process.stdout.write(`${item.text}\n`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
} finally {
  child.kill();
}
