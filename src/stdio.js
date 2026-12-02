import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createMcpServer } from "./mcp.js";
import { createRuntime } from "./runtime.js";

/**
 * stdio transport: one process per client connection. Used for local clients and for
 * SSH forced-command deployments (`docker exec -i <container> node /app/src/server.js`).
 * stdout carries MCP; stderr carries only audit JSON lines.
 */
export async function startStdio(config = loadConfig()) {
  const server = createMcpServer(createRuntime(config));
  await server.connect(new StdioServerTransport());
  return server;
}
