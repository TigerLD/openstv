// Single source of truth for the SOR block table and CRC-16/CCITT.
// Both the parser and the writer go through this module: blocks are read once
// into {name, version, size, start, dataStart, body}; typed parsing is built on
// top, and writing reassembles only the blocks that changed.
import { SorError } from "./errors.mjs";

export const MAX_BLOCKS = 1024;

export function crc16ccitt(buf) {
  let crc = 0xffff;
  for (const b of buf) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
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

function readCstrAt(buf, p) {
  const start = p;
  while (p < buf.length && buf[p] !== 0) p++;
  if (p >= buf.length) throw new SorError("строка не завершена нулём (обрезанный файл)");
  return { text: buf.toString("latin1", start, p), next: p + 1 };
}

function readMap2(buf, p0) {
  let p = p0;
  if (p + 8 > buf.length) throw new SorError("Map: заголовок обрезан");
  const version = buf.readUInt16LE(p); p += 2;
  const mapSize = buf.readUInt32LE(p); p += 4;
  const count = buf.readUInt16LE(p); p += 2;
  if (mapSize < 12 || mapSize > buf.length) {
    throw new SorError(`Map: некорректный размер ${mapSize}`);
  }
  if (count < 1 || count > MAX_BLOCKS + 1) {
    throw new SorError(`Map: некорректное число блоков ${count}`);
  }
  const entries = [];
  for (let i = 0; i < count - 1; i++) {
    const name = readCstrAt(buf, p);
    p = name.next;
    if (p + 6 > buf.length) throw new SorError("Map: таблица блоков обрезана");
    const blockVersion = buf.readUInt16LE(p); p += 2;
    const size = buf.readUInt32LE(p); p += 4;
    if (!name.text) throw new SorError("Map: пустое имя блока");
    if (size < name.text.length + 1) throw new SorError(`Map: блок ${name.text} короче своего имени`);
    if (size > buf.length) throw new SorError(`Map: блок ${name.text} больше файла`);
    entries.push({ name: name.text, version: blockVersion, size });
  }
  const blocks = [];
  if (p > mapSize) throw new SorError("Map: таблица блоков выходит за размер Map");
  let off = mapSize;
  for (const e of entries) {
    if (e.size > buf.length - off) throw new SorError(`Map: блок ${e.name} выходит за конец файла`);
    blocks.push({
      ...e,
      start: off,
      dataStart: off + e.name.length + 1,
      body: buf.subarray(off, off + e.size),
    });
    off += e.size;
  }
  return { format: 2, version, mapSize, mapEnd: p, blocks };
}

function readV1(buf) {
  const names = ["GenParams", "SupParams", "FxdParams", "KeyEvents", "DataPts", "Cksum"];
  const blocks = [];
  let start = 0;
  for (const expected of names) {
    const head = readCstrAt(buf, start);
    if (head.text !== expected) break;
    let p = head.next;
    if (p + 4 > buf.length) throw new SorError(`v1: заголовок блока ${head.text} обрезан`);
    const version = buf.readUInt16LE(p); p += 2;
    const size = buf.readUInt16LE(p); p += 2;
    if (size < head.text.length + 1 || size > buf.length - start) {
      throw new SorError(`v1: блок ${head.text} выходит за конец файла`);
    }
    blocks.push({
      name: head.text,
      version,
      size,
      start,
      dataStart: p,
      body: buf.subarray(start, start + size),
    });
    start += size;
  }
  return { format: 1, blocks };
}

// v2 files start with a "Map" block; v1 files start with GenParams.
export function readBlockTable(buf) {
  try {
    const head = readCstrAt(buf, 0);
    return head.text === "Map" ? readMap2(buf, head.next) : readV1(buf);
  } catch (e) {
    if (e instanceof SorError) throw e;
    throw new SorError(`не удалось разобрать структуру файла: ${e.message}`);
  }
}

// Map block: "Map\0" + u16 version + u32 total size + u16 block count
// (including Map itself) + entries {name\0, u16 version, u32 size}.
export function buildMap(version, blocks) {
  const entries = blocks.map((b) => {
    const crcExtra = b.name === "Cksum" ? 2 : 0;
    return Buffer.concat([
      Buffer.from(`${b.name}\0`, "latin1"),
      u16(b.version ?? 1),
      u32(b.body.length + crcExtra),
    ]);
  });
  const table = Buffer.concat(entries);
  const mapSize = 12 + table.length;
  return Buffer.concat([
    Buffer.from("Map\0", "latin1"),
    u16(version),
    u32(mapSize),
    u16(blocks.length + 1),
    table,
  ]);
}

// Rebuild a v2 file. The Cksum block must be last and its body must contain
// the block name only; the CRC is appended over every preceding byte.
export function assembleV2(version, blocks) {
  const map = buildMap(version, blocks);
  let file = Buffer.concat([map, ...blocks.map((b) => b.body)]);
  if (blocks.at(-1)?.name === "Cksum") {
    file = Buffer.concat([file, u16(crc16ccitt(file))]);
  }
  return file;
}

// Post-write self-check: the rebuilt file must parse, keep every unedited block
// byte-for-byte, and have a valid CRC. Anything else aborts the write.
export function verifyRebuild(original, out, allowed = new Set()) {
  const before = readBlockTable(original);
  const after = readBlockTable(out);
  if (after.format !== before.format) {
    throw new SorError("самопроверка: формат файла изменился");
  }
  if (after.blocks.length !== before.blocks.length) {
    throw new SorError("самопроверка: изменилось число блоков");
  }
  const written = new Map(after.blocks.map((b) => [b.name, b.body]));
  for (const b of before.blocks) {
    if (allowed.has(b.name)) continue;
    const next = written.get(b.name);
    if (!next || Buffer.compare(b.body, next) !== 0) {
      throw new SorError(`самопроверка: блок ${b.name} изменился неожиданно`);
    }
  }
  const cksum = after.blocks.find((b) => b.name === "Cksum");
  if (cksum) {
    const pos = cksum.dataStart;
    if (pos + 2 > out.length) throw new SorError("самопроверка: блок Cksum обрезан");
    const stored = out.readUInt16LE(pos);
    const calculated = crc16ccitt(out.subarray(0, pos));
    if (stored !== calculated) {
      throw new SorError("самопроверка: CRC не совпадает с содержимым");
    }
  }
  return true;
}

