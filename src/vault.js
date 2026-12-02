import { spawn } from "node:child_process";
import { extname } from "node:path";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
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

function runCli(args, {
  executable = process.env.BW_CLI_PATH || "bw",
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
} = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      const isNodeScript = [".cjs", ".js", ".mjs"].includes(extname(executable).toLowerCase());
      child = spawn(
        isNodeScript ? process.execPath : executable,
        isNodeScript ? [executable, ...args] : args,
        {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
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
      finish(new VaultError("cli_unavailable", "Bitwarden CLI could not be started."));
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

function parseJson(output, message) {
  try {
    return JSON.parse(output);
  } catch {
    throw new VaultError("invalid_cli_response", message);
  }
}

const ITEM_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SECRET_FIELD_PATTERN = /^(password|username|totp|notes|sshPrivateKey|sshPublicKey|field:.{1,100})$/;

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

export function createVaultService(runCommand = runCli, {
  loadAllowlist = async () => ({ items: {} }),
  audit = () => {},
} = {}) {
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

  return {
    async getStatus() {
      return { status: await getState() };
    },

    async getSecret(id, field) {
      const record = (result) => audit({ tool: "get_secret", id, field, result });
      if (typeof id !== "string" || !ITEM_ID_PATTERN.test(id)
        || typeof field !== "string" || !SECRET_FIELD_PATTERN.test(field)) {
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
        await requireUnlocked("reading secrets");
        const item = parseJson(
          await runCommand(["get", "item", id, "--raw"]),
          "Bitwarden CLI returned an invalid item.",
        );
        if (item?.id !== id) {
          throw new VaultError("invalid_cli_response", "Bitwarden CLI returned an unexpected item.");
        }
        const value = extractField(item, field);
        if (typeof value !== "string" || value === "") {
          throw new VaultError("field_missing", "The requested field is empty or does not exist.");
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
