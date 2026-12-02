// An all-zero KeyEvents summary is "not set", so the report must use the
// event-based calculation instead of claiming a 0 dB instrument total.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor, summarize } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { fiberLoss } from "../exporter/src/fiber.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => parseSor(readFileSync(join(here, "fixtures-real", name)));

test("zero total with an empty loss window is not an instrument total", () => {
  const sor = read("cross-1_1310_047.sor");
  assert.equal(sor.events.summary.totalLossDb, 0);
  assert.equal(sor.events.summary.lossStartM, sor.events.summary.lossEndM);
  const s = summarize(sor, "cross-1_1310_047.sor");
  assert.equal(s.instrumentTotalLossDb, null);
  assert.equal(s.totalLossSource, "computed");
});

test("the trace model falls back to the computed loss", () => {
  const model = toModel(read("cross-1_1310_047.sor"), "cross-1_1310_047.sor");
  assert.equal(model.summary.instrumentTotalLossDb, null);
  assert.equal(fiberLoss(model).mainSource, "computed");
});

test("a non-zero instrument total is still preferred", () => {
  const model = toModel(read("cross-1_1310_047.sor"), "x.sor");
  const withTotal = {
    ...model,
    summary: { ...model.summary, totalLossDb: 1.5, totalLossSource: "instrument", instrumentTotalLossDb: 1.5 },
  };
  assert.equal(fiberLoss(withTotal).mainSource, "instrument");
});
