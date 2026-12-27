import { approvalMode, describeAccessPolicy } from "./policy.js";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { bwCommand } from "./bw-resolve.js";
import { decodeText } from "./text.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
export const DEFAULT_SYNC_INTERVAL_MS = 5 * 60_000;
const SYNC_ON_MISS_MIN_AGE_MS = 30_000;
const ITEM_TYPES = new Map([
  [1, "login"],
  [2, "secureNote"],
  [3, "card"],
  [4, "identity"],
  [5, "sshKey"],
]);

export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VaultError";
    this.code = code;
  }
}

/**
 * Ask the approver and throw unless the human explicitly approved.
 * Approvers return true, false (declined), or { approved, reason: "declined" | "unavailable" }.
 * A missing or failing approver counts as "unavailable". Fails closed.
 */
export async function requireApproval(approve, details) {
  let result;
  if (typeof approve === "function") {
    try {
      result = await approve(details);
    } catch {
      result = { approved: false, reason: "unavailable" };
    }
  } else {
    result = { approved: false, reason: "unavailable" };
  }
  if (result === true || (result && typeof result === "object" && result.approved === true)) return;
  if (result && typeof result === "object" && result.reason === "unavailable") {
    throw new VaultError(
      "approval_unavailable",
      "This request needs human approval, but the client could not ask for it (no elicitation support, timeout, or error). Use a client with MCP elicitation support in an interactive mode.",
    );
  }
  throw new VaultError("approval_declined", "The user declined or cancelled the approval request.");
}

export function runCli(args, {
  input,
  executable = process.env.BW_CLI_PATH || "bw",
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  env = process.env,
} = {}) {
  return new Promise((resolve, reject) => {
    let child;
    let resolved;
    try {
      resolved = bwCommand(executable, env);
    } catch (error) {
      reject(new VaultError("cli_unavailable", error.message));
      return;
    }
    try {
      child = spawn(
        resolved.command,
        [...resolved.args, ...args],
        {
          env,
          shell: false,
          windowsHide: true,
          stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
        },
      );
    } catch {
      reject(new VaultError("cli_unavailable", "Bitwarden CLI could not be started."));
      return;
    }

    const chunks = [];
    let outputBytes = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(new VaultError("cli_timeout", "Bitwarden CLI request timed out."));
    }, timeoutMs);

    if (input !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
    child.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        child.kill();
        finish(new VaultError("cli_output_too_large", "Bitwarden CLI response exceeded the size limit."));
        return;
      }
      chunks.push(chunk);
    });

    child.on("error", () => {
      finish(new VaultError(
        "cli_unavailable",
        `Bitwarden CLI could not be started (${resolved.path}). Install @bitwarden/cli or set BW_CLI_PATH.`,
      ));
    });
    child.on("close", (code) => {
      if (code !== 0) {
        finish(new VaultError("cli_failed", "Bitwarden CLI request failed."));
        return;
      }
      finish(null, Buffer.concat(chunks).toString("utf8"));
    });
  });
}

/**
 * Decode a session key file. Windows PowerShell 5.1 redirection (`>`) writes UTF-16LE with a BOM,
 * and some editors add a UTF-8 BOM; both must yield the same key.
 */
export function decodeSessionKey(buffer) {
  return decodeText(buffer).replace(/\0/g, "").trim();
}

/**
 * Build a CLI runner bound to one vault identity.
 * - sessionFile: file holding a BW_SESSION key; re-read on every call so rotation needs no restart.
 * - appDataDir: BITWARDENCLI_APPDATA_DIR for this identity (multi-user mode).
 */
export function createCliRunner({ executable, sessionFile, appDataDir, baseEnv = process.env } = {}) {
  try {
    // Resolve once at startup; on failure each call reports the hint (and retries the lookup).
    bwCommand(executable || baseEnv.BW_CLI_PATH || "bw", baseEnv);
  } catch {
    // Reported by runCli.
  }
  return async (args, input) => {
    const env = { ...baseEnv };
    if (appDataDir) env.BITWARDENCLI_APPDATA_DIR = appDataDir;
    if (sessionFile) {
      let session = "";
      try {
        session = decodeSessionKey(await readFile(sessionFile));
      } catch (error) {
        if (error?.code !== "ENOENT") {
          throw new VaultError("session_file_error", "The vault session file could not be read.");
        }
      }
      if (session) env.BW_SESSION = session;
      else delete env.BW_SESSION;
    }
    return runCli(args, { executable: executable || baseEnv.BW_CLI_PATH || "bw", env, input });
  };
}

function parseJson(output, message) {
  try {
    return JSON.parse(output);
  } catch {
    throw new VaultError("invalid_cli_response", message);
  }
}

export const ITEM_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SECRET_FIELD_PATTERN = /^(password|username|totp|notes|sshPrivateKey|sshPublicKey|field:.{1,100})$/;

export function isValidSecretRef(id, field) {
  return typeof id === "string" && ITEM_ID_PATTERN.test(id)
    && typeof field === "string" && SECRET_FIELD_PATTERN.test(field);
}

function extractField(item, field) {
  switch (field) {
    case "password":
      return item?.login?.password;
    case "username":
      return item?.login?.username;
    case "totp":
      return item?.login?.totp;
    case "notes":
      return item?.notes;
    case "sshPrivateKey":
      return item?.sshKey?.privateKey;
    case "sshPublicKey":
      return item?.sshKey?.publicKey;
    default: {
      const name = field.slice("field:".length);
      const matches = (item?.fields ?? []).filter((entry) => entry?.name === name);
      return matches.length === 1 ? matches[0].value : undefined;
    }
  }
}

export function isAllowed(allowlist, id, field) {
  const fields = allowlist?.items?.[id];
  return Array.isArray(fields) && fields.includes(field);
}

function normalizeState(status) {
  switch (status) {
    case "unauthenticated":
      return "unauthenticated";
    case "locked":
      return "locked";
    case "unlocked":
      return "unlocked";
    default:
      return "unknown";
  }
}

/**
 * @param runCommand  async (args) => stdout
 * @param options.loadAllowlist  async () => policy object (re-read per call)
 * @param options.audit  (entry) => void; never receives secret values
 * @param options.defaultApproval  "never" | "always" when the policy has no approval.get_secret
 * @param options.syncIntervalMs  run `bw sync` before listing when the last sync is older than this; 0 disables
 */
export function createVaultService(runCommand = runCli, {
  loadAllowlist = async () => ({ items: {} }),
  audit = () => {},
  defaultApproval = "never",
  syncIntervalMs = DEFAULT_SYNC_INTERVAL_MS,
  now = Date.now,
} = {}) {
  let lastSyncAt;
  let syncInFlight;

  // Best effort: a failed sync leaves the local cache as is. Concurrent callers share one run.
  function syncIfOlderThan(maxAgeMs) {
    if (!(syncIntervalMs > 0)) return Promise.resolve(false);
    if (syncInFlight) return syncInFlight;
    if (lastSyncAt !== undefined && now() - lastSyncAt < maxAgeMs) return Promise.resolve(false);
    lastSyncAt = now();
    syncInFlight = runCommand(["sync"])
      .then(() => true, () => false)
      .finally(() => { syncInFlight = undefined; });
    return syncInFlight;
  }

  async function getState() {
    const status = parseJson(
      await runCommand(["status"]),
      "Bitwarden CLI returned an invalid status response.",
    );
    return normalizeState(status?.status);
  }

  async function requireUnlocked(action) {
    const state = await getState();
    if (state !== "unlocked") {
      throw new VaultError(
        state,
        `Vault is ${state}; unlock it with the Bitwarden CLI before ${action}.`,
      );
    }
  }

  async function resolveSecret(id, field) {
    if (!isValidSecretRef(id, field)) {
      throw new VaultError("invalid_request", "Invalid item id or field.");
    }
    await requireUnlocked("reading secrets");
    let output;
    try {
      output = await runCommand(["get", "item", id, "--raw"]);
    } catch (error) {
      // The item may have been added after the last sync: refresh once and retry.
      if (!(error instanceof VaultError && error.code === "cli_failed")
        || !(await syncIfOlderThan(Math.min(syncIntervalMs, SYNC_ON_MISS_MIN_AGE_MS)))) {
        throw error;
      }
      output = await runCommand(["get", "item", id, "--raw"]);
    }
    const item = parseJson(output, "Bitwarden CLI returned an invalid item.");
    if (item?.id !== id) {
      throw new VaultError("invalid_cli_response", "Bitwarden CLI returned an unexpected item.");
    }
    const value = extractField(item, field);
    if (typeof value !== "string" || value === "") {
      throw new VaultError("field_missing", "The requested field is empty or does not exist.");
    }
    return { value, name: typeof item.name === "string" ? item.name : "" };
  }

  return {
    async getStatus() {
      return { status: await getState() };
    },

    async describeItemAccess(id, field) {
      const record = (result) => audit({ tool: "describe_item_access", id, field, result });
      if (!isValidSecretRef(id, field)) {
        record("invalid_request");
        throw new VaultError("invalid_request", "Invalid item id or field.");
      }
      let policy;
      try { policy = await loadAllowlist(); }
      catch {
        record("policy_error");
        throw new VaultError("policy_error", "The secret policy could not be read.");
      }
      const description = describeAccessPolicy(policy, id, field, defaultApproval, now());
      record("described");
      return { id, field, ...description };
    },

    /** Resolve a field without any policy check. Callers must enforce policy themselves. */
    resolveSecret,

    async getSecret(id, field, { approve } = {}) {
      const record = (result) => audit({ tool: "get_secret", id, field, result });
      if (!isValidSecretRef(id, field)) {
        record("invalid_request");
        throw new VaultError("invalid_request", "Invalid item id or field.");
      }

      let allowlist;
      try {
        allowlist = await loadAllowlist();
      } catch {
        record("allowlist_error");
        throw new VaultError("allowlist_error", "The secret allowlist could not be read.");
      }
      if (!isAllowed(allowlist, id, field)) {
        record("denied");
        throw new VaultError("not_allowed", "This item field is not in the secret allowlist.");
      }

      try {
        const { value, name } = await resolveSecret(id, field);
        const mode = approvalMode(allowlist, "get_secret", undefined, defaultApproval);
        if (mode === "always") {
          await requireApproval(approve, { tool: "get_secret", id, field, itemName: name });
        }
        record("granted");
        return { id, field, value };
      } catch (error) {
        record(error instanceof VaultError ? error.code : "error");
        throw error;
      }
    },

    async listItemMetadata() {
      await requireUnlocked("listing item metadata");
      await syncIfOlderThan(syncIntervalMs);

      const items = parseJson(
        await runCommand(["list", "items", "--raw"]),
        "Bitwarden CLI returned an invalid item list.",
      );
      if (!Array.isArray(items)) {
        throw new VaultError("invalid_cli_response", "Bitwarden CLI returned an invalid item list.");
      }

      return items.map((item) => ({
        id: typeof item?.id === "string" ? item.id : "",
        name: typeof item?.name === "string" ? item.name : "",
        type: ITEM_TYPES.get(item?.type) ?? "unknown",
      }));
    },
  };
}
