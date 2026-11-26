import test from "node:test";
import assert from "node:assert/strict";

import { createSor } from "../exporter/src/generator.mjs";
import { readBlockTable } from "../exporter/src/blocks.mjs";
import { parseSor } from "../exporter/src/sor.mjs";

const file = createSor({ points: 400, rangeM: 1000 });

test("generated files use Bellcore v2 block versions (200), like real instruments", () => {
  const table = readBlockTable(file);
  assert.equal(table.format, 2);
  assert.equal(table.version, 200);
  assert.deepEqual([...new Set(table.blocks.map((b) => b.version))], [200]);
});

test("generated files parse and keep a valid CRC", () => {
  const sor = parseSor(file);
  assert.equal(sor.format, 2);
  assert.equal(sor.checksum.match, true);
  assert.equal(sor.blocks.DataPts.size > 0, true);
});

test("generated files survive an unedited rebuild byte-for-byte", async () => {
  const { updateSor } = await import("../exporter/src/writer.mjs");
  assert.equal(Buffer.compare(updateSor(file, {}), file), 0);
});
