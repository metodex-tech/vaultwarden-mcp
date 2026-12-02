import test from "node:test";
import assert from "node:assert/strict";
import { describeFatalError } from "../src/fatal-error.js";

test("explains EADDRINUSE with a VW_HTTP_PORT hint", () => {
  const error = Object.assign(new Error("listen EADDRINUSE: address already in use 127.0.0.1:3000"), {
    code: "EADDRINUSE", syscall: "listen", address: "127.0.0.1", port: 3000,
  });
  const text = describeFatalError(error);
  assert.match(text, /127\.0\.0\.1:3000/);
  assert.match(text, /already in use/);
  assert.match(text, /VW_HTTP_PORT/);
});

test("always includes the message of unknown errors", () => {
  assert.equal(describeFatalError(new Error("boom: something specific")), "boom: something specific");
  assert.equal(describeFatalError("plain"), "plain");
});
