import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function list(value) {
  return (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

function readVersion() {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "0.0.0";
  }
}

export const VERSION = readVersion();

export class ConfigError extends Error {}

/** Default session file: explicit VW_SESSION_FILE, else a systemd credential named bw-session. */
function defaultSessionFile(env) {
  if (env.VW_SESSION_FILE) return env.VW_SESSION_FILE;
  if (env.CREDENTIALS_DIRECTORY) {
    const candidate = join(env.CREDENTIALS_DIRECTORY, "bw-session");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function loadConfig(env = process.env) {
  const approval = env.VW_APPROVAL || "never";
  if (!["never", "always"].includes(approval)) {
    throw new ConfigError("VW_APPROVAL must be 'never' or 'always'.");
  }
  const port = env.VW_HTTP_PORT === undefined || env.VW_HTTP_PORT === "" ? 3000 : Number(env.VW_HTTP_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError("VW_HTTP_PORT must be a port number.");
  }
  const syncInterval = env.VW_SYNC_INTERVAL === undefined || env.VW_SYNC_INTERVAL === "" ? 300 : Number(env.VW_SYNC_INTERVAL);
  if (!Number.isInteger(syncInterval) || syncInterval < 0) {
    throw new ConfigError("VW_SYNC_INTERVAL must be a number of seconds (0 disables bw sync).");
  }
  return {
    bwCli: env.BW_CLI_PATH || "bw",
    policyPath: env.VW_POLICY || env.VW_ALLOWLIST || "/policy/allowlist.json",
    sessionFile: defaultSessionFile(env),
    auditLog: env.VW_AUDIT_LOG || undefined,
    stateDir: env.VW_STATE_DIR || undefined,
    syncIntervalMs: syncInterval * 1000,
    approval,
    http: {
      host: env.VW_HTTP_HOST || "127.0.0.1",
      port,
      publicUrl: env.VW_PUBLIC_URL ? env.VW_PUBLIC_URL.replace(/\/+$/, "") : undefined,
      allowedHosts: list(env.VW_ALLOWED_HOSTS),
      sessionIdleMs: Number(env.VW_SESSION_IDLE_SECONDS || 1800) * 1000,
    },
    auth: {
      mode: env.VW_AUTH || (env.VW_OIDC_ISSUER ? "oidc" : (env.VW_HTTP_TOKEN || env.VW_HTTP_TOKEN_FILE ? "token" : "none")),
      token: env.VW_HTTP_TOKEN,
      tokenFile: env.VW_HTTP_TOKEN_FILE,
      oidcIssuer: env.VW_OIDC_ISSUER,
      oidcAudience: env.VW_OIDC_AUDIENCE,
      requiredScopes: list(env.VW_OIDC_REQUIRED_SCOPES),
    },
    usersDir: env.VW_USERS_DIR || undefined,
    allowedUsers: list(env.VW_ALLOWED_USERS),
  };
}

export function readTokenFromConfig(auth) {
  if (auth.token) return auth.token;
  if (auth.tokenFile) return readFileSync(auth.tokenFile, "utf8").trim();
  return "";
}
