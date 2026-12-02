import test from "node:test";
import assert from "node:assert/strict";
import { createVaultService, VaultError } from "../src/vault.js";

test("status exposes only a normalized state", async () => {
  const service = createVaultService(async (args) => {
    assert.deepEqual(args, ["status"]);
    return JSON.stringify({
      status: "unlocked",
      userEmail: "private@example.test",
      userId: "private-user-id",
      serverUrl: "https://vault.example.test",
    });
  });

  assert.deepEqual(await service.getStatus(), { status: "unlocked" });
});

test("metadata listing exposes only IDs, names, and normalized types", async () => {
  const calls = [];
  const service = createVaultService(async (args) => {
    calls.push(args);
    if (args[0] === "status") return '{"status":"unlocked"}';
    return JSON.stringify([{
      id: "item-id",
      name: "Example",
      type: 1,
      notes: null,
      login: { password: null, username: null },
      fields: [],
    }]);
  });

  assert.deepEqual(await service.listItemMetadata(), [{
    id: "item-id",
    name: "Example",
    type: "login",
  }]);
  assert.deepEqual(calls, [["status"], ["list", "items", "--raw"]]);
});

test("metadata listing stops with an explicit error if vault is not unlocked", async () => {
  let callCount = 0;
  const service = createVaultService(async () => {
    callCount += 1;
    return '{"status":"locked"}';
  });

  await assert.rejects(service.listItemMetadata(), (error) => {
    assert.ok(error instanceof VaultError);
    assert.equal(error.code, "locked");
    assert.match(error.message, /locked/);
    return true;
  });
  assert.equal(callCount, 1);
});

test("unknown item types remain metadata-only", async () => {
  const service = createVaultService(async (args) => (
    args[0] === "status"
      ? '{"status":"unlocked"}'
      : '[{"id":"id","name":"item","type":900,"notes":"hidden"}]'
  ));

  assert.deepEqual(await service.listItemMetadata(), [{
    id: "id",
    name: "item",
    type: "unknown",
  }]);
});

const secretId = "11111111-2222-3333-4444-555555555555";

test("get_secret denies by default without calling the CLI", async () => {
  const audits = [];
  const service = createVaultService(async () => { throw new Error("CLI must not run"); }, {
    audit: (entry) => audits.push(entry),
  });
  await assert.rejects(service.getSecret(secretId, "password"), { code: "not_allowed" });
  await assert.rejects(service.getSecret("../etc", "password"), { code: "invalid_request" });
  assert.deepEqual(audits.map((entry) => entry.result), ["denied", "invalid_request"]);
});

test("get_secret returns only an allowlisted custom field", async () => {
  const service = createVaultService(async (args) => {
    if (args[0] === "status") return '{"status":"unlocked"}';
    return JSON.stringify({ id: secretId, fields: [{ name: "token", value: "t-1" }, { name: "other", value: "x" }] });
  }, { loadAllowlist: async () => ({ items: { [secretId]: ["field:token"] } }) });
  assert.deepEqual(await service.getSecret(secretId, "field:token"), { id: secretId, field: "field:token", value: "t-1" });
  await assert.rejects(service.getSecret(secretId, "field:other"), { code: "not_allowed" });
});
