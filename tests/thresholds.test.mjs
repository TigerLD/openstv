import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_THRESHOLDS,
  eventExceedances,
  limitsForWavelength,
  normalizeThresholds,
  thresholdExceedances,
  wavelengthBand,
} from "../exporter/src/thresholds.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "small.sor");

function model() {
  return toModel(parseSor(readFileSync(fixture)), "small.sor");
}

test("wavelength bands follow the 1310/1550 windows and fall back to other", () => {
  assert.equal(wavelengthBand(1310), "1310");
  assert.equal(wavelengthBand(1290), "1310");
  assert.equal(wavelengthBand(1550), "1550");
  assert.equal(wavelengthBand(1625), "other");
  assert.equal(wavelengthBand(1490), "other");
  assert.equal(wavelengthBand(undefined), "other");
  assert.equal(wavelengthBand("1550.5"), "1550");
});

test("threshold input is normalized, defaults fill gaps and null disables a check", () => {
  assert.equal(normalizeThresholds(null), null);
  assert.equal(normalizeThresholds({ enabled: false }), null);

  const defaults = normalizeThresholds({ enabled: true });
  assert.deepEqual(defaults["1310"], DEFAULT_THRESHOLDS["1310"]);
  assert.deepEqual(defaults.other, DEFAULT_THRESHOLDS.other);

  const custom = normalizeThresholds({
    enabled: true,
    bands: {
      "1310": { spliceDb: "0,25", reflectionDb: "-45" },
      "1550": { spliceDb: null },
      other: { reflectionDb: -40 },
    },
  });
  assert.equal(custom["1310"].spliceDb, 0.25);
  assert.equal(custom["1310"].reflectionDb, -45);
  assert.equal(custom["1550"].spliceDb, null);
  assert.equal(custom["1550"].reflectionDb, DEFAULT_THRESHOLDS["1550"].reflectionDb);
  assert.equal(custom.other.spliceDb, DEFAULT_THRESHOLDS.other.spliceDb);
  assert.equal(custom.other.reflectionDb, -40);
});

test("a bare band table is accepted and unreadable values are ignored", () => {
  const table = normalizeThresholds({ "1310": { spliceDb: "abc" }, other: { spliceDb: 0.5 } });
  assert.equal(table["1310"].spliceDb, null);
  assert.equal(table["1310"].reflectionDb, DEFAULT_THRESHOLDS["1310"].reflectionDb);
  assert.equal(table.other.spliceDb, 0.5);
  assert.equal(table.other.reflectionDb, DEFAULT_THRESHOLDS.other.reflectionDb);
});

test("exceedances use strict comparisons and the band of the trace", () => {
  const limits = limitsForWavelength(1310, normalizeThresholds({ enabled: true }));
  assert.deepEqual(eventExceedances({ spliceLossDb: 0.2, reflectionLossDb: -62 }, limits), []);
  assert.deepEqual(eventExceedances({ spliceLossDb: 0.201, reflectionLossDb: -62 }, limits), ["splice"]);
  // Reflections are negative: -40 dB is stronger than the -50 dB limit.
  assert.deepEqual(eventExceedances({ spliceLossDb: 0.1, reflectionLossDb: -40 }, limits), ["reflection"]);
  assert.deepEqual(eventExceedances({ spliceLossDb: null, reflectionLossDb: null }, limits), []);
  assert.equal(eventExceedances({ spliceLossDb: 1 }, null).length, 0);

  const other = limitsForWavelength(1625, normalizeThresholds({
    enabled: true,
    bands: { other: { spliceDb: 0.1, reflectionDb: -60 } },
  }));
  assert.equal(other.spliceDb, 0.1);
  assert.equal(other.reflectionDb, -60);
});

test("thresholdExceedances reports only the failing events", () => {
  const m = model();
  const limits = limitsForWavelength(m.wavelengthNm, normalizeThresholds({ enabled: true }));
  const bad = thresholdExceedances(m.events, limits);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].event.number, 1);
  assert.deepEqual(bad[0].reasons, ["splice"]);
});

test("Excel reports the thresholds and highlights exceeding rows", async () => {
  const m = model();
  const thresholds = normalizeThresholds({ enabled: true });
  const wb = await buildWorkbook([m], { summary: false, lang: "ru", thresholds });
  const ws = wb.worksheets[0];
  const values = [];
  ws.eachRow((row) => row.eachCell((cell) => values.push(String(cell.value ?? ""))));
  assert.ok(values.includes("Пороги событий"));
  assert.ok(values.some((v) => v.includes("сварка 0.20 дБ")));

  const highlighted = [];
  ws.eachRow((row) => {
    if (row.getCell(1).value === 1) highlighted.push(row.getCell(1).font?.color?.argb);
  });
  assert.deepEqual(highlighted, ["FFB00020"]);

  const plain = await buildWorkbook([m], { summary: false, lang: "ru" });
  const plainValues = [];
  plain.worksheets[0].eachRow((row) => row.eachCell((cell) => plainValues.push(String(cell.value ?? ""))));
  assert.ok(!plainValues.includes("Пороги событий"));
});
