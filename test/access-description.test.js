import test from "node:test";
import assert from "node:assert/strict";
import { describeAccessPolicy } from "../src/policy.js";
import { createVaultService } from "../src/vault.js";

const id = "11111111-2222-3333-4444-555555555555";
const now = Date.parse("2026-01-01T00:00:00Z");
const policy = { use: { [id]: { password: {
  http: { allowedUrls: ["https://api.example.test/v1?secret=HIDDEN#private"], methods: ["GET"] },
  maxUses: 8, expiresAt: "2026-02-01T00:00:00Z", approval: "never",
} } } };

test("access description is deny-by-default and does not disclose query or raw secret", () => {
  const d = describeAccessPolicy(policy, id, "password", "always", now);
  assert.deepEqual(d.read, { allowed: false, approval: null });
  assert.equal(d.use.eligibleByPolicy, true);
  assert.deepEqual(d.use.allowedUrlPrefixes, ["https://api.example.test/v1"]);
  assert.deepEqual(d.use.methods, ["GET"]);
  assert.equal(d.use.remainingUses, null);
  assert.doesNotMatch(JSON.stringify(d), /HIDDEN|private/);
  assert.equal(describeAccessPolicy(policy, id, "notes", "always", now).use.configured, false);
});

test("access description treats expiry, zero limit and malformed grants as unavailable", () => {
  assert.equal(describeAccessPolicy(policy, id, "password", "always", Date.parse("2027-01-01")).use.reason, "grant_expired");
  const bad = structuredClone(policy);
  bad.use[id].password.maxUses = 0;
  assert.equal(describeAccessPolicy(bad, id, "password", "always", now).use.reason, "grant_exhausted");
  bad.use[id].password.maxUses = 9;
  bad.use[id].password.http.allowedUrls = ["http://api.example.test/v1", "https://user:password@api.example.test/"];
  assert.equal(describeAccessPolicy(bad, id, "password", "always", now).use.reason, "not_allowed");
  assert.doesNotMatch(JSON.stringify(describeAccessPolicy(bad, id, "password", "always", now)), /user:password/);
});

test("inspection never calls the CLI; policy errors fail closed; each call audited", async () => {
  const logs = [];
  let current = policy;
  const v = createVaultService(async () => { throw new Error("vault must not be read"); }, {
    loadAllowlist: async () => { if (!current) throw new Error("bad policy"); return current; },
    now: () => now, audit: (entry) => logs.push(entry),
  });
  assert.equal((await v.describeItemAccess(id, "password")).use.eligibleByPolicy, true);
  current = { items: {} };
  assert.equal((await v.describeItemAccess(id, "password")).use.configured, false);
  current = null;
  await assert.rejects(v.describeItemAccess(id, "password"), { code: "policy_error" });
  assert.deepEqual(logs.map((e) => e.result), ["described", "described", "policy_error"]);
});