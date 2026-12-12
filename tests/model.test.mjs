import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor, summarize } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { readTraceEvents, rewriteSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const original = readFileSync(join(here, "fixtures", "small.sor"));

test("total loss is taken from the instrument and marked as computed otherwise", () => {
  const sor = parseSor(original);
  const s = summarize(sor);
  assert.equal(s.totalLossSource, "computed");
  assert.equal(s.instrumentTotalLossDb, null);
  const expected = Number(
    sor.events.events.filter((e) => e.distanceM > 1).reduce((a, e) => a + e.spliceLossDb, 0).toFixed(3)
  );
  assert.equal(s.computedTotalLossDb, expected);
  assert.equal(s.eventSpliceSumDb, expected);
});

test("model separates the fibre length and its computed loss from the data window", () => {
  const m = toModel(parseSor(original), "small.sor");
  assert.equal(m.windowLengthM, 1000);
  assert.equal(m.rangeM, 1000);
  assert.ok(Math.abs(m.fiberLengthM - 500.008) < 0.01);
  assert.ok(Math.abs(m.fiberComputedLossDb - 0.375) < 1e-3);
});

test("instrument summary is not overwritten by the event sum", () => {
  const events = readTraceEvents(original);
  const patched = rewriteSor(original, {
    events: { events: events.events, summary: { totalLossDb: 2500 } },
  });
  const model = toModel(parseSor(patched));
  assert.equal(model.summary.totalLossDb, 2.5);
  assert.equal(model.summary.instrumentTotalLossDb, 2.5);  assert.equal(model.summary.totalLossSource, "instrument");
  assert.notEqual(model.summary.computedTotalLossDb, 2.5);
});
