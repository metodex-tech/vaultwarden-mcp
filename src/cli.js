#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  CLIENTS, DATA_DIR_PLACEHOLDER, DEFAULT_DATA_DIR, DEFAULT_IMAGE, isSourceCheckout, LAUNCH_MODES, launchSpec,
  PACKAGE_ROOT, powershellCommand, PUBLISHED_IMAGE, renderClientConfig, selfCommand,
} from "./client-config.js";
import { ConfigError, loadConfig, VERSION } from "./config.js";
import { describeFatalError } from "./fatal-error.js";
import { bwCommand } from "./bw-resolve.js";
import { runCli } from "./vault.js";

const FROM_SOURCE = isSourceCheckout();
const DEFAULT_LAUNCH = FROM_SOURCE ? "node" : "npx";
const SELF = selfCommand({ fromSource: FROM_SOURCE });
const DOCS = "https://github.com/metodex-tech/vaultwarden-mcp/blob/main/docs";

const HELP = `vaultwarden-mcp ${VERSION} — MCP server for Vaultwarden/Bitwarden with policy-gated secret access

Usage:
  vaultwarden-mcp [serve]                 Run the MCP server over stdio (default)
  vaultwarden-mcp serve --http            Run the Streamable HTTP server (VW_HTTP_HOST/VW_HTTP_PORT)
  vaultwarden-mcp init [--data-dir DIR]   Prepare a local data dir and print the login/unlock steps
  vaultwarden-mcp config <client> [options]
                                          Print a ready-to-paste config snippet
  vaultwarden-mcp --version | help

config clients: ${CLIENTS.join(", ")}
config options:
  --launch <${LAUNCH_MODES.join("|")}>
                       How the client starts/reaches the server (default: ${DEFAULT_LAUNCH};
                       node = this source checkout, npx = published npm package)
  --repo DIR           Source checkout for --launch node (default: ${PACKAGE_ROOT})
  --data-dir DIR       Data dir used by init, for node/npx/docker launch (default: ${DATA_DIR_PLACEHOLDER} placeholder to replace)
  --image IMAGE        Docker image (default: ${DEFAULT_IMAGE}, built locally; published: ${PUBLISHED_IMAGE})
  --ssh-target TARGET  user@host for --launch ssh (server uses an authorized_keys forced command)
  --url URL            MCP endpoint for --launch http, e.g. https://vault-mcp.example.com/mcp
  --auth <token|oauth> HTTP auth: static bearer token header, or let the client do OAuth (default: token)
  --name NAME          Server name in the client config (default: vaultwarden)

Configuration is via environment variables; see https://github.com/metodex-tech/vaultwarden-mcp/blob/main/docs/configuration.md
`;

const STARTER_POLICY = {
  $comment: "Default deny. Add items by id (see list_item_metadata). See docs/policy.md.",
  approval: { get_secret: "never", use_secret: "never" },
  items: {},
};

async function commandInit(argv) {
  const { values } = parseArgs({ args: argv, options: { "data-dir": { type: "string" } } });
  const dataDir = values["data-dir"] ?? DEFAULT_DATA_DIR;
  const out = (line = "") => process.stdout.write(`${line}\n`);

  mkdirSync(join(dataDir, "bw"), { recursive: true, mode: 0o700 });
  const policyPath = join(dataDir, "policy.json");
  if (existsSync(policyPath)) {
    out(`✓ Policy exists: ${policyPath}`);
  } else {
    writeFileSync(policyPath, `${JSON.stringify(STARTER_POLICY, null, 2)}\n`, { mode: 0o600 });
    out(`✓ Wrote starter policy (deny-all): ${policyPath}`);
  }

  const windows = process.platform === "win32";
  const npm = windows ? "npm.cmd" : "npm";
  const env = { ...process.env, BITWARDENCLI_APPDATA_DIR: join(dataDir, "bw") };
  const executable = process.env.BW_CLI_PATH || "bw";
  let bwStatus;
  let bwFound = false;
  try {
    const { path } = bwCommand(executable, env);
    const version = await runCli(["--version"], { executable, env, timeoutMs: 20_000 });
    bwFound = true;
    out(`✓ Bitwarden CLI ${version.trim()} (${path})`);
    const raw = await runCli(["status"], { executable, env, timeoutMs: 20_000 });
    bwStatus = JSON.parse(raw)?.status;
  } catch (error) {
    if (bwFound) {
      out(`✗ bw status failed: ${error.message}`);
    } else {
      out(`✗ Bitwarden CLI (${executable}) not found or failed to start. Install it: ${npm} install -g @bitwarden/cli  (or use the Docker image)`);
      if (error?.message) out(`  ${error.message}`);
    }
  }
  if (bwStatus) out(`✓ Vault status: ${bwStatus}`);

  const sessionFile = join(dataDir, "session");
  const bw = windows ? powershellCommand("bw") : "bw";
  const prefix = windows
    ? `$env:BITWARDENCLI_APPDATA_DIR="${join(dataDir, "bw")}"; `
    : `BITWARDENCLI_APPDATA_DIR="${join(dataDir, "bw")}" `;
  out();
  out(windows
    ? "Next steps (PowerShell, all in this same window; these commands do not work in cmd.exe):"
    : "Next steps (all in this same terminal window):");
  if (bwStatus !== "unlocked" && bwStatus !== "locked") {
    out(`  1. Point bw at your server:   ${prefix}${bw} config server https://vault.example.com`);
    out("                                (Bitwarden cloud: https://vault.bitwarden.com or https://vault.bitwarden.eu)");
    out(`     Check it:                  ${prefix}${bw} status   ("serverUrl" must be your server; null means bitwarden.com)`);
    out(`  2. Log in with an API key:    ${prefix}${bw} login --apikey   (key: only in the web vault in a browser, not the extension: Settings → Security → Keys → View API key)`);
    out(`     No account yet? See ${DOCS}/getting-started-from-scratch.md`);
  }
  if (windows) {
    // Windows PowerShell 5.1 `>` writes UTF-16; write plain ASCII instead (the server also tolerates BOMs).
    out(`  3. Unlock and store session:  ${prefix}${bw} unlock --raw | Set-Content -NoNewline -Encoding ascii "${sessionFile}"`);
  } else {
    out(`  3. Unlock and store session:  ${prefix}${bw} unlock --raw > "${sessionFile}"`);
    out(`                                chmod 600 "${sessionFile}"`);
  }
  out(`  4. Allow items in ${policyPath} (see ${DOCS}/policy.md).`);
  out("     Item ids: ask the agent to call list_item_metadata (works with the deny-all policy), or run");
  const readSession = windows ? `(Get-Content "${sessionFile}")` : `"$(cat "${sessionFile}")"`;
  out(`       ${prefix}${bw} list items --search <name> --session ${readSession}   (each item's "id" field)`);
  out("     or open the item in the web vault: the URL contains itemId=<id>.");
  out(`  5. Print a client config:     ${SELF} config copilot --data-dir "${dataDir}"   (or claude-desktop, cursor, vscode, ...)`);
}

function commandConfig(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      launch: { type: "string", default: DEFAULT_LAUNCH },
      repo: { type: "string" },
      "data-dir": { type: "string" },
      image: { type: "string" },
      "ssh-target": { type: "string" },
      url: { type: "string" },
      auth: { type: "string", default: "token" },
      name: { type: "string", default: "vaultwarden" },
    },
  });
  const client = positionals[0];
  if (!client) throw new ConfigError(`Choose a client: ${CLIENTS.join(", ")}`);
  if (!["token", "oauth"].includes(values.auth)) throw new ConfigError("--auth must be token or oauth.");
  const spec = launchSpec({
    launch: values.launch,
    dataDir: values["data-dir"] ?? DATA_DIR_PLACEHOLDER,
    image: values.image ?? DEFAULT_IMAGE,
    repo: values.repo ? resolve(values.repo) : PACKAGE_ROOT,
    sshTarget: values["ssh-target"],
    url: values.url,
    auth: values.auth,
  });
  const result = renderClientConfig(client, spec, { name: values.name });
  process.stderr.write(`# ${result.client}: ${result.location}\n`);
  if (result.text.includes(DATA_DIR_PLACEHOLDER)) {
    process.stderr.write(`# Replace ${DATA_DIR_PLACEHOLDER} with the data dir created by init on the client machine (default ~/.config/vaultwarden-mcp), or pass --data-dir.\n`);
  }
  process.stdout.write(`${result.text}\n`);
}

async function commandServe(argv) {
  const { values } = parseArgs({ args: argv, options: { http: { type: "boolean", default: false } } });
  const config = loadConfig();
  if (values.http || process.env.VW_TRANSPORT === "http") {
    const { startHttp } = await import("./http.js");
    const handle = await startHttp(config);
    const stop = () => handle.close().finally(() => process.exit(0));
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } else {
    const { startStdio } = await import("./stdio.js");
    await startStdio(config);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case "serve":
      return commandServe(rest);
    case "init":
      return commandInit(rest);
    case "config":
      return commandConfig(rest);
    case "--version":
    case "-v":
    case "version":
      process.stdout.write(`${VERSION}\n`);
      return undefined;
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      return undefined;
    default:
      if (command.startsWith("--")) return commandServe(argv);
      throw new ConfigError(`Unknown command "${command}". Run: vaultwarden-mcp help`);
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(`vaultwarden-mcp: ${describeFatalError(error)}\n`);
  if (process.env.VW_DEBUG && error?.stack) process.stderr.write(`${error.stack}\n`);
  process.exit(1);
}

