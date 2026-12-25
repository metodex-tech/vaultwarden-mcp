import test from "node:test";
import assert from "node:assert/strict";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { createElicitationApprover } from "../src/mcp.js";

const details = { tool: "use_secret", id: "id-1", field: "password", itemName: "API key", method: "GET", url: "https://api.example.com/v1" };

function fakeServer({ elicitation = true, answer }) {
  const asked = [];
  return {
    asked,
    server: {
      getClientCapabilities: () => (elicitation ? { elicitation: {} } : {}),
      elicitInput: async (params) => {
        asked.push(params);
        return answer();
      },
    },
  };
}

test("elicitation asks for an explicit decision without a default", async () => {
  const server = fakeServer({ answer: () => ({ action: "accept", content: { decision: "approve" } }) });
  assert.deepEqual(await createElicitationApprover(server)(details), { approved: true });
  const { message, requestedSchema } = server.asked[0];
  assert.match(message, /Approve once.*Accept/);
  assert.deepEqual(requestedSchema.properties.decision.enum, ["approve", "deny"]);
  assert.deepEqual(requestedSchema.properties.decision.enumNames, ["Approve once", "Deny"]);
  assert.equal("default" in requestedSchema.properties.decision, false);
  assert.deepEqual(requestedSchema.required, ["decision"]);
});

test("anything but accept + approve is declined", async () => {
  const answers = [
    { action: "accept", content: { decision: "deny" } },
    { action: "accept", content: {} },
    { action: "decline" },
    { action: "cancel" },
  ];
  for (const answer of answers) {
    const result = await createElicitationApprover(fakeServer({ answer: () => answer }))(details);
    assert.deepEqual(result, { approved: false, reason: "declined" }, JSON.stringify(answer));
  }
  const invalid = fakeServer({ answer: () => { throw new McpError(ErrorCode.InvalidParams, "schema mismatch"); } });
  assert.deepEqual(await createElicitationApprover(invalid)(details), { approved: false, reason: "declined" });
});

test("missing elicitation support, timeouts and errors are unavailable", async () => {
  const noSupport = fakeServer({ elicitation: false, answer: () => ({ action: "accept", content: { decision: "approve" } }) });
  assert.deepEqual(await createElicitationApprover(noSupport)(details), { approved: false, reason: "unavailable" });
  assert.equal(noSupport.asked.length, 0);

  const timeout = fakeServer({ answer: () => { throw new McpError(ErrorCode.RequestTimeout, "timed out"); } });
  assert.deepEqual(await createElicitationApprover(timeout)(details), { approved: false, reason: "unavailable" });
});

test("raw-secret approval accurately warns the user about disclosure", async () => {
  const server = fakeServer({ answer: () => ({ action: "accept", content: { decision: "approve" } }) });
  await createElicitationApprover(server)({ ...details, tool: "get_secret" });
  assert.match(server.asked[0].message, /reveals the secret value to the agent and client/);
  assert.doesNotMatch(server.asked[0].message, /never shown|not returned/);
});