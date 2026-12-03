import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalMode, loadPolicyFile, matchAllowedUrl } from "../src/policy.js";

test("matchAllowedUrl requires exact origin and a path-segment prefix", () => {
  const allowed = ["https://api.example.com/v1/", "https://hooks.example.org/notify"];
  assert.equal(matchAllowedUrl("https://api.example.com/v1/users?x=1", allowed), true);
  assert.equal(matchAllowedUrl("https://hooks.example.org/notify", allowed), true);
  assert.equal(matchAllowedUrl("https://hooks.example.org/notify/abc", allowed), true);

  assert.equal(matchAllowedUrl("https://hooks.example.org/notifyx", allowed), false);
  assert.equal(matchAllowedUrl("https://api.example.com/v2/users", allowed), false);
  assert.equal(matchAllowedUrl("http://api.example.com/v1/users", allowed), false);
  assert.equal(matchAllowedUrl("https://api.example.com:8443/v1/users", allowed), false);
  assert.equal(matchAllowedUrl("https://api.example.com.evil.net/v1/", allowed), false);
  assert.equal(matchAllowedUrl("https://user:pw@api.example.com/v1/", allowed), false);
  assert.equal(matchAllowedUrl("https://api.example.com/v1/", undefined), false);
  assert.equal(matchAllowedUrl("not a url", allowed), false);
});

test("approvalMode prefers the most specific setting and fails closed on typos", () => {
  assert.equal(approvalMode({}, "use_secret", undefined, "never"), "never");
  assert.equal(approvalMode({ approval: { use_secret: "always" } }, "use_secret", {}, "never"), "always");
  assert.equal(approvalMode({ approval: { use_secret: "always" } }, "use_secret", { approval: "never" }, "never"), "never");
  assert.equal(approvalMode({ approval: { get_secret: "Always" } }, "get_secret", undefined, "never"), "always");
});

test("loadPolicyFile treats a missing file as deny-all and rejects non-objects", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vw-policy-"));
  assert.deepEqual(await loadPolicyFile(join(dir, "missing.json")), { items: {} });
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "[1,2]");
  await assert.rejects(loadPolicyFile(bad));
});

test("loadPolicyFile accepts files written by Windows PowerShell (UTF-8 BOM, UTF-16LE)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vw-policy-"));
  const json = '{"items":{"abc":["password"]}}';
  const utf8Bom = join(dir, "utf8bom.json");
  writeFileSync(utf8Bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json)]));
  const utf16 = join(dir, "utf16.json");
  writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json + "\r\n", "utf16le")]));
  for (const file of [utf8Bom, utf16]) {
    assert.deepEqual(await loadPolicyFile(file), { items: { abc: ["password"] } });
  }
});
