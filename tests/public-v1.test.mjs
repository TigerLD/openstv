// Public Bellcore 1.0 samples from pyOTDR (GPL-3.0). They are not committed:
// download them into fixtures-public/ as described in its README. Reference
// values below are pyOTDR's own dumps for the same files; a v1 body starts with
// the first field and has no block name, and the file has a block table but no
// Map block.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readBlockTable } from "../exporter/src/blocks.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { updateSor } from "../exporter/src/writer.mjs";
import { SorError } from "../exporter/src/errors.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "fixtures-public");
const load = (name) => readFileSync(join(dir, name));

const cases = [
  {
    file: "demo_ab.sor",
    checksum: 38827,
    points: 11776,
    resolution: 5.094696792927346,
    ior: 1.4711,
    wavelengthNm: 1310,
    pulseNs: [1000],
    gen: { cableId: "K1 AB", fiberId: " ", operator: "HP " },
    sup: { supplier: "Hewlett Packard", otdr: "E6000A " },
    summary: { totalLossDb: 0, orlDb: 0, lossEndKm: "50.728" },
    events: [
      ["0.000", "0.000", "0.000", "-50.000", "1F9999LS"],
      ["12.711", "0.344", "0.209", "0.000", "0F9999LS"],
      ["25.351", "0.342", "0.087", "-51.514", "1F9999LS"],
      ["38.047", "0.344", "0.149", "0.000", "0F9999LS"],
      ["50.728", "0.344", "13.232", "-16.726", "1E9999LS"],
    ],
  },
  {
    file: "M200_Sample_005_S13.sor",
    checksum: 45751,
    points: 16000,
    resolution: 0.5106500953873406,
    ior: 1.4677,
    wavelengthNm: 1310,
    pulseNs: [100],
    gen: { cableId: "M200_DEMO_D", fiberId: "005", operator: "SUZY" },
    sup: { supplier: "Noyes", otdr: "M200" },
    summary: { totalLossDb: 2.564, orlDb: 30.279, lossEndKm: "3.787" },
    events: [
      ["0.000", "0.000", "0.168", "-44.478", "1F9999LS"],
      ["0.091", "0.120", "0.791", "-38.454", "1F9999LS"],
      ["0.395", "0.362", "0.045", "-51.983", "1F9999LS"],
      ["0.796", "0.334", "0.347", "-58.134", "1F9999LS"],
      ["3.787", "0.321", "0.000", "-30.760", "1E9999LS"],
    ],
  },
];

for (const item of cases) {
  const samplePath = join(dir, item.file);
  const skip = existsSync(samplePath)
    ? false
    : `нет ${item.file}: скачайте образец pyOTDR в tests/fixtures-public (GPL-3.0)`;

  test(`v1 ${item.file}: table has no Map block, format version 100`, { skip }, () => {
    const table = readBlockTable(load(item.file));
    assert.equal(table.format, 1);
    assert.equal(table.version, 100);
    assert.equal(table.blocks[0].name, "GenParams");
    // v1 bodies carry no block name: the body starts with the language "EN".
    assert.equal(table.blocks[0].body.toString("latin1", 0, 2), "EN");
  });

  test(`v1 ${item.file}: CRC and trace parameters match pyOTDR`, { skip }, () => {
    const sor = parseSor(load(item.file));
    assert.equal(sor.checksum.stored, item.checksum);
    assert.equal(sor.checksum.match, true);
    assert.equal(sor.fxd.numDataPoints, item.points);
    assert.ok(Math.abs(sor.fxd.resolutionM - item.resolution) < 1e-9);
    assert.ok(Math.abs(sor.fxd.indexOfRefraction - item.ior) < 1e-4);
    // pyOTDR prints 131.0 nm because it always multiplies by 0.1; these files
    // store 1310, and the parser keeps that.
    assert.equal(sor.fxd.wavelengthNm, item.wavelengthNm);
    assert.deepEqual(sor.fxd.pulseWidths, item.pulseNs);
    assert.equal(sor.data.n, item.points);
  });

  test(`v1 ${item.file}: passengers and summary match pyOTDR`, { skip }, () => {
    const sor = parseSor(load(item.file));
    assert.equal(sor.gen.cableId, item.gen.cableId);
    assert.equal(sor.gen.fiberId, item.gen.fiberId);
    assert.equal(sor.gen.operator, item.gen.operator);
    assert.equal(sor.sup.supplier, item.sup.supplier);
    assert.equal(sor.sup.otdr, item.sup.otdr);
    assert.equal(sor.events.summary.totalLossDb, item.summary.totalLossDb);
    assert.equal(sor.events.summary.orlDb, item.summary.orlDb);
    assert.equal((sor.events.summary.lossEndM / 1000).toFixed(3), item.summary.lossEndKm);
  });

  test(`v1 ${item.file}: every event matches the pyOTDR dump`, { skip }, () => {
    const sor = parseSor(load(item.file));
    assert.equal(sor.events.events.length, item.events.length);
    sor.events.events.forEach((e, i) => {
      const expected = item.events[i];
      assert.equal((e.distanceM / 1000).toFixed(3), expected[0], `событие ${i + 1}: расстояние`);
      assert.equal(e.slopeDbPerKm.toFixed(3), expected[1], `событие ${i + 1}: наклон`);
      assert.equal(e.spliceLossDb.toFixed(3), expected[2], `событие ${i + 1}: потери`);
      assert.equal(e.reflectionLossDb.toFixed(3), expected[3], `событие ${i + 1}: отражение`);
      assert.equal(e.typeRaw, expected[4], `событие ${i + 1}: тип`);
    });
  });

  test(`v1 ${item.file}: writing is still refused`, { skip }, () => {
    assert.throws(
      () => updateSor(load(item.file), {}),
      (e) => e instanceof SorError && /v1/.test(e.message)
    );
  });
}
