import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUseCounter } from "../src/use-counter.js";
import { createSecretUser } from "../src/use-secret.js";

const ID = "11111111-2222-3333-4444-555555555555";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "vw-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("in-memory counter reserves up to max and releases", () => {
  const counter = createUseCounter();
  assert.equal(counter.persistent, false);
  assert.equal(counter.reserve(ID, "password", 2), true);
  assert.equal(counter.reserve(ID, "password", 2), true);
  assert.equal(counter.reserve(ID, "password", 2), false);
  counter.release(ID, "password");
  assert.equal(counter.get(ID, "password"), 1);
});

test("file counter persists across instances (e.g. separate stdio processes)", (t) => {
  const file = join(tempDir(t), "nested", "use-counts.json");
  const first = createUseCounter({ file });
  assert.equal(first.reserve(ID, "password", 2), true);
  const second = createUseCounter({ file });
  assert.equal(second.get(ID, "password"), 1);
  assert.equal(second.reserve(ID, "password", 2), true);
  assert.equal(first.reserve(ID, "password", 2), false);
  const state = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(state.counts[ID].password, 2);
  assert.doesNotMatch(readFileSync(file, "utf8"), /secret/i);
});

test("file counter fails closed on a corrupt state file", async (t) => {
  const file = join(tempDir(t), "use-counts.json");
  writeFileSync(file, "{not json");
  const counter = createUseCounter({ file });
  assert.throws(() => counter.reserve(ID, "password", 5), { code: "state_error" });

  const user = createSecretUser({
    vault: { resolveSecret: async () => ({ value: "x", name: "n" }) },
    loadPolicy: async () => ({ items: {}, use: { [ID]: { password: { maxUses: 5, http: { allowedUrls: ["https://api.example.com/"] } } } } }),
    fetchImpl: async () => { throw new Error("must not be called"); },
    counter,
  });
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: { method: "GET", url: "https://api.example.com/?k={{secret}}" } }),
    { code: "state_error" },
  );
});
