import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor, SorError } from "../exporter/src/sor.mjs";
import { updateSor, readTraceData, rewriteSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const original = readFileSync(joinPath(here, "fixtures", "small.sor"));

function crc16(buf) {
  let crc = 0xffff;
  for (const b of buf) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}
const cstr = (s) => Buffer.concat([Buffer.from(s, "latin1"), Buffer.from([0])]);
const u16 = (v) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v & 0xffff);
  return b;
};
const u32 = (v) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0);
  return b;
};

// Minimal v2 reader/writer used only to inject a vendor block into a fixture.
function split(buf) {
  let p = 0;
  const readCstr = () => {
    const start = p;
    while (buf[p] !== 0) p++;
    p++;
    return buf.toString("latin1", start, p - 1);
  };
  assert.equal(readCstr(), "Map");
  const version = buf.readUInt16LE(p); p += 2;
  const mapSize = buf.readUInt16LE(p); p += 2;
  const unknown = buf.readUInt16LE(p); p += 2;
  const count = buf.readUInt16LE(p); p += 2;
  const entries = [];
  for (let i = 0; i < count - 1; i++) {
    const name = readCstr();
    const ver = buf.readUInt16LE(p); p += 2;
    const size = buf.readUInt32LE(p); p += 4;
    entries.push({ name, version: ver, size });
  }
  let off = mapSize;
  for (const e of entries) {
    e.body = buf.subarray(off, off + e.size);
    if (e.name === "Cksum") e.body = e.body.subarray(0, e.body.length - 2);
    off += e.size;
  }
  return { version, unknown, entries };
}

function assemble(parts, mapVersion) {
  const entriesBuf = Buffer.concat(
    parts.map((e) => Buffer.concat([cstr(e.name), u16(e.version), u32(e.body.length + (e.name === "Cksum" ? 2 : 0))]))
  );
  const mapSize = 12 + entriesBuf.length;
  const map = Buffer.concat([
    Buffer.from("Map\0", "latin1"),
    u16(mapVersion),
    u16(mapSize),
    u16(0),
    u16(parts.length + 1),
    entriesBuf,
  ]);
  const bodies = parts.map((e, i) =>
    e.name === "Cksum" && i !== parts.length - 1 ? Buffer.concat([e.body, Buffer.alloc(2)]) : e.body
  );
  let file = Buffer.concat([map, ...bodies]);
  if (parts.at(-1).name === "Cksum") {
    const crc = crc16(file);
    file = Buffer.concat([file, u16(crc)]);
  }
  return file;
}

function withVendor(insertLast = true) {
  const { version, entries } = split(original);
  const vendor = { name: "VendorX", version: 1, body: Buffer.concat([cstr("VendorX"), Buffer.from("HELLO", "latin1")]) };
  const cksumIdx = entries.findIndex((e) => e.name === "Cksum");
  const copy = entries.map((e) => ({ name: e.name, version: e.version, body: e.body }));
  copy.splice(insertLast ? cksumIdx : cksumIdx + 1, 0, vendor);
  return assemble(copy, version);
}

test("unknown vendor blocks survive a metadata edit byte-for-byte", () => {
  const buf = withVendor(true);
  const before = parseSor(buf);
  assert.equal(before.checksum?.match, true);

  const out = updateSor(buf, { comment: "changed" });
  const after = parseSor(out);
  assert.equal(after.checksum?.match, true);
  assert.ok(out.includes(Buffer.from("VendorX\0HELLO", "latin1")));
});

test("Cksum that is not the last block is rejected on write", () => {
  const bad = withVendor(false);
  assert.throws(() => updateSor(bad, {}), (e) => e instanceof SorError && /последним/.test(e.message));
});

test("readTraceData reports the scale factor stored in the file", () => {
  const { version, entries } = split(original);
  const copy = entries.map((e) => ({ name: e.name, version: e.version, body: Buffer.from(e.body) }));
  const dataPts = copy.find((e) => e.name === "DataPts");
  // Body starts with "DataPts\0" (8), then u32 N, i16 traces, u32 N2, u16 scale.
  dataPts.body.writeUInt16LE(2000, 8 + 4 + 2 + 4);
  const buf = assemble(copy, version);
  const data = readTraceData(buf);
  assert.equal(data.scaleRaw, 2000);
  assert.equal(data.countsPerDb, 2000);
  assert.equal(parseSor(buf).checksum.match, true);
});

test("readTraceData accepts a mismatched n2 and the rewrite heals it", () => {
  const { version, entries } = split(original);
  const copy = entries.map((e) => ({ name: e.name, version: e.version, body: Buffer.from(e.body) }));
  const dataPts = copy.find((e) => e.name === "DataPts");
  const n = dataPts.body.readUInt32LE(8);
  dataPts.body.writeUInt32LE(n + 1, 14); // n2 after "DataPts\0", n, numTraces
  const buf = assemble(copy, version);
  const before = parseSor(buf);
  assert.ok(
    before.integrityIssues.some((i) => i.code === "points-declared"),
    "the parser reports the disagreement as a warning"
  );
  assert.equal(before.integrity, "warnings");

  const data = readTraceData(buf);
  assert.equal(data.n, n);
  assert.equal(data.n2Mismatch, true);
  assert.equal(data.raw.length, n);

  const out = rewriteSor(buf, { data });
  const after = parseSor(out);
  assert.equal(after.integrity, "ok");
  assert.equal(after.integrityIssues.some((i) => i.code === "points-declared"), false);
  assert.equal(readTraceData(out).n2Mismatch, false);
});

test("trace level reference is the instrument noise floor when set", () => {
  const { version, entries } = split(original);
  const copy = entries.map((e) => ({ name: e.name, version: e.version, body: Buffer.from(e.body) }));
  const fxd = copy.find((e) => e.name === "FxdParams");
  // Walk the v2 FxdParams body up to noiseFloorLevel.
  let p = "FxdParams\0".length;
  p += 4 + 2 + 2 + 4 + 4; // date, units, wavelength, offsets
  const pwCount = fxd.body.readUInt16LE(p); p += 2 + pwCount * 2;
  p += 4 + 4 + 4 + 2 + 4 + 2 + 4 + 4 + 4; // spacing..front panel offset
  const oldRef = fxd.body.readUInt16LE(p);
  const newRef = oldRef > 1000 ? oldRef - 1000 : oldRef + 1000;
  fxd.body.writeUInt16LE(newRef, p);

  const before = parseSor(original);
  const after = parseSor(assemble(copy, version));
  assert.equal(after.fxd.noiseFloorLevel, newRef);
  assert.equal(after.data.ref, newRef);
  assert.equal(after.checksum.match, true);
  const delta = (newRef - oldRef) / after.data.countsPerDb;
  assert.ok(Math.abs((after.data.points[10] - before.data.points[10]) - delta) < 1e-9);
});

function cstrEnd(buf, start) {
  let p = start;
  while (p < buf.length && buf[p] !== 0) p++;
  return p + 1;
}

test("wavelength accepts both plain nm and 0.1 nm encodings", () => {
  for (const raw of [1310, 13100]) {
    const { version, entries } = split(original);
    const copy = entries.map((e) => ({ name: e.name, version: e.version, body: Buffer.from(e.body) }));

    const gen = copy.find((e) => e.name === "GenParams");
    // "GenParams\0" + language(2) + cable cstr + fiber cstr + fiber type(2).
    let p = "GenParams\0".length + 2;
    p = cstrEnd(gen.body, p);
    p = cstrEnd(gen.body, p);
    gen.body.writeUInt16LE(raw, p + 2);

    const fxd = copy.find((e) => e.name === "FxdParams");
    // "FxdParams\0" + date(4) + units(2).
    fxd.body.writeUInt16LE(raw, "FxdParams\0".length + 4 + 2);

    const sor = parseSor(assemble(copy, version));
    assert.equal(sor.gen.wavelengthNm, 1310, `GenParams raw ${raw}`);
    assert.equal(sor.fxd.wavelengthNm, 1310, `FxdParams raw ${raw}`);
    assert.equal(sor.checksum.match, true);
  }
});
