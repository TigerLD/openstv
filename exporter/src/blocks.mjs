// Single source of truth for the SOR block table and CRC-16/CCITT.
// Both the parser and the writer go through this module: blocks are read once
// into {name, version, size, start, dataStart, body}; typed parsing is built on
// top, and writing reassembles only the blocks that changed.
import { SorError } from "./errors.mjs";

export const MAX_BLOCKS = 1024;

// CRC-16 (poly 0x1021, MSB-first, xorout 0x0000) is written into the Cksum
// block. Vendors differ in the initial value and in the bytes covered:
//   ccitt-false - init 0xFFFF over the whole file up to the CRC field;
//   xmodem      - init 0x0000 over the same range;
//   exfo        - init 0x2226 over the file up to the Cksum block start, i.e.
//                 without the "Cksum\0" header.
// All three are empirical, confirmed on public files only (see
// notes/05-sor-format.md). A stored value that matches none is reported as
// "not confirmed", never as damage.
export const CRC_VARIANTS = Object.freeze({
  "ccitt-false": Object.freeze({ init: 0xffff, range: "file" }),
  xmodem: Object.freeze({ init: 0x0000, range: "file" }),
  exfo: Object.freeze({ init: 0x2226, range: "cksum" }),
});

// 0x0000 in the CRC field means the instrument does not compute a CRC
// (FiberCloud FC3200). It is checked before the variants and is not a mismatch.
export const CHECKSUM_NOT_WRITTEN = "not-written";

// A 256-entry table keeps the hot loop to one lookup per byte: full files are
// re-read for every variant when a trace is opened, so the bit-by-bit loop was
// measurable on 50 km traces. The polynomial and result are unchanged.
const CRC16_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n << 8;
    for (let i = 0; i < 8; i++) {
      c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
    }
    table[n] = c;
  }
  return table;
})();

export function crc16(buf, init = 0xffff) {
  let crc = init & 0xffff;
  for (const b of buf) {
    crc = ((crc << 8) ^ CRC16_TABLE[((crc >>> 8) ^ b) & 0xff]) & 0xffff;
  }
  return crc;
}

// Kept for callers and tests that need the classic CCITT-FALSE value.
export function crc16ccitt(buf) {
  return crc16(buf, 0xffff);
}

// Name of the variant whose CRC matches `stored`, CHECKSUM_NOT_WRITTEN for a
// zero field, or null when no known variant reproduces the value. `variants`
// lets the caller pass values it already computed instead of reading the file
// once more for every variant.
export function detectChecksumVariant(buf, cksum, stored, variants = null) {
  if (stored === 0) return CHECKSUM_NOT_WRITTEN;
  for (const variant of Object.keys(CRC_VARIANTS)) {
    const value = variants?.[variant] ?? crcVariantValue(buf, cksum, variant);
    if (value === stored) return variant;
  }
  return null;
}

// Last byte covered by a variant: the CRC field itself (including the block
// header) or, for EXFO, the start of the Cksum block.
export function checksumRangeEnd(cksum, variant) {
  const spec = CRC_VARIANTS[variant];
  if (!spec) return null;
  return spec.range === "cksum" ? cksum.start : cksum.dataStart;
}

// CRC value a variant produces for a parsed file, or null for an unknown name.
export function crcVariantValue(buf, cksum, variant) {
  const spec = CRC_VARIANTS[variant];
  if (!spec) return null;
  return crc16(buf.subarray(0, checksumRangeEnd(cksum, variant)), spec.init);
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
    // v2 keeps the block name inside the body, so a non-empty body must be at
    // least the name plus its NUL. Some Wavetek/JDSU/Viavi MTS 5100 files
    // declare a block with size 0 instead: the name lives only in the Map and
    // the body is absent. That is not a short block and must stay readable.
    if (format === 2 && size !== 0 && size < name.text.length + 1) {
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
    // the body starts with the first field. An empty v2 block has no body at
    // all, so its data starts where the block starts.
    const nameBytes = format === 2 && e.size > 0 ? e.name.length + 1 : 0;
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
// the block name only. The CRC is appended after it; the covered range and the
// initial value come from the variant, and "not-written" keeps the field zero.
export function assembleV2(version, blocks, { checksumVariant = "ccitt-false" } = {}) {
  const map = buildMap(version, blocks);
  let file = Buffer.concat([map, ...blocks.map((b) => b.body)]);
  const last = blocks.at(-1);
  if (last?.name === "Cksum") {
    let crc = 0;
    if (checksumVariant !== CHECKSUM_NOT_WRITTEN) {
      const spec = CRC_VARIANTS[checksumVariant] ?? CRC_VARIANTS["ccitt-false"];
      const cksumStart = file.length - last.body.length;
      const end = spec.range === "cksum" ? cksumStart : file.length;
      crc = crc16(file.subarray(0, end), spec.init);
    }
    file = Buffer.concat([file, u16(crc)]);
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
    if (checksumVariant === CHECKSUM_NOT_WRITTEN) {
      if (stored !== 0) throw new SorError("самопроверка: поле CRC должно остаться нулевым");
    } else if (checksumVariant !== undefined) {
      const expected = crcVariantValue(out, cksum, checksumVariant);
      if (expected === null || expected !== stored) {
        throw new SorError("самопроверка: CRC не совпадает с содержимым");
      }
    } else {
      const variant = detectChecksumVariant(out, cksum, stored);
      if (variant === null || variant === CHECKSUM_NOT_WRITTEN) {
        throw new SorError("самопроверка: CRC не совпадает с содержимым");
      }
    }
  }
  return true;
}

