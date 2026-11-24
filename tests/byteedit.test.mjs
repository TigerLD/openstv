// Byte-level checks for metadata edits: untouched fields must keep their bytes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { updateSor, readMetadata } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const original = readFileSync(join(here, "fixtures", "small.sor"));

function crc16(buf) {
  let crc = 0xffff;
  for (const b of buf) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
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
  const count = buf.readUInt16LE(p + 2); p += 4;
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
  return { version, entries };
}

function assemble({ version, entries }) {
  const table = Buffer.concat(
    entries.map((e) =>
      Buffer.concat([
        Buffer.from(`${e.name}\0`, "latin1"),
        u16(e.version),
        u32(e.body.length + (e.name === "Cksum" ? 2 : 0)),
      ])
    )
  );
  const mapSize = 12 + table.length;
  const map = Buffer.concat([
    Buffer.from("Map\0", "latin1"),
    u16(version),
    u16(mapSize),
    u16(0), // high half of the u32 Map size
    u16(entries.length + 1),
    table,
  ]);
  let file = Buffer.concat([map, ...entries.map((e) => e.body)]);
  if (entries.at(-1).name === "Cksum") file = Buffer.concat([file, u16(crc16(file))]);
  return file;
}

function commentRange(genBody) {
  let p = 2;
  const skip = () => {
    while (genBody[p] !== 0) p++;
    p++;
  };
  skip(); // cableId
  skip(); // fiberId
  p += 4; // fiber type + wavelength
  skip(); // location A
  skip(); // location B
  skip(); // cable code / fiber type
  p += 10; // build condition + two user offsets
  skip(); // operator
  const start = p;
  while (genBody[p] !== 0) p++;
  return { start, end: p };
}

function withUtf8Comment(text) {
  const parsed = split(original);
  for (const e of parsed.entries) {
    if (e.name !== "GenParams") continue;
    const dataStart = e.body.indexOf(0) + 1;
    const data = e.body.subarray(dataStart);
    const { start, end } = commentRange(data);
    const patched = Buffer.concat([
      data.subarray(0, start),
      Buffer.from(text, "utf8"),
      Buffer.from([0]),
      data.subarray(end + 1),
    ]);
    e.body = Buffer.concat([e.body.subarray(0, dataStart), patched]);
  }
  return assemble(parsed);
}

function diffOffsets(a, b) {
  assert.equal(a.length, b.length);
  const out = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

test("UTF-8 comment is read back correctly and survives unrelated edits", () => {
  const buf = withUtf8Comment("Проверка П");
  assert.equal(parseSor(buf).gen.comment, "Проверка П");
  assert.equal(readMetadata(buf).comment, "Проверка П");

  const sor = parseSor(buf);
  const edited = updateSor(buf, { timestamp: sor.fxd.timestamp + 86400 });
  assert.equal(readMetadata(edited).comment, "Проверка П");
  assert.equal(parseSor(edited).fxd.timestamp, sor.fxd.timestamp + 86400);
});

test("editing only the date changes exactly 4 date bytes and 2 CRC bytes", () => {
  const buf = withUtf8Comment("Проверка П");
  const sor = parseSor(buf);
  const stamp = (sor.fxd.timestamp ^ 0x01010101) >>> 0;
  const edited = updateSor(buf, { timestamp: stamp });

  const diff = diffOffsets(buf, edited);
  assert.equal(diff.length, 6, `changed bytes: ${diff.join(",")}`);

  const dateStart = sor.blocks.FxdParams.dataStart;
  const dateBytes = diff.filter((p) => p >= dateStart && p < dateStart + 4);
  assert.equal(dateBytes.length, 4);
  assert.deepEqual(diff.slice(-2), [buf.length - 2, buf.length - 1]);
});

test("editing a cp1251 field leaves every other GenParams byte untouched", () => {
  const meta = readMetadata(original);
  const gen = parseSor(original).blocks.GenParams;
  const first = meta.comment[0];
  const next = (first === "X" ? "Y" : "X") + meta.comment.slice(1);
  const edited = updateSor(original, { comment: next });

  const diff = diffOffsets(original, edited);
  const withinGen = diff.filter((p) => p >= gen.dataStart && p < gen.start + gen.size);
  assert.ok(withinGen.length >= 1, "comment byte must change");
  const min = Math.min(...withinGen);
  const max = Math.max(...withinGen);
  assert.ok(max - min < Buffer.byteLength(next) + 2, "only the edited field changed");
  assert.equal(readMetadata(edited).comment, next);
});

test("new non-cp1251 text falls back to UTF-8 without loss", () => {
  const value = "Участок → 5";
  const edited = updateSor(original, { comment: value });
  assert.equal(parseSor(edited).gen.comment, value);
});
