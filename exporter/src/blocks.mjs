// Single source of truth for the SOR block table and CRC-16/CCITT.
// Both the parser and the writer go through this module: blocks are read once
// into {name, version, size, start, dataStart, body}; typed parsing is built on
// top, and writing reassembles only the blocks that changed.
import { SorError } from "./errors.mjs";

export const MAX_BLOCKS = 1024;

// CRC-16/CCITT (poly 0x1021) is written into the Cksum block. Vendors differ
// in the initial value: CCITT-FALSE starts at 0xFFFF, XMODEM at 0x0000. Both
// variants are empirical, confirmed on public Noyes and Anritsu files; see
// notes/05-sor-format.md. A file whose stored CRC matches neither is treated
// as "not confirmed", not as damaged.
export const CRC_VARIANTS = Object.freeze({
  "ccitt-false": 0xffff,
  xmodem: 0x0000,
});

export function crc16(buf, init = 0xffff) {
  let crc = init & 0xffff;
  for (const b of buf) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

// Kept for callers and tests that need the classic CCITT-FALSE value.
export function crc16ccitt(buf) {
  return crc16(buf, 0xffff);
}

// Name of the first known variant whose CRC matches `stored`, or null.
export function detectChecksumVariant(data, stored) {
  for (const [variant, init] of Object.entries(CRC_VARIANTS)) {
    if (crc16(data, init) === stored) return variant;
  }
  return null;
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

function readTable(buf, p0, format) {
  let p = p0;
  if (p + 8 > buf.length) throw new SorError("таблица блоков: заголовок обрезан");
  const version = buf.readUInt16LE(p); p += 2;
  const mapSize = buf.readUInt32LE(p); p += 4;
  const count = buf.readUInt16LE(p); p += 2;
  if (mapSize < 12 || mapSize > buf.length) {
    throw new SorError(`таблица блоков: некорректный размер ${mapSize}`);
  }
  if (count < 1 || count > MAX_BLOCKS + 1) {
    throw new SorError(`таблица блоков: некорректное число блоков ${count}`);
  }
  const entries = [];
  for (let i = 0; i < count - 1; i++) {
    const name = readCstrAt(buf, p);
    p = name.next;
    if (p + 6 > buf.length) throw new SorError("таблица блоков обрезана");
    const blockVersion = buf.readUInt16LE(p); p += 2;
    const size = buf.readUInt32LE(p); p += 4;
    if (!name.text) throw new SorError("таблица блоков: пустое имя блока");
    if (format === 2 && size < name.text.length + 1) {
      throw new SorError(`таблица блоков: блок ${name.text} короче своего имени`);
    }
    if (size > buf.length) throw new SorError(`таблица блоков: блок ${name.text} больше файла`);
    entries.push({ name: name.text, version: blockVersion, size });
  }
  const blocks = [];
  if (p > mapSize) throw new SorError("таблица блоков выходит за объявленный размер");
  let off = mapSize;
  for (const e of entries) {
    if (e.size > buf.length - off) throw new SorError(`таблица блоков: блок ${e.name} выходит за конец файла`);
    // v2 stores the block name inside the body; v1 has a table entry only and
    // the body starts with the first field.
    const nameBytes = format === 2 ? e.name.length + 1 : 0;
    blocks.push({
      ...e,
      start: off,
      dataStart: off + nameBytes,
      body: buf.subarray(off, off + e.size),
    });
    off += e.size;
  }
  return { format, version, mapSize, mapEnd: p, blocks };
}

// v2 files start with a "Map" block. v1 files (Bellcore 1.0) start with the
// format version number (100) followed by the same table layout, but without a
// Map body and without block names inside the bodies. Both are read here; only
// v2 can be written back.
export function readBlockTable(buf) {
  try {
    const head = readCstrAt(buf, 0);
    if (head.text === "Map") return readTable(buf, head.next, 2);
    if (buf.length >= 8) {
      const version = buf.readUInt16LE(0);
      if (version >= 100 && version < 200) return readTable(buf, 0, 1);
    }
    throw new SorError("неизвестный формат SOR: нет ни блока Map, ни таблицы v1");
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
export function assembleV2(version, blocks, { checksumVariant = "ccitt-false" } = {}) {
  const map = buildMap(version, blocks);
  let file = Buffer.concat([map, ...blocks.map((b) => b.body)]);
  if (blocks.at(-1)?.name === "Cksum") {
    const init = CRC_VARIANTS[checksumVariant] ?? CRC_VARIANTS["ccitt-false"];
    file = Buffer.concat([file, u16(crc16(file, init))]);
  }
  return file;
}

// Post-write self-check: the rebuilt file must parse, keep every unedited block
// byte-for-byte, and have a valid CRC. Anything else aborts the write.
export function verifyRebuild(original, out, allowed = new Set(), { checksumVariant } = {}) {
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
    const data = out.subarray(0, pos);
    const init = checksumVariant === undefined ? undefined : CRC_VARIANTS[checksumVariant];
    const matched =
      init !== undefined
        ? crc16(data, init) === stored
        : detectChecksumVariant(data, stored) !== null;
    if (!matched) {
      throw new SorError("самопроверка: CRC не совпадает с содержимым");
    }
  }
  return true;
}

