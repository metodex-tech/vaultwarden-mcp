import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { VERSION } from "./config.js";
import { HTTP_METHODS, PLACEHOLDER } from "./use-secret.js";
import { SECRET_FIELD_PATTERN, VaultError } from "./vault.js";

export const SERVER_NAME = "vaultwarden-mcp";
const APPROVAL_TIMEOUT_MS = 120_000;

function toolError(error) {
  const message = error instanceof VaultError ? error.message : "The vault request failed.";
  return { isError: true, content: [{ type: "text", text: message }] };
}

function json(value) {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function describeRequest(request) {
  const lines = [`Tool: ${request.tool}`, `Item: ${request.itemName || "(unnamed)"} (${request.id})`, `Field: ${request.field}`];
  if (request.url) lines.push(`Request: ${request.method} ${request.url}`);
  return lines.join("\n");
}

/**
 * Human-in-the-loop approval through MCP elicitation. Fails closed: if the client
 * cannot show a prompt, or the user declines/cancels/times out, the answer is "no".
 */
export function createElicitationApprover(server, extra) {
  return async (request) => {
    if (!server.server.getClientCapabilities()?.elicitation) return false;
    try {
      const result = await server.server.elicitInput({
        message: `An AI agent wants to use a vault secret.\n\n${describeRequest(request)}\n\nThe secret value is never shown to the agent.`,
        requestedSchema: {
          type: "object",
          properties: {
            approve: {
              type: "boolean",
              title: "Approve this request",
              description: "Allow this single use of the secret.",
              default: false,
            },
          },
          required: ["approve"],
        },
      }, { relatedRequestId: extra?.requestId, timeout: APPROVAL_TIMEOUT_MS });
      return result?.action === "accept" && result.content?.approve === true;
    } catch {
      return false;
    }
  };
}

/**
 * Build an MCP server exposing the vault tools.
 * runtime: { vault, secretUser } — already bound to one user's policy, session and audit sink.
 */
export function createMcpServer({ vault, secretUser }, { approverFactory = createElicitationApprover } = {}) {
  const server = new McpServer({ name: SERVER_NAME, version: VERSION });

  server.registerTool(
    "get_secret",
    {
      title: "Get allowlisted secret",
      description: "Return one secret field of a vault item, only if that item id and field are listed in the server-side allowlist. Every call is audited. Prefer use_secret when the value only needs to be sent to an API.",
      inputSchema: {
        id: z.string().describe("Vault item id (UUID) from list_item_metadata."),
        field: z.string().regex(SECRET_FIELD_PATTERN).describe(
          "password | username | totp | notes | sshPrivateKey | sshPublicKey | field:<custom field name>",
        ),
      },
    },
    async ({ id, field }, extra) => {
      try {
        return json(await vault.getSecret(id, field, { approve: approverFactory(server, extra) }));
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
        return json(await vault.getStatus());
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
        return json(await vault.listItemMetadata());
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.registerTool(
    "use_secret",
    {
      title: "Use a secret without revealing it",
      description: `Send an HTTPS request with a vault secret injected server-side. Write ${PLACEHOLDER} where the secret goes (URL, header value, or body); the value is substituted by the server and is never returned to you. Responses are masked. Only URLs allowlisted for that item/field in the server policy are permitted; the policy may also require human approval and limit uses or lifetime.`,
      inputSchema: {
        id: z.string().describe("Vault item id (UUID) from list_item_metadata."),
        field: z.string().regex(SECRET_FIELD_PATTERN).describe(
          "password | username | totp | notes | sshPrivateKey | sshPublicKey | field:<custom field name>",
        ),
        request: z.object({
          method: z.enum(HTTP_METHODS).default("GET"),
          url: z.string().describe(`Absolute https:// URL. May contain ${PLACEHOLDER} in the path or query.`),
          headers: z.record(z.string(), z.string()).optional().describe(`Request headers, e.g. {"Authorization": "Bearer ${PLACEHOLDER}"}.`),
          body: z.string().optional().describe("Request body as a string (JSON must be pre-serialized)."),
        }),
      },
    },
    async ({ id, field, request }, extra) => {
      try {
        return json(await secretUser.useSecret({ id, field, request }, { approve: approverFactory(server, extra) }));
      } catch (error) {
        return toolError(error);
      }
    },
  );

  return server;
}
