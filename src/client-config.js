import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLIENTS = ["copilot", "claude-desktop", "claude-code", "cursor", "vscode", "codex", "generic"];
export const LAUNCH_MODES = ["node", "npx", "docker", "ssh", "http"];
// Built locally with `docker build -t vaultwarden-mcp:local .` (or `docker compose build`).
export const NPM_PACKAGE = "@metodex/vaultwarden-mcp";
export const DEFAULT_IMAGE = "vaultwarden-mcp:local";
export const PUBLISHED_IMAGE = "ghcr.io/metodex-tech/vaultwarden-mcp:latest";
/** Root of the package this code runs from (a git checkout when run from source). */
export const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");

/** True when running from a git checkout (`.git` is a dir, or a file in worktrees) rather than an npm install. */
export function isSourceCheckout(root = PACKAGE_ROOT) {
  return existsSync(join(root, ".git"));
}
/**
 * Name to type for an npm-installed command in Windows PowerShell. npm creates `<name>.ps1` next to
 * `<name>.cmd`; PowerShell prefers the .ps1, which the default execution policy (Restricted) blocks.
 */
export function powershellCommand(name, pathValue = process.env.PATH ?? "") {
  const dirs = pathValue.split(";").filter(Boolean);
  return dirs.some((dir) => existsSync(join(dir, `${name}.ps1`))) ? `${name}.cmd` : name;
}

/**
 * How to invoke this CLI again in printed hints: the source checkout via node, `npx -y <package>` when
 * started through npx (npm sets npm_command=exec), otherwise the globally installed `vaultwarden-mcp`.
 */
export function selfCommand({ fromSource = isSourceCheckout(), env = process.env, windows = process.platform === "win32" } = {}) {
  if (fromSource) return `node "${join(PACKAGE_ROOT, "src", "cli.js")}"`;
  if (env.npm_command === "exec") return `${windows ? "npx.cmd" : "npx"} -y ${NPM_PACKAGE}`;
  return "vaultwarden-mcp";
}
export const DEFAULT_DATA_DIR = join(homedir(), ".config", "vaultwarden-mcp");
export const DATA_DIR_PLACEHOLDER = "<DATA_DIR>";
const TOKEN_PLACEHOLDER = "<VW_HTTP_TOKEN>";

// Paths inside the placeholder stay portable ("/"); real paths use the local separator.
function dataPath(dataDir, name) {
  return dataDir === DATA_DIR_PLACEHOLDER ? `${dataDir}/${name}` : join(dataDir, name);
}

/**
 * Describe how a client starts/reaches the server, independent of client format.
 * Returns { kind: "stdio", command, args, env } or { kind: "http", url, headers }.
 */
export function launchSpec({
  launch = "npx", dataDir = DATA_DIR_PLACEHOLDER, image = DEFAULT_IMAGE, repo = PACKAGE_ROOT, sshTarget, url, auth = "token",
} = {}) {
  const localEnv = () => ({
    VW_POLICY: dataPath(dataDir, "policy.json"),
    VW_SESSION_FILE: dataPath(dataDir, "session"),
    BITWARDENCLI_APPDATA_DIR: dataPath(dataDir, "bw"),
  });
  switch (launch) {
    case "node":
      // From a source checkout: works before/without the npm package.
      return { kind: "stdio", command: "node", args: [join(repo, "src", "cli.js"), "serve"], env: localEnv() };
    case "npx":
      return { kind: "stdio", command: "npx", args: ["-y", NPM_PACKAGE, "serve"], env: localEnv() };
    case "docker":
      return {
        kind: "stdio",
        command: "docker",
        args: [
          "run", "-i", "--rm",
          "-v", `${dataDir}:/data`,
          "-e", "VW_POLICY=/data/policy.json",
          "-e", "VW_SESSION_FILE=/data/session",
          "-e", "BITWARDENCLI_APPDATA_DIR=/data/bw",
          image,
        ],
        env: {},
      };
    case "ssh":
      if (!sshTarget) throw new Error("--ssh-target is required for --launch ssh (e.g. mcp@vault.example.com).");
      // The server side pins the command with an authorized_keys forced command.
      return { kind: "stdio", command: "ssh", args: ["-T", "-o", "BatchMode=yes", sshTarget], env: {} };
    case "http": {
      if (!url) throw new Error("--url is required for --launch http (e.g. https://vault-mcp.example.com/mcp).");
      const headers = auth === "token" ? { Authorization: `Bearer ${TOKEN_PLACEHOLDER}` } : {};
      return { kind: "http", url, headers };
    }
    default:
      throw new Error(`Unknown launch mode "${launch}". Use one of: ${LAUNCH_MODES.join(", ")}.`);
  }
}

const nonEmpty = (obj) => (obj && Object.keys(obj).length ? obj : undefined);
const pretty = (value) => JSON.stringify(value, null, 2);
const shellQuote = (value) => (/^[A-Za-z0-9_./:@=,+-]+$/.test(value) ? value : `'${String(value).replace(/'/g, "'\\''")}'`);
const tomlString = (value) => JSON.stringify(value);

function stdioEntry(spec) {
  return { command: spec.command, args: spec.args, env: nonEmpty(spec.env) };
}

function mcpRemoteEntry(spec) {
  const args = ["-y", "mcp-remote", spec.url];
  for (const [name, value] of Object.entries(spec.headers)) args.push("--header", `${name}: ${value}`);
  return { command: "npx", args };
}

/** Render a ready-to-paste config snippet. Returns { client, location, format, text }. */
export function renderClientConfig(client, spec, { name = "vaultwarden" } = {}) {
  const http = spec.kind === "http";
  switch (client) {
    case "copilot": {
      const entry = http
        ? { type: "http", url: spec.url, headers: nonEmpty(spec.headers), tools: ["*"] }
        : { type: "local", ...stdioEntry(spec), tools: ["*"] };
      return { client, location: "~/.copilot/mcp-config.json", format: "json", text: pretty({ mcpServers: { [name]: entry } }) };
    }
    case "claude-desktop": {
      // Claude Desktop config only launches local processes; mcp-remote bridges to HTTP (and handles OAuth).
      const entry = http ? mcpRemoteEntry(spec) : stdioEntry(spec);
      return {
        client,
        location: "claude_desktop_config.json (Settings → Developer → Edit Config)",
        format: "json",
        text: pretty({ mcpServers: { [name]: entry } }),
      };
    }
    case "claude-code": {
      let text;
      if (http) {
        const headers = Object.entries(spec.headers).flatMap(([k, v]) => ["--header", shellQuote(`${k}: ${v}`)]);
        text = ["claude", "mcp", "add", "--transport", "http", name, shellQuote(spec.url), ...headers].join(" ");
      } else {
        const env = Object.entries(spec.env).flatMap(([k, v]) => ["-e", shellQuote(`${k}=${v}`)]);
        text = ["claude", "mcp", "add", name, ...env, "--", spec.command, ...spec.args.map(shellQuote)].join(" ");
      }
      return { client, location: "run in a terminal", format: "shell", text };
    }
    case "cursor": {
      const entry = http ? { url: spec.url, headers: nonEmpty(spec.headers) } : stdioEntry(spec);
      return { client, location: "~/.cursor/mcp.json or .cursor/mcp.json", format: "json", text: pretty({ mcpServers: { [name]: entry } }) };
    }
    case "vscode": {
      const entry = http
        ? { type: "http", url: spec.url, headers: nonEmpty(spec.headers) }
        : { type: "stdio", ...stdioEntry(spec) };
      return { client, location: ".vscode/mcp.json (or MCP: Open User Configuration)", format: "json", text: pretty({ servers: { [name]: entry } }) };
    }
    case "codex": {
      const lines = [`[mcp_servers.${name}]`];
      if (http) {
        lines.push(`url = ${tomlString(spec.url)}`);
        if (spec.headers.Authorization) lines.push(`bearer_token_env_var = "VW_HTTP_TOKEN"`);
      } else {
        lines.push(`command = ${tomlString(spec.command)}`);
        lines.push(`args = [${spec.args.map(tomlString).join(", ")}]`);
        if (nonEmpty(spec.env)) {
          lines.push("", `[mcp_servers.${name}.env]`);
          for (const [k, v] of Object.entries(spec.env)) lines.push(`${k} = ${tomlString(v)}`);
        }
      }
      return { client, location: "~/.codex/config.toml", format: "toml", text: lines.join("\n") };
    }
    case "generic": {
      const entry = http ? { type: "http", url: spec.url, headers: nonEmpty(spec.headers) } : { type: "stdio", ...stdioEntry(spec) };
      return { client, location: "any client using the common mcpServers format", format: "json", text: pretty({ mcpServers: { [name]: entry } }) };
    }
    default:
      throw new Error(`Unknown client "${client}". Use one of: ${CLIENTS.join(", ")}.`);
  }
}
