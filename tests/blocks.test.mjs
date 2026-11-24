import test from "node:test";
import assert from "node:assert/strict";

import { buildMap, crc16ccitt, readBlockTable } from "../exporter/src/blocks.mjs";
import { updateSor } from "../exporter/src/writer.mjs";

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
