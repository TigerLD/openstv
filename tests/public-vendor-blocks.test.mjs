// Public SOR v2 samples from BaldrAI/OTDRFile (Apache-2.0). They are not
// committed: CI downloads them into fixtures-public/ as described there.
// Wavetek/JDSU/Viavi MTS 5100 files declare LnkParams with size 0 (the name is
// only in the Map) and carry vendor blocks; the VanGuard emulator file leaves
// the CRC field at 0x0000.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { updateSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "fixtures-public");
const load = (file) => readFileSync(join(publicDir, file));
const samplePath = (file) => join(publicDir, file);
const skipIfMissing = (file) =>
  existsSync(samplePath(file)) ? false : `нет ${file}: скачайте публичные образцы в tests/fixtures-public`;

const demFiles = [
  "Dem013je.sor",
  "Dem013jo.sor",
  "Dem015je.sor",
  "Dem015je-jo.sor",
  "Dem015jo.sor",
  "Dem023je.sor",
  "Dem023jo.sor",
  "Dem025je.sor",
  "Dem025jo.sor",
];

const VENDOR_BLOCKS = [
  "WaveMTSParams",
  "WavetekTwoMTS",
  "WavetekThreeMTS",
  "WavetekFour4MTS",
  "JDSUEvenementsMTS",
  "BlocOtdrPrivate",
  "ViaviExtraInfoSignatureBlock",
];

function diffBytes(a, b) {
  let changed = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) changed++;
  }
  return changed;
}

// Invert the timestamp: all four bytes differ, so a metadata edit must touch
// exactly 4 timestamp bytes + 2 CRC bytes.
function editedTimestamp(sor) {
  return (~sor.fxd.timestamp) >>> 0;
}

function assertEmptyBlock(sor, file) {
  const empty = sor.blocks.LnkParams;
  assert.ok(empty, `${file}: блок LnkParams отсутствует`);
  assert.equal(empty.size, 0, `${file}: LnkParams должен быть объявлен без данных`);
  assert.equal(empty.body.length, 0, `${file}: у LnkParams не должно быть тела`);
  assert.equal(empty.dataStart, empty.start, `${file}: данные пустого блока начинаются с его начала`);
}

for (const file of demFiles) {
  const skip = skipIfMissing(file);

  test(`Wavetek/JDSU ${file}: parses with 13 events and 1000 points`, { skip }, () => {
    const sor = parseSor(load(file));
    assert.equal(sor.events.events.length, 13);
    assert.equal(sor.data.n, 1000);
    assert.equal(sor.checksumState, "unverified");
    assert.equal(sor.integrity, "warnings");
    assert.ok(
      sor.integrityIssues.every((issue) => issue.level === "warning"),
      `${file}: пустой блок не должен считаться повреждением`
    );
    assert.deepEqual(
      sor.integrityIssues.map((issue) => issue.code),
      ["empty-block"],
      `${file}: ожидалось только предупреждение empty-block`
    );
    assertEmptyBlock(sor, file);
  });

  test(`Wavetek/JDSU ${file}: timestamp edit changes 6 bytes and keeps LnkParams empty`, { skip }, () => {
    const buf = load(file);
    const sor = parseSor(buf);
    const next = editedTimestamp(sor);
    const out = updateSor(buf, { timestamp: next });

    assert.equal(diffBytes(buf, out), 6, "4 байта даты + 2 байта CRC");
    const after = parseSor(out);
    assert.equal(after.fxd.timestamp, next);
    assert.equal(after.integrity, "warnings");
    assertEmptyBlock(after, file);
  });
}

test("Wavetek/JDSU Dem013je.sor: vendor blocks survive an edit byte-for-byte", { skip: skipIfMissing("Dem013je.sor") }, () => {
  const buf = load("Dem013je.sor");
  const before = parseSor(buf);
  const after = parseSor(updateSor(buf, { timestamp: editedTimestamp(before) }));

  for (const name of VENDOR_BLOCKS) {
    assert.ok(before.blocks[name], `исходный файл: нет блока ${name}`);
    assert.ok(after.blocks[name], `после правки: нет блока ${name}`);
    assert.equal(after.blocks[name].size, before.blocks[name].size, `${name}: размер изменился`);
    assert.equal(
      Buffer.compare(before.blocks[name].body, after.blocks[name].body),
      0,
      `${name}: байты изменились`
    );
  }
  assertEmptyBlock(after, "Dem013je.sor");
});

test("VanGuard A-B.1310.500nS.50Km.sor: 200000 points without a written CRC", { skip: skipIfMissing("A-B.1310.500nS.50Km.sor") }, () => {
  const sor = parseSor(load("A-B.1310.500nS.50Km.sor"));
  assert.equal(sor.data.n, 200000);
  assert.equal(sor.checksumState, "not-written");
  assert.equal(sor.checksum.stored, 0);
  assert.equal(sor.checksum.match, false);
});
