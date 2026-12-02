import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(join(here, "..", "README.md"), "utf8");

test("README does not hard-code machine-specific paths", () => {
  assert.doesNotMatch(readme, /C:\\OpenSTV\b/);
  assert.doesNotMatch(readme, /C:\\node\b/);
});

test("README examples do not point at the repository samples folder", () => {
  assert.doesNotMatch(readme, /\.\.\\samples/i);
});
