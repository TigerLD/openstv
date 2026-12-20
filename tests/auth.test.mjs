// Per-instance API token comparison.
import test from "node:test";
import assert from "node:assert/strict";

import { sameToken } from "../exporter/src/auth.mjs";

test("sameToken accepts only the exact token and never throws on odd input", () => {
  const secret = "5f2c9a0d3b7e4168c1a2b3c4d5e6f708";
  assert.equal(sameToken(secret, secret), true);
  assert.equal(sameToken(secret.slice(0, -1) + "9", secret), false);
  assert.equal(sameToken("", secret), false);
  assert.equal(sameToken(secret + "x", secret), false);
  assert.equal(sameToken(null, secret), false);
  assert.equal(sameToken(undefined, secret), false);
  assert.equal(sameToken(42, secret), false);
  assert.equal(sameToken(secret, null), false);
  // UTF-8 byte lengths matter: a multibyte string is compared by its bytes.
  assert.equal(sameToken("токен", "токен"), true);
  assert.equal(sameToken("токен", "токен!"), false);
  assert.equal(sameToken("␀␀␀", "␀␀␀␀"), false);
});
