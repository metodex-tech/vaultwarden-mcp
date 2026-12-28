import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProvisioner, validateProvisionPolicy } from "../src/provision.js";

const userId = "11111111-1111-1111-1111-111111111111";
const organizationId = "22222222-2222-2222-2222-222222222222";
const collectionId = "33333333-3333-3333-3333-333333333333";
const itemId = "44444444-4444-4444-4444-444444444444";
const policy = { userId, organizationId, collectionId, serverUrl: "https://vault.example.test",
  services: { sample: { name: "Service | sample", username: "dbuser", hiddenFields: ["ENCRYPTION_KEY"] } } };

async function fixture() {
  const stateDir = await mkdtemp(join(tmpdir(), "vw-prov-test-"));
  const calls = [];
  const audit = [];
  const f = { items: [], status: { status: "unlocked", userId, serverUrl: policy.serverUrl },
    policy: structuredClone(policy), calls, audit, stateDir,
    createFailure: false, syncFailure: false, readbackFailure: false, crashBeforeWrite: false };
  const command = async (args, input) => {
    calls.push(args);
    if (args[0] === "status") return JSON.stringify(f.status);
    if (args[0] === "sync") { if (f.syncFailure) throw Error("secret-shaped-error"); return "ok"; }
    if (args[0] === "list" && args[1] === "collections") return JSON.stringify([{id:collectionId,organizationId}]);
    if (args[0] === "list") { assert.deepEqual(args,["list","items","--search",policy.services.sample.name,"--collectionid",collectionId,"--raw"]); return JSON.stringify(f.items); }
    if (args[0] === "get") {
      const item = structuredClone(f.items.find(i => i.id === args[2]));
      if (f.readbackFailure) item.login.password = "invalid";
      return JSON.stringify(item);
    }
    if (args[0] === "create") {
      assert.ok(input);
      assert.equal(args.length, 3);
      if (f.crashBeforeWrite) throw Error("request not sent");
      const item = JSON.parse(Buffer.from(input, "base64").toString("utf8"));
      item.id = itemId;
      f.items.push(item);
      if (f.createFailure) throw Error(item.login.password);
      return JSON.stringify(item);
    }
    throw Error("unexpected operation");
  };
  f.provision = () => createProvisioner({ runCommand: command, loadPolicy: async () => f.policy,
    stateDir, audit: x => audit.push(x) });
  return f;
}
test("create and replay after process recreation: one item, no returned or logged secrets", async () => {
  const f = await fixture();
  const actual = await f.provision()("sample");
  assert.deepEqual(actual, { id: itemId, collectionId, status: "created" });
  const replay = await f.provision()("sample");
  assert.deepEqual(replay, { id: itemId, collectionId, status: "existing" });
  assert.equal(f.calls.filter(c => c[0] === "create").length, 1);
  const item = f.items[0];
  assert.match(item.login.password, /^[0-9a-f]{64}$/);
  assert.match(item.fields[0].value, /^[0-9a-f]{64}$/);
  assert.notEqual(item.login.password, item.fields[0].value);
  const output = JSON.stringify([actual, replay, f.audit, f.calls]) + await readFile(join(f.stateDir, "sample.json"), "utf8");
  assert.ok(!output.includes(item.login.password));
  assert.ok(!output.includes(item.fields[0].value));
});
test("unknown service, traversal, prototype name denied before CLI", async () => {
  const f = await fixture();
  for (const s of ["unknown", "../sample", "__proto__", "constructor"]) await assert.rejects(f.provision()(s));
  assert.equal(f.calls.length, 0);
});
test("wrong identity or wrong vault never writes", async () => {
  for (const patch of [{ userId: itemId }, { serverUrl: "https://wrong.example.test" }, { status: "locked" }]) {
    const f = await fixture(); Object.assign(f.status, patch);
    await assert.rejects(f.provision()("sample"), { code: "identity_mismatch" });
    assert.equal(f.items.length, 0);
  }
});
test("failed sync cannot permit creation", async () => {
  const f = await fixture(); f.syncFailure = true;
  await assert.rejects(f.provision()("sample"), { message: "Provisioning failed." });
  assert.equal(f.items.length, 0);
});
test("existing unmanaged item is never overwritten", async () => {
  const f = await fixture(); f.items.push({ id: itemId, name: policy.services.sample.name });
  await assert.rejects(f.provision()("sample"), { code: "conflict" });
  assert.equal(f.calls.filter(c => c[0] === "create").length, 0);
});
test("timeout after commit reconciles the existing item without returning the secret", async () => {
  const f = await fixture(); f.createFailure = true;
  await assert.rejects(f.provision()("sample"), { message: "Provisioning failed." });
  assert.equal((await f.provision()("sample")).status, "existing");
  assert.equal(f.items.length, 1);
  assert.ok(!JSON.stringify(f.audit).includes(f.items[0].login.password));
});
test("uncertain attempt without committed record never retries automatically", async () => {
  const f = await fixture(); f.crashBeforeWrite = true;
  await assert.rejects(f.provision()("sample"));
  f.crashBeforeWrite = false;
  await assert.rejects(f.provision()("sample"), { code: "uncertain" });
  assert.equal(f.calls.filter(c => c[0] === "create").length, 1);
});
test("lost/wrong collection or secret readback fails closed", async () => {
  const f = await fixture(); f.readbackFailure = true;
  await assert.rejects(f.provision()("sample"), { code: "verify_failed" });
  f.readbackFailure = false;
  f.items[0].collectionIds = [itemId];
  await assert.rejects(f.provision()("sample"), { code: "verify_failed" });
  assert.equal(f.items.length, 1);
});
test("parallel calls create at most one item", async () => {
  const f = await fixture();
  const results = await Promise.allSettled([f.provision()("sample"), f.provision()("sample")]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(f.items.length, 1);
});
test("bad policy and corrupt journal are rejected", async () => {
  const f = await fixture();
  assert.throws(() => validateProvisionPolicy({ ...policy, serverUrl: "http://vault.example.test" }));
  const dup = structuredClone(policy); dup.services.sample.hiddenFields.push("ENCRYPTION_KEY");
  assert.throws(() => validateProvisionPolicy(dup));
  await writeFile(join(f.stateDir, "sample.json"), "{bad");
  await assert.rejects(f.provision()("sample"));
  assert.equal(f.items.length, 0);
});

test("service policy can require 32-character key without weakening DB password", async () => {
  const f = await fixture();
  f.policy.services.sample.hiddenFieldLengths = { ENCRYPTION_KEY: 32 };
  assert.equal((await f.provision()("sample")).status, "created");
  assert.match(f.items[0].login.password, /^[a-f0-9]{64}$/);
  assert.match(f.items[0].fields[0].value, /^[a-f0-9]{32}$/);
  assert.equal((await f.provision()("sample")).status, "existing");
  f.policy.services.sample.hiddenFieldLengths = { OTHER: 32 };
  await assert.rejects(f.provision()("sample"), {code:"policy_error"});
});
