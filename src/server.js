import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { createVaultService, SECRET_FIELD_PATTERN, VaultError } from "./vault.js";

const server = new McpServer({
  name: "vaultwarden-readonly",
  version: "0.2.0",
});
const allowlistPath = process.env.VW_ALLOWLIST || "/policy/allowlist.json";
const vault = createVaultService(undefined, {
  // Re-read on every call so allowlist edits apply without a restart; a missing file denies everything.
  async loadAllowlist() {
    try {
      return JSON.parse(await readFile(allowlistPath, "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return { items: {} };
      throw error;
    }
  },
  // Audit lines go to stderr, which the host wrapper appends to a log file. Values are never logged.
  audit(entry) {
    process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);
  },
});

server.registerTool(
  "get_secret",
  {
    title: "Get allowlisted secret",
    description: "Return one secret field of a vault item, only if that item id and field are listed in the server-side allowlist. Every call is audited.",
    inputSchema: {
      id: z.string().describe("Vault item id (UUID) from list_item_metadata."),
      field: z.string().regex(SECRET_FIELD_PATTERN).describe(
        "password | username | totp | notes | sshPrivateKey | sshPublicKey | field:<custom field name>",
      ),
    },
  },
  async ({ id, field }) => {
    try {
      const result = await vault.getSecret(id, field);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return toolError(error);
    }
  },
);

server.registerTool(
  "vault_status",
  {
    title: "Vault status",
    description: "Return only whether the Bitwarden CLI vault is unlocked, locked, unauthenticated, or in an unknown state.",
    inputSchema: {},
  },
  async () => {
    try {
      const result = await vault.getStatus();
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return toolError(error);
    }
  },
);

server.registerTool(
  "list_item_metadata",
  {
    title: "List vault item metadata",
    description: "List item IDs, names, and types only. Passwords, notes, fields, attachments, and secret values are never returned.",
    inputSchema: {},
  },
  async () => {
    try {
      const items = await vault.listItemMetadata();
      return { content: [{ type: "text", text: JSON.stringify(items) }] };
    } catch (error) {
      return toolError(error);
    }
  },
);

function toolError(error) {
  const message = error instanceof VaultError
    ? error.message
    : "The vault request failed.";
  return { isError: true, content: [{ type: "text", text: message }] };
}

const transport = new StdioServerTransport();
await server.connect(transport);
