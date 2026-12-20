// Report cell formatting. Unknown values become a dash; a value that rounds to
// zero must never be printed as "-0.000" (a negative loss that does not exist).
import test from "node:test";
import assert from "node:assert/strict";

import { DASH, numberOrDash } from "../exporter/src/format.mjs";

test("numberOrDash prints a dash for unknown values and rounds numbers", () => {
  assert.equal(numberOrDash(null), DASH);
  assert.equal(numberOrDash(undefined), DASH);
  assert.equal(numberOrDash(Number.NaN), DASH);
  assert.equal(numberOrDash(0), "0.000");
  assert.equal(numberOrDash(1.23456), "1.235");
  assert.equal(numberOrDash(-0.5), "-0.500");
});

test("numberOrDash never prints a negative zero", () => {
  assert.equal(numberOrDash(-0), "0.000");
  assert.equal(numberOrDash(-0.0001), "0.000");
  assert.equal(numberOrDash(-0.0004, 3), "0.000");
  assert.equal(numberOrDash(-0.00004, 4), "0.0000");
  // A value that really is negative keeps its sign at the chosen precision.
  assert.equal(numberOrDash(-0.0005, 3), "-0.001");
  assert.equal(numberOrDash(-0.001, 3), "-0.001");
});
