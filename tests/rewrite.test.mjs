import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SorError } from "../exporter/src/errors.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { readTraceData, rewriteSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const original = readFileSync(join(here, "fixtures", "small.sor"));

function cropped(n, extra = {}) {
  const d = readTraceData(original);
  const data = { ...d, n, n2: n, raw: d.raw.subarray(0, n) };
  return rewriteSor(original, { data, events: { events: [], summary: null }, numDataPoints: n, ...extra });
}

test("rewriteSor applies point count, pulse width and averaging time together", () => {
  const before = parseSor(original).fxd;
  const n = Math.floor(before.numDataPoints / 2);
  const out = parseSor(cropped(n, { pulseNs: 20, averagingTimeS: 5 }));

  assert.equal(out.fxd.numDataPoints, n);
  assert.equal(out.data.n, n);
  assert.equal(out.fxd.pulseWidths[0], 20);
  assert.equal(out.fxd.averagingTimeS, 5);
});

test("cropping scales the range fields in FxdParams", () => {
  const before = parseSor(original).fxd;
  const n = Math.floor(before.numDataPoints / 2);
  const after = parseSor(cropped(n)).fxd;

  assert.equal(after.rangeRaw, Math.round((before.rangeRaw * n) / before.numDataPoints));
  assert.ok(after.rangeM < before.rangeM);
});

test("point count mismatch between DataPts and FxdParams is rejected", () => {
  const d = readTraceData(original);
  assert.throws(
    () => rewriteSor(original, { data: d, numDataPoints: d.n - 1 }),
    (e) => e instanceof SorError && /не совпадает/.test(e.message)
  );
});
