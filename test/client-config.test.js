import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLIENTS, DATA_DIR_PLACEHOLDER, launchSpec, powershellCommand, renderClientConfig, selfCommand,
} from "../src/client-config.js";

test("selfCommand matches how the CLI was started", () => {
  assert.match(selfCommand({ fromSource: true }), /^node ".*cli\.js"$/);
  assert.equal(selfCommand({ fromSource: false, env: { npm_command: "exec" }, windows: false }), "npx -y @metodex/vaultwarden-mcp");
  assert.equal(selfCommand({ fromSource: false, env: { npm_command: "exec" }, windows: true }), "npx.cmd -y @metodex/vaultwarden-mcp");
  assert.equal(selfCommand({ fromSource: false, env: {} }), "vaultwarden-mcp");
});

test("every client renders stdio and http configs", () => {
  const stdio = launchSpec({ launch: "npx", dataDir: "/data" });
  assert.deepEqual(stdio.args, ["-y", "@metodex/vaultwarden-mcp", "serve"]);
  const http = launchSpec({ launch: "http", url: "https://vault-mcp.example.com/mcp" });
  for (const client of CLIENTS) {
    for (const spec of [stdio, http]) {
      const { text, format } = renderClientConfig(client, spec);
      assert.ok(text.length > 0);
      if (format === "json") JSON.parse(text);
    }
  }
});

test("client-specific shapes", () => {
  const ssh = launchSpec({ launch: "ssh", sshTarget: "mcp@vault.example.com" });
  const copilot = JSON.parse(renderClientConfig("copilot", ssh).text).mcpServers.vaultwarden;
  assert.deepEqual(copilot, { type: "local", command: "ssh", args: ["-T", "-o", "BatchMode=yes", "mcp@vault.example.com"], tools: ["*"] });

  const http = launchSpec({ launch: "http", url: "https://vault-mcp.example.com/mcp" });
  const vscode = JSON.parse(renderClientConfig("vscode", http).text).servers.vaultwarden;
  assert.equal(vscode.type, "http");
  assert.equal(vscode.headers.Authorization, "Bearer <VW_HTTP_TOKEN>");

  const oauth = launchSpec({ launch: "http", url: "https://vault-mcp.example.com/mcp", auth: "oauth" });
  const desktop = JSON.parse(renderClientConfig("claude-desktop", oauth).text).mcpServers.vaultwarden;
  assert.deepEqual(desktop.args, ["-y", "mcp-remote", "https://vault-mcp.example.com/mcp"]);

  assert.match(renderClientConfig("codex", http).text, /bearer_token_env_var = "VW_HTTP_TOKEN"/);
});

test("missing launch parameters and unknown clients are errors", () => {
  assert.throws(() => launchSpec({ launch: "ssh" }), /--ssh-target/);
  assert.throws(() => launchSpec({ launch: "http" }), /--url/);
  assert.throws(() => renderClientConfig("nope", launchSpec()), /Unknown client/);
});

test("node launch runs the CLI from a source checkout without npm", () => {
  const spec = launchSpec({ launch: "node", repo: join("/opt", "vaultwarden-mcp"), dataDir: "/data" });
  assert.equal(spec.command, "node");
  assert.deepEqual(spec.args, [join("/opt", "vaultwarden-mcp", "src", "cli.js"), "serve"]);
  assert.equal(spec.env.VW_SESSION_FILE, join("/data", "session"));
  assert.ok(existsSync(launchSpec({ launch: "node" }).args[0]), "default repo is this checkout");
});

test("default data dir is a portable placeholder, not the local HOME", () => {
  const npx = launchSpec();
  assert.equal(npx.env.VW_POLICY, `${DATA_DIR_PLACEHOLDER}/policy.json`);
  assert.equal(npx.env.BITWARDENCLI_APPDATA_DIR, `${DATA_DIR_PLACEHOLDER}/bw`);
  const docker = launchSpec({ launch: "docker" });
  assert.ok(docker.args.includes(`${DATA_DIR_PLACEHOLDER}:/data`));
  for (const spec of [npx, docker]) {
    assert.ok(!renderClientConfig("claude-desktop", spec).text.includes(homedir()));
  }
});

test("powershellCommand uses the .cmd shim when an npm .ps1 shim is on PATH", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vw-ps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(powershellCommand("bw", `C:\\nowhere;${dir}`), "bw");
  writeFileSync(join(dir, "bw.ps1"), "");
  assert.equal(powershellCommand("bw", `C:\\nowhere;${dir}`), "bw.cmd");
});