// Dedicated stdio-only entry point. It deliberately has no read, edit or delete tools.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFile, stat, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { createAuditSink } from "./audit.js";
import { VERSION } from "./config.js";
import { createCliRunner } from "./vault.js";
import { createProvisioner, serviceId } from "./provision.js";

const env = process.env;
const policyPath = env.VW_PROVISION_POLICY;
const sessionFile = env.VW_PROVISION_SESSION_FILE;
const appDataDir = env.VW_PROVISION_APPDATA_DIR;
const stateDir = env.VW_PROVISION_STATE_DIR;
if (![policyPath, sessionFile, appDataDir, stateDir].every(p => p && isAbsolute(p))) {
  throw new Error("Dedicated provisioning paths must be explicitly configured.");
}
const identityMode = env.VW_PROVISION_IDENTITY_MODE || "separate";
if (!["separate", "existing-owner"].includes(identityMode)) throw new Error("Invalid provisioning identity mode.");
const samePath = async (a, b) => Boolean(b && (await realpath(a)) === (await realpath(b)));
const sharesData = await samePath(appDataDir, env.BITWARDENCLI_APPDATA_DIR);
const sharesSession = await samePath(sessionFile, env.VW_SESSION_FILE);
if (identityMode === "existing-owner") {
  // Explicit owner opt-in only; do not duplicate credentials or silently switch identities.
  if (!sharesData || !sharesSession) throw new Error("Existing-owner mode requires the configured existing identity paths.");
} else if (sharesData || sharesSession) throw new Error("Separate mode cannot share the existing identity.");
if (await samePath(stateDir, env.VW_STATE_DIR) || await samePath(stateDir, appDataDir)) {
  throw new Error("Provisioning must use separate state.");
}
if (!(await stat(stateDir)).isDirectory() || !(await stat(appDataDir)).isDirectory() ||
    !(await stat(sessionFile)).isFile()) throw new Error("Provisioning identity/state is not ready.");
const baseEnv = { ...env };
delete baseEnv.BW_SESSION;
const provision = createProvisioner({
  runCommand: createCliRunner({ sessionFile, appDataDir, baseEnv }),
  loadPolicy: async () => JSON.parse(await readFile(policyPath, "utf8")),
  stateDir,
  audit: createAuditSink({ file: env.VW_PROVISION_AUDIT_LOG }),
});
const server = new McpServer({ name: "vaultwarden-provisioner", version: VERSION });
server.registerTool("provision_secret", {
  title: "Create configured service credential",
  description: "Create one server-generated login in the configured collection, or reconcile its existing record. Never returns credential values. Only operator-configured service identifiers are accepted.",
  inputSchema: { service: serviceId },
}, async ({ service }) => {
  try { return { content: [{ type: "text", text: JSON.stringify(await provision(service)) }] }; }
  catch { return { isError: true, content: [{ type: "text", text: "Provisioning denied or requires operator reconciliation. No credential values are returned." }] }; }
});
await server.connect(new StdioServerTransport());
