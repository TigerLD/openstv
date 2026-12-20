// SOR writer: edit metadata blocks and rebuild the file with a fresh CRC.
// Only v2 files are rewritten; block names and order are preserved.
import { decodeField, encodeField } from "./text.mjs";
import { SorError } from "./errors.mjs";
import { assembleV2, CHECKSUM_NOT_WRITTEN, detectChecksumVariant, readBlockTable, verifyRebuild } from "./blocks.mjs";

const MAX_POINTS = 5_000_000;

const cstr = (s) => Buffer.concat([encodeField(s), Buffer.from([0])]);

function u16(v) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v & 0xffff);
  return b;
}
function i16(v) {
  const b = Buffer.alloc(2);
  b.writeInt16LE(v | 0);
  return b;
}
function u32(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0);
  return b;
}
function i32(v) {
  const b = Buffer.alloc(4);
  b.writeInt32LE(v | 0);
  return b;
}

// SOR fields have fixed widths. A value outside the range used to reach the
// Buffer writer, where Node threw a bare RangeError ("Received 46902") that the
// caller could not relate to a field. Validate first and name the field.
function checkInt(field, value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    throw new SorError(`поле ${field} = ${value} вне диапазона ${min}..${max}`);
  }
  return n;
}
const asI16 = (field, value) => checkInt(field, value, -32768, 32767);
const asU16 = (field, value) => checkInt(field, value, 0, 65535);
const asI32 = (field, value) => checkInt(field, value, -2147483648, 2147483647);
const asU32 = (field, value) => checkInt(field, value, 0, 4294967295);

// Split a v2 file into ordered blocks; the parser uses the same table reader.
function readBlocks(buf) {
  if (buf.length < 4 || buf.toString("latin1", 0, 4) !== "Map\0") {
    throw new SorError("SOR v1 не поддерживается: запись возможна только для Bellcore 2.0 (блок Map)");
  }
  const table = readBlockTable(buf);
  if (table.format !== 2) {
    throw new SorError("SOR v1 не поддерживается: запись возможна только для Bellcore 2.0 (блок Map)");
  }
  return table;
}

// Cksum must be unique and last: the CRC covers every byte before it.
function cksumIndex(blocks) {
  const idx = [];
  blocks.forEach((b, i) => {
    if (b.name === "Cksum") idx.push(i);
  });
  if (idx.length > 1) throw new SorError("несколько блоков Cksum не поддерживаются");
  if (idx.length === 1 && idx[0] !== blocks.length - 1) {
    throw new SorError("блок Cksum должен быть последним");
  }
  return idx.length ? idx[0] : -1;
}

// The CRC variant is vendor-specific. Keep the one the source file actually
// used, including EXFO (different range) and FC3200 (no CRC at all). If the
// stored value matches nothing, write CCITT-FALSE and record that the source
// was vendor-specific, so the caller can warn the user.
function checksumPlan(buf, table, { recalcCrc = false } = {}) {
  const cksum = table.blocks.find((b) => b.name === "Cksum");
  if (!cksum) {
    return { variant: "ccitt-false", source: "missing", stored: null, pos: null };
  }
  const pos = cksum.dataStart;
  if (pos + 2 > buf.length || pos + 2 > cksum.start + cksum.size) {
    return { variant: "ccitt-false", source: "vendor", stored: null, pos };
  }
  const stored = buf.readUInt16LE(pos);
  const detected = detectChecksumVariant(buf, cksum, stored);
  if (detected === CHECKSUM_NOT_WRITTEN) {
    if (!recalcCrc) {
      return { variant: CHECKSUM_NOT_WRITTEN, source: "not-written", stored, pos };
    }
    // The user asked to fill in a CRC that the instrument never wrote.
    return { variant: "ccitt-false", source: "not-written", stored, pos };
  }
  return {
    variant: detected ?? "ccitt-false",
    source: detected === "exfo" ? "exfo" : detected ? "standard" : "vendor",
    stored,
    pos,
  };
}

// Bytes outside the Map (some instruments append a partial Cksum header or
// other data after the last block). They are kept verbatim when rebuilding:
// an edit must not silently drop source bytes.
function trailingBytes(buf, table) {
  let total = table.mapSize;
  for (const b of table.blocks) total += b.size;
  return total < buf.length ? buf.subarray(total) : null;
}
function withTrailing(file, tail) {
  return tail ? Buffer.concat([file, tail]) : file;
}

// Buffers are extensible: keep the write diagnostics next to the bytes without
// changing the return type every caller already relies on.
function withChecksumInfo(result, plan) {
  // The old Cksum position is useless after a rebuild: the block table and all
  // offsets may shift when the file grows or shrinks. Re-read the new file and
  // compare the CRC that was actually written with the source value.
  let recalculated = false;
  const table = readBlockTable(result);
  const cksum = table.blocks.find((b) => b.name === "Cksum");
  if (cksum) {
    const pos = cksum.dataStart;
    if (pos + 2 <= cksum.start + cksum.size && pos + 2 <= result.length) {
      const written = result.readUInt16LE(pos);
      recalculated = plan.stored === null || written !== plan.stored;
    }
  }
  Object.defineProperty(result, "checksumVariant", { value: plan.variant, enumerable: false });
  Object.defineProperty(result, "crcSource", { value: plan.source, enumerable: false });
  Object.defineProperty(result, "crcRecalculated", { value: recalculated, enumerable: false });
  return result;
}

function patchFxd(data, { timestamp, ior, pulseNs, averagingTimeS }) {
  if (
    timestamp === undefined &&
    ior === undefined &&
    pulseNs === undefined &&
    averagingTimeS === undefined
  ) {
    return null;
  }
  const d = Buffer.from(data);
  if (timestamp !== undefined) {
    const ts = Number(timestamp);
    if (!Number.isInteger(ts) || ts < 0 || ts > 0xffffffff) {
      throw new RangeError(`timestamp ${timestamp} is outside 0..4294967295`);
    }
    d.writeUInt32LE(ts, 0);
  }
  const pwCount = d.readUInt16LE(16);
  const pwOff = 18;
  const nOff = pwOff + pwCount * 2 + 4; // sample spacing + num points
  if (ior !== undefined) d.writeUInt32LE(Math.round(ior * 1e5) >>> 0, nOff + 4);
  if (pulseNs !== undefined && pwCount > 0) {
    d.writeUInt16LE(Math.round(pulseNs) & 0xffff, pwOff);
  }
  if (averagingTimeS !== undefined) {
    const avgOff = nOff + 14;
    if (avgOff + 2 <= d.length) {
      d.writeUInt16LE(Math.round(averagingTimeS * 10) & 0xffff, avgOff);
    }
  }
  return d;
}

// SupParams is a fixed list of NUL-terminated strings. The "other" field is a
// free-form place for tool remarks; the original text is always kept and the
// new remark is appended, never substituted.
const SUP_FIELDS = ["supplier", "otdr", "otdrSerial", "module", "moduleSerial", "software", "other"];

function readSupFields(data) {
  const fields = [];
  let p = 0;
  for (const name of SUP_FIELDS) {
    const start = p;
    while (p < data.length && data[p] !== 0) p++;
    fields.push({ name, start, end: p, text: decodeField(data.subarray(start, p)) });
    if (p < data.length) p++;
  }
  return { fields, tail: data.subarray(p) };
}

export function markLine({ version, date, operations, params, autodetect } = {}) {
  const stamp = date ? String(date) : new Date().toISOString();
  const ops = Array.isArray(operations) ? operations.filter(Boolean).join("+") : String(operations ?? "").trim();
  if (autodetect === true || ops === "detect") {
    // The automatic event table is a separate remark, not an edit: the
    // instrument data is untouched, only the event table was replaced by the
    // detector's estimate. The settings let a reviewer reproduce it.
    const suffix = params ? `, ${String(params).replace(/[;\r\n]+/g, " ").trim()}` : "";
    return `автопоиск OpenSTV ${version ?? ""}, op=detect${suffix}`;
  }
  // The operation is stored as a stable code (metadata, measure, event-edit,
  // ...) and translated when the notice is shown; Russian text in older files
  // is still recognised by notices.mjs.
  const coded = ops !== "" && ops.split("+").every((code) => /^[a-z0-9-]+$/i.test(code));
  const suffix = !ops ? "" : coded ? `, op=${ops}` : `, ${ops}`;
  return `изменено OpenSTV ${version ?? ""}, ${stamp}${suffix}`;
}

const MAX_MARK_LINES = 8;
const MAX_OTHER_CHARS = 900;

function operationCodes(segment) {
  const m = /op=([a-z0-9+-]+)/i.exec(segment);
  if (m) return new Set(m[1].toLowerCase().split("+").filter(Boolean));
  // Legacy Russian operation names written by versions before the code field.
  const codes = new Set();
  if (/автопоиск/i.test(segment)) codes.add("detect");
  if (/правка событий|правка потерь/i.test(segment)) codes.add("event-edit");
  if (/обрезка/i.test(segment)) codes.add("crop");
  if (/шумоподавление/i.test(segment)) codes.add("denoise");
  if (/правка графика/i.test(segment)) codes.add("visual");
  if (/параметры измерения/i.test(segment)) codes.add("measure");
  if (/пакетное преобразование/i.test(segment)) codes.add("transform");
  return codes;
}

function patchSup(data, mark) {
  const { fields, tail } = readSupFields(data);
  const line = markLine(mark);
  const other = fields.find((f) => f.name === "other");
  if (!other) return null;
  const original = other.text;
  if (original.includes(line)) return null;

  const nextOps = operationCodes(line);
  const parts = original ? original.split(/;\s*/).filter(Boolean) : [];
  // One record per operation: a repeated measure/crop replaces its predecessor
  // instead of growing the history without bound.
  const kept = parts.filter((part) => {
    const codes = operationCodes(part);
    return ![...codes].some((code) => nextOps.has(code));
  });
  kept.push(line);

  // Keep only the newest OpenSTV records when the history is long; unrelated
  // notes written by the instrument or the user are preserved.
  const markIndexes = [];
  kept.forEach((part, i) => {
    if (/изменено OpenSTV|автопоиск OpenSTV/i.test(part)) markIndexes.push(i);
  });
  while (markIndexes.length > MAX_MARK_LINES) {
    kept.splice(markIndexes.shift(), 1);
    for (let i = 0; i < markIndexes.length; i++) markIndexes[i] -= 1;
  }
  let nextOther = kept.join("; ");
  while (nextOther.length > MAX_OTHER_CHARS && markIndexes.length > 1) {
    kept.splice(markIndexes.shift(), 1);
    for (let i = 0; i < markIndexes.length; i++) markIndexes[i] -= 1;
    nextOther = kept.join("; ");
  }
  const out = [];
  for (const field of fields) {
    const bytes = field.name === "other"
      ? encodeField(nextOther, data.subarray(field.start, field.end))
      : data.subarray(field.start, field.end);
    out.push(bytes, Buffer.from([0]));
  }
  out.push(tail);
  return Buffer.concat(out);
}

// Replace selected SupParams values (supplier, serials, software) while leaving
// every other field byte-identical. Used by the anonymiser and metadata edits.
function patchSupValues(data, edits) {
  const { fields, tail } = readSupFields(data);
  let changed = false;
  const out = [];
  for (const field of fields) {
    const original = data.subarray(field.start, field.end);
    let bytes = original;
    if (edits[field.name] !== undefined) {
      const next = String(edits[field.name] ?? "");
      if (next !== field.text) {
        bytes = encodeField(next, original);
        changed = true;
      }
    }
    out.push(bytes, Buffer.from([0]));
  }
  out.push(tail);
  return changed ? Buffer.concat(out) : null;
}


// Locate GenParams fields without rebuilding the block. Unedited fields keep
// their original bytes, including their original encoding.
function readGenFields(data) {
  if (data.length < 2) throw new SorError("GenParams: блок короче заголовка");
  const fields = [];
  let p = 2;
  const readCstr = (name) => {
    const start = p;
    while (p < data.length && data[p] !== 0) p++;
    if (p >= data.length) throw new SorError(`GenParams: поле ${name} не завершено нулём`);
    fields.push({ name, start, end: p, text: decodeField(data.subarray(start, p)) });
    p++;
  };
  const readRaw = (name, size) => {
    if (p + size > data.length) throw new SorError(`GenParams: поле ${name} обрезано`);
    const raw = data.subarray(p, p + size);
    const value =
      name === "buildCondition"
        ? raw.toString("latin1")
        : size === 2
          ? raw.readUInt16LE(0)
          : raw.readInt32LE(0);
    fields.push({ name, start: p, end: p + size, raw, value });
    p += size;
  };
  for (const name of ["cableId", "fiberId"]) readCstr(name);
  readRaw("fiberTypeRaw", 2);
  readRaw("wavelengthRaw", 2);
  for (const name of ["locationA", "locationB", "cableCodeFiberType"]) readCstr(name);
  readRaw("buildCondition", 2);
  readRaw("userOffset", 4);
  readRaw("userOffsetDistance", 4);
  for (const name of ["operator", "comment"]) readCstr(name);
  return { fields, language: data.toString("latin1", 0, 2) };
}

function rawFieldBytes(name, value, size) {
  const buf = Buffer.alloc(size);
  if (name === "buildCondition") buf.write(String(value ?? "").padEnd(2, " ").slice(0, 2), 0, "latin1");
  else if (size === 2) buf.writeUInt16LE(Number(value) & 0xffff, 0);
  else buf.writeInt32LE(Number(value) | 0, 0);
  return buf;
}

// Returns a patched GenParams body, or null when no field actually changes.
function patchGen(data, edits) {
  const { fields, language } = readGenFields(data);
  const langBytes =
    edits.language === undefined
      ? Buffer.from(language, "latin1")
      : Buffer.from(String(edits.language).padEnd(2, " ").slice(0, 2), "latin1");
  let changed = !langBytes.equals(Buffer.from(language, "latin1"));

  const out = [langBytes];
  for (const f of fields) {
    const original = data.subarray(f.start, f.end);
    const value = edits[f.name];
    let bytes = original;
    if (value !== undefined) {
      if (f.text !== undefined) {
        if (String(value) !== f.text) {
          bytes = encodeField(value, original);
          changed = true;
        }
      } else {
        bytes = rawFieldBytes(f.name, value, f.end - f.start);
        if (!bytes.equals(original)) changed = true;
      }
    }
    out.push(bytes);
    if (f.text !== undefined) out.push(Buffer.from([0]));
  }
  return changed ? Buffer.concat(out) : null;
}

function readGen(data) {
  const { fields, language } = readGenFields(data);
  const g = { language };
  for (const f of fields) g[f.name] = f.text !== undefined ? f.text : f.value;
  return g;
}

const BODY_NAME = (buf) => {
  // An empty v2 block has no body and therefore no name inside it; the name is
  // kept in the Map only.
  if (buf.length === 0) return { name: "", dataStart: 0 };
  let p = 0;
  while (p < buf.length && buf[p] !== 0) p++;
  return { name: buf.toString("latin1", 0, p), dataStart: p + 1 };
};

// An empty Cksum body is legal in vendor files: the block is declared with
// size 0 and only the Map carries the name. Rebuilding must produce the
// canonical "Cksum\0" body, otherwise the new size (name + CRC) disagrees with
// an absent body and the table reader rejects the result.
function normalizeCksumBody(body) {
  if (body.length === 0) return Buffer.from("Cksum\0", "latin1");
  const { dataStart } = BODY_NAME(body);
  return body.subarray(0, dataStart);
}

/**
 * Apply metadata edits and return a rebuilt SOR v2 buffer.
 * @param {Buffer} buf original file
 * @param {object} edits {timestamp, ior, fiberId, cableId, operator, locationA, locationB, comment}
 */
function updateSorUnsafe(buf, edits = {}) {
  const parsed = readBlocks(buf);
  const crc = checksumPlan(buf, parsed, { recalcCrc: edits.recalcCrc === true });
  const blocks = parsed.blocks.map((b) => {
    // Blocks declared without a body stay exactly as they are: size 0 and no
    // body in Map or file.
    if (b.body.length === 0) return b;
    const { name, dataStart } = BODY_NAME(b.body);
    const data = b.body.subarray(dataStart);
    if (name === "GenParams") {
      const patched = patchGen(data, edits);
      if (!patched) return b;
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), patched]) };
    }
    if (name === "FxdParams") {
      const patched = patchFxd(data, edits);
      if (!patched) return b;
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), patched]) };
    }
    if (name === "SupParams" && (edits.sup || edits.mark)) {
      let data = b.body.subarray(dataStart);
      let changed = false;
      if (edits.sup) {
        const patched = patchSupValues(data, edits.sup);
        if (patched) {
          data = patched;
          changed = true;
        }
      }
      if (edits.mark) {
        const patched = patchSup(data, edits.mark);
        if (patched) {
          data = patched;
          changed = true;
        }
      }
      if (!changed) return b;
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), data]) };
    }
    return b;
  });

  // Cksum body is "Cksum\0" + u16 crc; strip the old CRC and append a fresh one.
  cksumIndex(blocks);
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].name === "Cksum") {
      blocks[i] = { ...blocks[i], body: normalizeCksumBody(blocks[i].body) };
    }
  }

  const result = withTrailing(
    assembleV2(parsed.version, blocks, { checksumVariant: crc.variant }),
    trailingBytes(buf, parsed)
  );
  verifyRebuild(buf, result, new Set(["GenParams", "FxdParams", "SupParams", "Cksum"]), {
    checksumVariant: crc.variant,
  });
  return withChecksumInfo(result, crc);
}

export function updateSor(buf, edits = {}) {
  try {
    return updateSorUnsafe(buf, edits);
  } catch (e) {
    if (e instanceof SorError) throw e;
    throw new SorError(`не удалось пересобрать SOR: ${e.message}`);
  }
}

// ---- trace data and events (for cropping, denoising, event editing) ----

export function readTraceData(buf) {
  const parsed = readBlocks(buf);
  const block = parsed.blocks.find((b) => b.name === "DataPts");
  if (!block) return null;
  const { dataStart } = BODY_NAME(block.body);
  const data = block.body.subarray(dataStart);
  if (data.length < 12) throw new SorError("DataPts: блок короче заголовка");
  const n = data.readUInt32LE(0);
  const numTraces = data.readInt16LE(4);
  const n2 = data.readUInt32LE(6);
  const scaleRaw = data.readUInt16LE(10);
  if (numTraces !== 1) {
    throw new SorError(`DataPts: ${numTraces} набора точек; запись поддерживает только один`);
  }
  if (n === 0 || n > MAX_POINTS) throw new SorError(`DataPts: некорректное число точек (${n})`);
  // The second point-count field is a declared copy of the first. Some files
  // disagree; the parser keeps the trace readable with a warning, and so does
  // this reader. A rewrite writes both fields equal again (see buildTraceData).
  if (12 + n * 2 > data.length) throw new SorError("DataPts: массив точек выходит за пределы блока");
  const raw = new Uint16Array(n);
  for (let i = 0; i < n; i++) raw[i] = data.readUInt16LE(12 + i * 2);
  const countsPerDb = scaleRaw > 0 ? scaleRaw : 1000;
  return { n, numTraces, n2, n2Mismatch: n2 !== n, scaleRaw, countsPerDb, raw, format: 2 };
}

function buildTraceData({ n, numTraces, scaleRaw, raw }) {
  if (!raw || n !== raw.length) throw new SorError("DataPts: n не совпадает с длиной массива");
  const points = asU32("DataPts.n", n);
  const count = asI16("DataPts.numTraces", numTraces);
  if (count !== 1) throw new SorError("DataPts: запись нескольких наборов не поддерживается");
  // Both point-count fields are written as the current sample count. A source
  // file whose n2 disagreed with n is healed by rewriting it.
  const second = asU32("DataPts.n2", points);
  const scale = asU16("DataPts.scaleRaw", scaleRaw);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(points, 0);
  head.writeInt16LE(count, 4);
  head.writeUInt32LE(second, 6);
  head.writeUInt16LE(scale, 10);
  const pts = Buffer.alloc(points * 2);
  for (let i = 0; i < points; i++) pts.writeUInt16LE(checkInt(`DataPts.sample[${i}]`, raw[i], 0, 65535), i * 2);
  return Buffer.concat([head, pts]);
}

export function readTraceEvents(buf) {
  const parsed = readBlocks(buf);
  const block = parsed.blocks.find((b) => b.name === "KeyEvents");
  if (!block) return null;
  const { dataStart } = BODY_NAME(block.body);
  const data = block.body.subarray(dataStart);
  const format = 2;
  if (data.length < 2) throw new SorError("KeyEvents: блок короче заголовка");
  const count = data.readUInt16LE(0);
  let p = 2;
  const readCstr = () => {
    const start = p;
    while (p < data.length && data[p] !== 0) p++;
    const s = decodeField(data.subarray(start, p));
    p++;
    return s;
  };
  const events = [];
  for (let i = 0; i < count; i++) {
    if (p + 22 > data.length) throw new SorError(`KeyEvents: событие ${i + 1} обрезано`);
    const ev = {
      number: data.readUInt16LE(p),
      distanceRaw: data.readUInt32LE(p + 2),
      slopeDbPerKm: data.readInt16LE(p + 6),
      spliceLossDb: data.readInt16LE(p + 8),
      reflectionLossDb: data.readInt32LE(p + 10),
      typeRaw: data.toString("latin1", p + 14, p + 22),
    };
    p += 22;
    if (format === 2) {
      if (p + 20 > data.length) throw new SorError(`KeyEvents: событие ${i + 1} обрезано (нет полей v2)`);
      ev.endOfPreviousRaw = data.readUInt32LE(p);
      ev.startOfCurrentRaw = data.readUInt32LE(p + 4);
      ev.endOfCurrentRaw = data.readUInt32LE(p + 8);
      ev.startOfNextRaw = data.readUInt32LE(p + 12);
      ev.peakRaw = data.readUInt32LE(p + 16);
      p += 20;
    }
    ev.comment = readCstr();
    events.push(ev);
  }
  let summary = null;
  if (p + 22 <= data.length) {
    summary = {
      totalLossDb: data.readInt32LE(p),
      lossStartRaw: data.readInt32LE(p + 4),
      lossEndRaw: data.readUInt32LE(p + 8),
      orlDb: data.readUInt16LE(p + 12),
      orlStartRaw: data.readInt32LE(p + 14),
      orlFinishRaw: data.readUInt32LE(p + 18),
    };
  }
  return { events, summary, format };
}

function buildTraceEvents({ events, summary }, format) {
  if (!Array.isArray(events)) throw new SorError("KeyEvents: список событий не задан");
  if (events.length > 0xffff) throw new SorError("KeyEvents: слишком много событий");
  const parts = [u16(events.length)];
  events.forEach((ev, index) => {
    const at = `KeyEvents: событие ${index + 1}`;
    const distance = asU32(`${at}.distanceRaw`, ev.distanceRaw);
    parts.push(u16(asU16(`${at}.number`, ev.number ?? index + 1)));
    parts.push(u32(distance));
    parts.push(i16(asI16(`${at}.slopeDbPerKm`, ev.slopeDbPerKm)));
    parts.push(i16(asI16(`${at}.spliceLossDb`, ev.spliceLossDb)));
    parts.push(i32(asI32(`${at}.reflectionLossDb`, ev.reflectionLossDb)));
    parts.push(Buffer.from(String(ev.typeRaw ?? "").padEnd(8, "\0").slice(0, 8), "latin1"));
    if (format === 2) {
      for (const key of ["endOfPreviousRaw", "startOfCurrentRaw", "endOfCurrentRaw", "startOfNextRaw", "peakRaw"]) {
        parts.push(u32(asU32(`${at}.${key}`, ev[key] ?? distance)));
      }
    }
    parts.push(cstr(ev.comment ?? ""));
  });
  if (summary) {
    parts.push(i32(asI32("KeyEvents.summary.totalLossDb", summary.totalLossDb ?? 0)));
    parts.push(i32(asI32("KeyEvents.summary.lossStartRaw", summary.lossStartRaw ?? 0)));
    parts.push(u32(asU32("KeyEvents.summary.lossEndRaw", summary.lossEndRaw ?? 0)));
    parts.push(u16(asU16("KeyEvents.summary.orlDb", summary.orlDb ?? 0)));
    parts.push(i32(asI32("KeyEvents.summary.orlStartRaw", summary.orlStartRaw ?? 0)));
    parts.push(u32(asU32("KeyEvents.summary.orlFinishRaw", summary.orlFinishRaw ?? 0)));
  }
  return Buffer.concat(parts);
}

/**
 * Replace DataPts and/or KeyEvents in a v2 file and rebuild Map + CRC.
 * @param {Buffer} buf original file
 * @param {{data?: object, events?: object}} patch
 */
function rewriteSorUnsafe(buf, patch = {}) {
  const parsed = readBlocks(buf);
  const crc = checksumPlan(buf, parsed, { recalcCrc: patch.recalcCrc === true });
  const format = 2;
  const blocks = parsed.blocks.map((b) => {
    if (b.body.length === 0) return b;
    const { name, dataStart } = BODY_NAME(b.body);
    if (name === "DataPts" && patch.data) {
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), buildTraceData(patch.data)]) };
    }
    if (name === "KeyEvents" && patch.events) {
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), buildTraceEvents(patch.events, format)]) };
    }
    if (name === "SupParams" && patch.mark) {
      const patched = patchSup(b.body.subarray(dataStart), patch.mark);
      if (!patched) return b;
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), patched]) };
    }
    if (
      name === "FxdParams" &&
      (patch.numDataPoints !== undefined || patch.pulseNs !== undefined || patch.averagingTimeS !== undefined)
    ) {
      if (patch.numDataPoints !== undefined && patch.data && patch.data.n !== patch.numDataPoints) {
        throw new SorError("FxdParams: число точек не совпадает с DataPts");
      }
      const data = Buffer.from(b.body.subarray(dataStart));
      let off = 4 + 2 + 2 + 4; // timestamp + units + wavelength + acquisition offset
      if (format === 2) off += 4; // acquisition offset distance
      const pwCount = data.readUInt16LE(off);
      const pwOff = off + 2;
      const nOff = pwOff + pwCount * 2 + 4;
      if (nOff + 4 > data.length) throw new SorError("FxdParams: блок короче ожидаемой структуры");

      if (patch.numDataPoints !== undefined) {
        const oldN = data.readUInt32LE(nOff);
        const newN = patch.numDataPoints >>> 0;
        data.writeUInt32LE(newN, nOff);
        // Keep the range fields consistent with the new point count.
        const rangeOff = nOff + 16;
        if (oldN > 0 && newN !== oldN && rangeOff + 4 <= data.length) {
          const rangeRaw = data.readUInt32LE(rangeOff);
          data.writeUInt32LE(Math.round((rangeRaw * newN) / oldN) >>> 0, rangeOff);
          if (format === 2 && rangeOff + 8 <= data.length) {
            const acq = data.readInt32LE(rangeOff + 4);
            data.writeInt32LE(Math.round((acq * newN) / oldN) | 0, rangeOff + 4);
          }
        }
      }
      if (patch.pulseNs !== undefined && pwCount > 0) {
        data.writeUInt16LE(Math.round(patch.pulseNs) & 0xffff, pwOff);
      }
      if (patch.averagingTimeS !== undefined) {
        const avgOff = nOff + 14;
        if (avgOff + 2 <= data.length) {
          data.writeUInt16LE(Math.round(patch.averagingTimeS * 10) & 0xffff, avgOff);
        }
      }
      return { ...b, body: Buffer.concat([b.body.subarray(0, dataStart), data]) };
    }
    return b;
  });

  cksumIndex(blocks);
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].name === "Cksum") {
      blocks[i] = { ...blocks[i], body: normalizeCksumBody(blocks[i].body) };
    }
  }

  const result = withTrailing(
    assembleV2(parsed.version, blocks, { checksumVariant: crc.variant }),
    trailingBytes(buf, parsed)
  );
  verifyRebuild(buf, result, new Set(["DataPts", "KeyEvents", "FxdParams", "SupParams", "Cksum"]), {
    checksumVariant: crc.variant,
  });
  return withChecksumInfo(result, crc);
}

export function rewriteSor(buf, patch = {}) {
  try {
    return rewriteSorUnsafe(buf, patch);
  } catch (e) {
    if (e instanceof SorError) throw e;
    throw new SorError(`не удалось пересобрать SOR: ${e.message}`);
  }
}

export function readMetadata(buf) {
  const parsed = readBlocks(buf);
  const gen = parsed.blocks.find((b) => b.name === "GenParams");
  if (!gen) return null;
  const { dataStart } = BODY_NAME(gen.body);
  const g = readGen(gen.body.subarray(dataStart));
  const fxd = parsed.blocks.find((b) => b.name === "FxdParams");
  let timestamp = null;
  if (fxd) {
    const start = BODY_NAME(fxd.body).dataStart;
    if (start + 4 <= fxd.body.length) timestamp = fxd.body.readUInt32LE(start);
  }
  return {
    ...g,
    timestamp,
    wavelengthNm: g.wavelengthRaw >= 8000 ? g.wavelengthRaw / 10 : g.wavelengthRaw,
  };
}
