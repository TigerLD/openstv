import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { crc16ccitt } from "../exporter/src/blocks.mjs";
import {
  readTraceData,
  readTraceEvents,
  rewriteSor,
  updateSor,
} from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = ["small.sor", "medium.sor", "long.sor"].map((name) => ({
  name,
  path: join(here, "fixtures", name),
}));

// Recompute the stored CRC over the whole file so a structural edit can be
// tested without a CRC mismatch masking it.
function reseal(buf) {
  const out = Buffer.from(buf);
  out.writeUInt16LE(crc16ccitt(out.subarray(0, out.length - 2)), out.length - 2);
  return out;
}

for (const { name, path } of fixtures) {
  test(`${name}: parses as Bellcore v2 and keeps CRC`, () => {
    const sor = parseSor(readFileSync(path));
    assert.equal(sor.format, 2);
    assert.ok(sor.fxd.numDataPoints > 0);
    assert.ok(sor.fxd.rangeM > 0);
    assert.ok(sor.events.count >= 1);
    assert.equal(sor.checksum?.match, true);
  });

  test(`${name}: rewriteSor without changes is byte-identical`, () => {
    const buf = readFileSync(path);
    const data = readTraceData(buf);
    const events = readTraceEvents(buf);
    const out = rewriteSor(buf, { data, events });
    assert.equal(Buffer.compare(buf, out), 0);
  });

  test(`${name}: updateSor without edits is byte-identical`, () => {
    const buf = readFileSync(path);
    const out = updateSor(buf, {});
    assert.equal(Buffer.compare(buf, out), 0);
  });

  test(`${name}: corrupted payload is detected and repaired on write`, () => {
    const buf = Buffer.from(readFileSync(path));
    const sor = parseSor(buf);
    const payload = sor.blocks.DataPts.dataStart + 12 + 10;
    buf[payload] ^= 0xff;
    const broken = parseSor(buf);
    assert.equal(broken.checksum?.match, false);

    const fixed = updateSor(buf, {});
    assert.equal(parseSor(fixed).checksum?.match, true);
  });
}

test("event distance uses one-way time of flight (no factor 2)", () => {
  const buf = readFileSync(fixtures[0].path);
  const sor = parseSor(buf);
  const c = 0.299792458;
  const ev = sor.events.events[1];
  const rawEv = readTraceEvents(buf).events[1];
  assert.ok(ev && rawEv, "fixture must have a second event");
  const expected = rawEv.distanceRaw * (1e-4 * c / sor.fxd.indexOfRefraction) * 1000;
  assert.ok(Math.abs(ev.distanceM - expected) < 1e-6);
  assert.ok(ev.distanceM > 0 && ev.distanceM < sor.fxd.rangeM);
  // A factor of two would move the event by hundreds of metres.
  assert.ok(Math.abs(ev.distanceM - expected / 2) > 1);
});

test("an unterminated string at the block edge is reported in warnings", () => {
  const buf = Buffer.from(readFileSync(fixtures[0].path));
  const clean = parseSor(buf);
  assert.deepEqual(clean.warnings, []);

  const block = clean.blocks.SupParams;
  const end = block.start + block.size;
  assert.equal(buf[end - 1], 0, "the fixture terminates SupParams.other");
  buf[end - 1] = 0x58; // 'X' instead of the final \0

  const broken = parseSor(buf);
  assert.equal(broken.sup.other.endsWith("X"), true, "the text is still returned");
  assert.equal(broken.warnings.length, 1);
  assert.match(broken.warnings[0], /SupParams\.other/);
  assert.match(broken.warnings[0], /не завершена/);
});

test("trailing bytes after the last block are a structural warning", () => {
  const buf = readFileSync(fixtures[0].path);
  const padded = Buffer.concat([buf, Buffer.from([0])]);
  const sor = parseSor(padded);

  // The Map still describes the whole trace and the stored CRC covers only
  // the declared bytes, so the trace is usable: report the tail, do not mark
  // the file as damaged.
  assert.equal(sor.checksumState, "ok-ccitt-false");
  assert.equal(sor.integrity, "warnings");
  assert.ok(sor.integrityIssues.some((i) => i.code === "trailing"));
});

test("DataPts and FxdParams point counts are compared", () => {
  const buf = Buffer.from(readFileSync(fixtures[0].path));
  const clean = parseSor(buf);
  const block = clean.blocks.FxdParams;
  let at = -1;
  for (let i = block.dataStart; i + 4 <= block.start + block.size; i++) {
    if (buf.readUInt32LE(i) === clean.fxd.numDataPoints) {
      at = i;
      break;
    }
  }
  assert.ok(at > 0, "numDataPoints field must be found in FxdParams");
  buf.writeUInt32LE(clean.fxd.numDataPoints + 1, at);

  // Real Anritsu traces (issue14/15) have exactly this mismatch and stay
  // readable, so it is a warning rather than damage.
  const sor = parseSor(reseal(buf));
  assert.equal(sor.checksumState, "ok-ccitt-false");
  assert.equal(sor.integrity, "warnings");
  assert.ok(sor.integrityIssues.some((i) => i.code === "points"));
});

test("an event outside the data window breaks the structure", () => {
  const buf = Buffer.from(readFileSync(fixtures[0].path));
  const clean = parseSor(buf);
  const block = clean.blocks.KeyEvents;
  // u16 count, then each event starts with u16 number and u32 distance.
  buf.writeUInt32LE(0x00ffffff, block.dataStart + 2 + 2);

  const sor = parseSor(reseal(buf));
  assert.equal(sor.checksumState, "ok-ccitt-false");
  assert.equal(sor.integrity, "broken");
  assert.ok(sor.integrityIssues.some((i) => i.code === "event-outside"));
});

