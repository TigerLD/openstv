import test from "node:test";
import assert from "node:assert/strict";

import { buildMap, crc16ccitt, readBlockTable } from "../exporter/src/blocks.mjs";
import { createSor } from "../exporter/src/generator.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { readMetadata, rewriteSor, updateSor } from "../exporter/src/writer.mjs";

test("crc16ccitt matches the CRC-16/CCITT-FALSE reference value", () => {
  assert.equal(crc16ccitt(Buffer.from("123456789", "latin1")), 0x29b1);
});

test("Map size is a u32: tables above 64 KiB are written and read back", () => {
  const blocks = [];
  for (let i = 0; i < 1024; i++) {
    const name = `V${String(i).padStart(60, "0")}`;
    blocks.push({ name, version: 1, body: Buffer.concat([Buffer.from(`${name}\0`, "latin1"), Buffer.from([i & 0xff])]) });
  }
  const map = buildMap(200, blocks);
  assert.ok(map.readUInt32LE(6) > 0xffff, "mapSize must exceed u16");
  assert.equal(map.readUInt16LE(10), blocks.length + 1);

  const file = Buffer.concat([map, ...blocks.map((b) => b.body)]);
  const table = readBlockTable(file);
  assert.equal(table.format, 2);
  assert.equal(table.blocks.length, 1024);
  assert.equal(table.mapSize, map.length);
});

test("writer rebuilds a file without Cksum and keeps the u32 Map size", () => {
  const blocks = [];
  for (let i = 0; i < 1024; i++) {
    const name = `V${String(i).padStart(60, "0")}`;
    blocks.push({ name, version: 1, body: Buffer.concat([Buffer.from(`${name}\0`, "latin1"), Buffer.from([i & 0xff])]) });
  }
  const file = Buffer.concat([buildMap(200, blocks), ...blocks.map((b) => b.body)]);
  const out = updateSor(file, {});
  assert.equal(Buffer.compare(out, file), 0);
});

test("L-1: an empty Cksum block is rebuilt with a valid CRC", () => {
  const full = Buffer.from(
    createSor({ rangeM: 2000, points: 500, events: [{ distanceM: 700, spliceLossDb: 0.2 }] })
  );
  const table = readBlockTable(full);
  const cksum = table.blocks.find((b) => b.name === "Cksum");
  assert.ok(cksum, "the generated file has a Cksum block");
  const nameAt = full.indexOf(Buffer.from("Cksum\0", "latin1"));
  full.writeUInt32LE(0, nameAt + "Cksum\0".length + 2);
  const empty = full.subarray(0, cksum.start);
  assert.equal(readBlockTable(empty).blocks.find((b) => b.name === "Cksum").size, 0);
  assert.ok(parseSor(empty).integrityIssues.some((i) => i.code === "cksum-size"));

  const updated = updateSor(empty, { comment: "edited" });
  const parsed = parseSor(updated);
  assert.equal(parsed.checksumState, "ok-ccitt-false");
  assert.deepEqual(parsed.integrityIssues, []);
  assert.equal(readMetadata(updated).comment, "edited");

  const rewritten = rewriteSor(empty, {
    mark: { version: "1.8.1", date: "2026-12-01T00:00:00.000Z", operations: "event-edit" },
  });
  const reparsed = parseSor(rewritten);
  assert.equal(reparsed.checksumState, "ok-ccitt-false");
  assert.deepEqual(reparsed.integrityIssues, []);
  assert.match(reparsed.sup.other, /изменено OpenSTV 1\.8\.1/);
});
