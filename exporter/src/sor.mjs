// Minimal, dependency-free SR-4731 (Bellcore/Telcordia) SOR parser.
// Supports v2.x (named blocks + Map). v1 files are rejected with a clear error:
// they have no Map and no block sizes, and no v1 sample is available to verify
// a reader. Units follow what the instrument actually wrote; see notes/05.

import { decodeField } from "./text.mjs";
import { translator } from "./i18n.mjs";
import { SorError } from "./errors.mjs";
import { crcVariantValue, detectChecksumVariant, readBlockTable, CRC_VARIANTS } from "./blocks.mjs";

export { SorError };

const SOL_KM_PER_US = 0.299792458; // speed of light, km per microsecond
const MAX_POINTS = 5_000_000; // sanity limit for DataPts (10 MB of samples)

class Reader {
  constructor(buf, offset = 0) {
    this.buf = buf;
    this.pos = offset;
    this.limit = buf.length;
    this.warnings = [];
  }
  seek(p) { this.pos = p; return this; }
  setLimit(p) { this.limit = Math.max(0, Math.min(p, this.buf.length)); return this; }
  tell() { return this.pos; }
  need(n) {
    if (this.pos + n > this.limit) {
      throw new SorError(`неожиданный конец данных: нужно ${n} байт, доступно ${Math.max(0, this.limit - this.pos)}`);
    }
  }
  u8() { this.need(1); const v = this.buf[this.pos]; this.pos += 1; return v; }
  u16() { this.need(2); const v = this.buf.readUInt16LE(this.pos); this.pos += 2; return v; }
  i16() { this.need(2); const v = this.buf.readInt16LE(this.pos); this.pos += 2; return v; }
  u32() { this.need(4); const v = this.buf.readUInt32LE(this.pos); this.pos += 4; return v; }
  i32() { this.need(4); const v = this.buf.readInt32LE(this.pos); this.pos += 4; return v; }
  bytes(n) { this.need(n); const v = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return v; }
  cstr(field = "строка") {
    const start = this.pos;
    while (this.pos < this.limit && this.buf[this.pos] !== 0) this.pos++;
    const s = decodeField(this.buf.subarray(start, this.pos));
    if (this.pos < this.limit) {
      this.pos++;
    } else {
      // The block ended without a terminator. The text is still returned, but
      // the parse result records it instead of silently accepting the field.
      this.warnings.push(`${field}: строка не завершена нулём до границы блока (смещение ${start})`);
    }
    return s;
  }
  remaining() { return this.limit - this.pos; }
}

// Block layout is handled by blocks.mjs so the parser and writer share one
// interpretation of the Map table.

function parseGenParams(r, block, format) {
  r.seek(block.dataStart).setLimit(block.start + block.size);
  const g = {};
  g.language = r.bytes(2).toString("latin1").replace(/\0/g, "");
  g.cableId = r.cstr("GenParams.cableId");
  g.fiberId = r.cstr("GenParams.fiberId");
  // v1 has no fibre type field: wavelength follows fiber ID directly.
  if (format === 2) g.fiberTypeRaw = r.u16();
  g.wavelengthRaw = r.u16();
  g.locationA = r.cstr("GenParams.locationA");
  g.locationB = r.cstr("GenParams.locationB");
  g.cableCodeFiberType = r.cstr("GenParams.cableCodeFiberType");
  g.buildCondition = r.bytes(2).toString("latin1").replace(/\0/g, "");
  g.userOffset = r.i32();
  if (format === 2) g.userOffsetDistance = r.i32();
  g.operator = r.cstr("GenParams.operator");
  g.comment = r.pos < block.start + block.size ? r.cstr("GenParams.comment") : "";
  // Instrument writes wavelength in nm here (1310), despite SR-4731 saying 0.1 nm.
  g.wavelengthNm = g.wavelengthRaw >= 8000 ? g.wavelengthRaw / 10 : g.wavelengthRaw;
  return g;
}

function parseSupParams(r, block) {
  r.seek(block.dataStart).setLimit(block.start + block.size);
  return {
    supplier: r.cstr("SupParams.supplier"),
    otdr: r.cstr("SupParams.otdr"),
    otdrSerial: r.cstr("SupParams.otdrSerial"),
    module: r.cstr("SupParams.module"),
    moduleSerial: r.cstr("SupParams.moduleSerial"),
    software: r.cstr("SupParams.software"),
    other: r.cstr("SupParams.other"),
  };
}

function parseFxdParams(r, block, format) {
  r.seek(block.dataStart).setLimit(block.start + block.size);
  const f = {};
  f.timestamp = r.u32();
  f.date = new Date(f.timestamp * 1000);
  f.unitCode = r.bytes(2).toString("latin1");
  f.wavelengthRaw = r.u16();
  // SR-4731: 0.1 nm. This instrument writes plain nm (1310).
  f.wavelengthNm = f.wavelengthRaw >= 8000 ? f.wavelengthRaw / 10 : f.wavelengthRaw;
  f.acquisitionOffset = r.i32();
  if (format === 2) f.acquisitionOffsetDistance = r.i32();
  const pwCount = r.u16();
  f.pulseWidths = [];
  for (let i = 0; i < pwCount; i++) f.pulseWidths.push(r.u16());
  f.sampleSpacingRaw = r.u32();
  f.sampleSpacingUs = f.sampleSpacingRaw * 1e-8;
  f.numDataPoints = r.u32();
  f.indexOfRefraction = r.u32() * 1e-5;
  f.backscatterRaw = r.u16();
  f.backscatterDb = -f.backscatterRaw * 0.1;
  f.numAverages = r.u32();
  if (format === 2) f.averagingTimeS = r.u16() * 0.1;
  f.rangeRaw = r.u32();
  if (format === 2) f.acquisitionRangeDistance = r.i32();
  f.frontPanelOffset = r.i32();
  f.noiseFloorLevel = r.u16();
  f.noiseFloorScale = r.i16();
  f.powerOffsetFirstPoint = r.u16();
  f.lossThresholdDb = r.u16() * 1e-3;
  f.reflectionThresholdDb = -r.u16() * 1e-3;
  f.endOfTraceThresholdDb = r.u16() * 1e-3;
  if (format === 2) {
    f.traceType = r.bytes(2).toString("latin1");
    f.x1 = r.i32(); f.y1 = r.i32(); f.x2 = r.i32(); f.y2 = r.i32();
  }
  // KeyEvents store one-way time of flight in 0.1 ns units. Distance is
  // km = raw * 1e-4 * c / n (no factor 2); see notes/05-sor-format.md.
  // Confirmed by the declared ranges of two vendors, not by a physical reel;
  // the check lives in tests/distance-ranges.test.mjs.
  if (!(f.indexOfRefraction > 0)) throw new SorError("FxdParams: некорректный показатель преломления");
  if (!(f.sampleSpacingUs > 0)) throw new SorError("FxdParams: некорректный шаг дискретизации");
  if (!(f.numDataPoints > 0)) throw new SorError("FxdParams: нулевое число точек");
  if (f.numDataPoints > MAX_POINTS) throw new SorError(`FxdParams: слишком много точек (${f.numDataPoints})`);
  f.resolutionM = (f.sampleSpacingUs * SOL_KM_PER_US / f.indexOfRefraction) * 1000;
  f.rangeM = f.resolutionM * f.numDataPoints;
  return f;
}

export const UNDEFINED_EVENT_RAW_VALUES = [32700, 32767];
const UNDEFINED_EVENT_RAWS = new Set(UNDEFINED_EVENT_RAW_VALUES);

// 32700 means "not set" in several instruments: 32.700 dB for a splice loss
// or dB/km for a slope. 32767 is the i16 saturation value and means the same.
// Both must stay unknown, not become a huge number.
export function decodeEventValue(raw) {
  return UNDEFINED_EVENT_RAWS.has(raw) ? null : raw * 1e-3;
}

function parseKeyEvents(r, block, fxd, format) {
  r.seek(block.dataStart).setLimit(block.start + block.size);
  const n = r.u16();
  const events = [];
  // distance is time-of-flight in 0.1 ns units
  const distFactorKm = 1e-4 * SOL_KM_PER_US / fxd.indexOfRefraction;
  for (let i = 0; i < n; i++) {
    if (r.remaining() < 22) throw new SorError(`KeyEvents: событие ${i + 1} обрезано`);
    const number = r.u16();
    const distanceRaw = r.u32();
    const slopeRaw = r.i16();
    const spliceRaw = r.i16();
    const reflectionLoss = r.i32() * 1e-3;
    const typeRaw = r.bytes(8).toString("latin1");
    const ev = {
      number,
      distanceRaw,
      distanceM: distanceRaw * distFactorKm * 1000,
      slopeDbPerKm: decodeEventValue(slopeRaw),
      slopeRaw,
      spliceLossDb: decodeEventValue(spliceRaw),
      spliceLossRaw: spliceRaw,
      reflectionLossDb: reflectionLoss,
      typeRaw,
      type: decodeEventType(typeRaw),
    };
    if (format === 2) {
      if (r.remaining() < 20) throw new SorError(`KeyEvents: событие ${i + 1} обрезано (нет полей v2)`);
      ev.endOfPreviousM = r.u32() * distFactorKm * 1000;
      ev.startOfCurrentM = r.u32() * distFactorKm * 1000;
      ev.endOfCurrentM = r.u32() * distFactorKm * 1000;
      ev.startOfNextM = r.u32() * distFactorKm * 1000;
      ev.peakM = r.u32() * distFactorKm * 1000;
    }
    ev.comment = r.cstr(`KeyEvents[${i + 1}].comment`);
    events.push(ev);
  }
  const summary = {};
  try {
    if (r.tell() + 22 <= block.start + block.size) {
      summary.totalLossDb = r.i32() * 1e-3;
      summary.lossStartM = r.i32() * distFactorKm * 1000;
      summary.lossEndM = r.u32() * distFactorKm * 1000;
      summary.orlDb = r.u16() * 1e-3;
      summary.orlStartM = r.i32() * distFactorKm * 1000;
      summary.orlFinishM = r.u32() * distFactorKm * 1000;
    }
  } catch {
    // summary is optional
  }
  return { count: n, events, summary };
}

export function decodeEventType(raw, lang = "ru") {
  const m = /^(.)(.)([0-9A-Fa-f]{4})L([SE])$/.exec(raw);
  if (!m) return raw;
  const t = translator(lang);
  const [, subtype, method, code, dir] = m;
  const kind =
    subtype === "0" ? t("report.event.loss") :
    subtype === "1" ? t("report.event.reflection") :
    subtype === "2" ? t("report.event.multi") : t("report.event.type", { n: subtype });
  const how = method === "A" ? t("report.event.auto") : method === "M" ? t("report.event.manual") : "";
  const sentinel = code.toUpperCase() === "FFFF" ? "" : t("report.event.threshold", { code });
  const details = [how, sentinel, dir === "E" ? t("report.event.end") : ""].filter(Boolean).join(", ");
  return details ? `${kind} (${details})` : kind;
}

function parseDataPts(r, block, fxd) {
  r.seek(block.dataStart).setLimit(block.start + block.size);
  const n = r.u32();
  if (n === 0) throw new SorError("DataPts: нет точек");
  if (n > MAX_POINTS) throw new SorError(`DataPts: слишком много точек (${n})`);
  const numTraces = r.i16();
  const n2 = r.u32();
  const scaleRaw = r.u16();
  if (12 + n * 2 > block.size) throw new SorError("DataPts: массив точек выходит за пределы блока");
  // SR-4731: scale factor = counts per dB (1000 => 0.001 dB per count).
  const countsPerDb = scaleRaw > 0 ? scaleRaw : 1000;
  const scale = 1 / countsPerDb;
  const raw = new Uint16Array(n);
  for (let i = 0; i < n; i++) raw[i] = r.u16();
  // Level in dB relative to the noise floor: 0 dB at the far-end noise, higher
  // values where the backscatter is stronger. This matches what OTDR viewers
  // draw (sloping trace with upward reflection peaks).
  let ref = fxd?.noiseFloorLevel > 0 ? fxd.noiseFloorLevel : 0;
  if (!ref) {
    for (let i = 0; i < n; i++) if (raw[i] > ref) ref = raw[i];
  }
  const points = new Float64Array(n);
  for (let i = 0; i < n; i++) points[i] = (ref - raw[i]) * scale;
  return { n, numTraces, n2, n2Mismatch: n2 !== n, scale, countsPerDb, ref, raw, points };
}

// CRC states used by the whole app. Every variant is empirical: a stored value
// that matches none is a vendor CRC ("unverified"), not evidence of damage.
// "not-written" means the field is 0x0000 (FiberCloud FC3200).
const CHECKSUM_STATE_BY_VARIANT = {
  "ccitt-false": "ok-ccitt-false",
  xmodem: "ok-xmodem",
  exfo: "ok-exfo",
  "not-written": "not-written",
};

// Structural integrity, independent of the CRC. A vendor CRC says nothing
// about the block layout, so a damaged file must still be reported as broken.
function checkIntegrity({ buf, map, fxd, events, data, checksum }) {
  const issues = [];
  const add = (level, code, message) => issues.push({ level, code, message });

  if (map.blocks.length === 0) add("broken", "no-blocks", "в таблице нет блоков");
  let total = map.mapSize;
  for (const b of map.blocks) {
    if (b.size === 0) {
      // Wavetek/JDSU/Viavi MTS 5100 files declare LnkParams with no body: the
      // name is only in the Map. The trace is readable, so this is a warning.
      add("warning", "empty-block", `блок ${b.name} объявлен без данных`);
    } else if (map.format === 2 && b.size <= b.name.length) {
      add("broken", "block-size", `блок ${b.name}: размер ${b.size} меньше имени`);
    }
    total += b.size;
  }
  if (total > buf.length) {
    add(
      "broken",
      "layout",
      `сумма размеров блоков (${total}) больше длины файла (${buf.length})`
    );
  } else if (total < buf.length) {
    // Some instruments append bytes outside the Map (a partially written Cksum
    // header, for example). The trace itself is intact, so this is a warning.
    add(
      "warning",
      "trailing",
      `после последнего блока ${buf.length - total} байт вне таблицы блоков`
    );
  }

  const cksum = map.blocks.find((b) => b.name === "Cksum");
  if (!cksum) {
    add("warning", "cksum-missing", "блок Cksum отсутствует: CRC не проверена");
  } else {
    const expected = (map.format === 2 ? cksum.name.length + 1 : 0) + 2;
    const empty = (map.format === 2 ? cksum.name.length + 1 : 0);
    if (map.format === 2 && cksum.size === empty) {
      // Some writers create the Cksum block but never store the two CRC bytes.
      add("warning", "cksum-empty", "Cksum: два байта CRC не записаны (пустой блок)");
    } else if (cksum.size !== expected) {
      add("broken", "cksum-size", `Cksum: размер ${cksum.size}, ожидался ${expected}`);
    }
    if (cksum !== map.blocks.at(-1)) {
      add("broken", "cksum-position", "Cksum должен быть последним блоком");
    }
    if (checksum?.truncated) {
      add("broken", "cksum-truncated", "Cksum обрезан: нет двух байт CRC");
    }
  }

  if (data && fxd && data.n !== fxd.numDataPoints) {
    // Real Anritsu files (issue14/15) carry more samples than FxdParams
    // declares; the trace still parses, so this is a warning, not damage.
    add(
      "warning",
      "points",
      `DataPts: ${data.n} точек, FxdParams: ${fxd.numDataPoints}`
    );
  }
  if (data?.n2Mismatch) {
    add("warning", "points-declared", "DataPts: второе поле числа точек не совпадает");
  }

  if (data && events?.events?.length) {
    const windowM = fxd.rangeM;
    const far = Math.max(...events.events.map((e) => e.distanceM));
    if (!Number.isFinite(far) || far < 0) {
      add("warning", "event-distance", "событие с некорректной дистанцией");
    } else if (Number.isFinite(windowM) && far > windowM + 1) {
      add(
        "broken",
        "event-outside",
        `событие на ${(far / 1000).toFixed(3)} км выходит за окно данных ${(windowM / 1000).toFixed(3)} км`
      );
    }
  }

  const state = issues.some((i) => i.level === "broken")
    ? "broken"
    : issues.length
      ? "warnings"
      : "ok";
  return { state, issues };
}

export function parseSor(buffer) {
  try {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const map = readBlockTable(buf);
    const format = map.format;
    const blocks = {};
    for (const b of map.blocks) blocks[b.name] = b;
    if (!blocks.FxdParams) throw new SorError("не SOR: блок FxdParams не найден");

    const r = new Reader(buf, 0);
    const gen = blocks.GenParams ? parseGenParams(r, blocks.GenParams, format) : null;
    const sup = blocks.SupParams ? parseSupParams(r, blocks.SupParams) : null;
    const fxd = parseFxdParams(r, blocks.FxdParams, format);
    const keyEvents = blocks.KeyEvents ? parseKeyEvents(r, blocks.KeyEvents, fxd, format) : { count: 0, events: [], summary: {} };
    const data = blocks.DataPts ? parseDataPts(r, blocks.DataPts, fxd) : null;

    let checksum = null;
    let checksumState = "missing";
    if (blocks.Cksum) {
      const crcPos = blocks.Cksum.dataStart;
      if (crcPos + 2 > buf.length || crcPos + 2 > blocks.Cksum.start + blocks.Cksum.size) {
        // A Cksum block cut short is a structural problem, not a vendor CRC.
        // It is reported as "unverified" and integrity turns "broken".
        checksum = {
          stored: null,
          calculated: null,
          variants: null,
          variant: null,
          match: null,
          status: "unverified",
          state: "unverified",
          truncated: true,
        };
        checksumState = "unverified";
      } else {
        const stored = buf.readUInt16LE(crcPos);
        // Every known variant is tried on its own byte range: the two classic
        // ones cover the file up to the CRC field, EXFO stops at the Cksum
        // block start (see blocks.mjs).
        const variants = {};
        for (const variant of Object.keys(CRC_VARIANTS)) {
          variants[variant] = crcVariantValue(buf, blocks.Cksum, variant);
        }
        // A zero field means the instrument never wrote a CRC (FC3200).
        const variant = detectChecksumVariant(buf, blocks.Cksum, stored, variants);
        checksumState = variant ? CHECKSUM_STATE_BY_VARIANT[variant] : "unverified";
        checksum = {
          stored,
          // `calculated` keeps the historical CCITT-FALSE value; `variants`
          // holds every known variant for diagnostics.
          calculated: variants["ccitt-false"],
          variants,
          variant,
          match: variant !== null && variant !== "not-written",
          // Legacy aliases; new code should use `state`.
          status: variant ? "ok" : "unverified",
          state: checksumState,
          truncated: false,
        };
      }
    }

    const integrity = checkIntegrity({
      buf,
      map,
      fxd,
      events: keyEvents,
      data,
      checksum,
    });

    return {
      format,
      map,
      gen,
      sup,
      fxd,
      events: keyEvents,
      data,
      checksum,
      checksumState,
      integrity: integrity.state,
      integrityIssues: integrity.issues,
      blocks,
      warnings: r.warnings,
    };
  } catch (e) {
    if (e instanceof SorError) throw e;
    throw new SorError(`не удалось разобрать SOR: ${e.message}`);
  }
}

export function summarize(sor, name = "") {
  const ev = sor.events.events;
  const rawInstrumentTotal =
    sor.events?.summary && Number.isFinite(sor.events.summary.totalLossDb)
      ? sor.events.summary.totalLossDb
      : null;
  // Some instruments write a zero summary (lossStart == lossEnd == 0) when no
  // loss window was measured. A zero-length window plus a zero total means
  // "not set", not "0 dB"; the report then falls back to the event calculation.
  const stored = sor.events?.summary ?? {};
  const emptyWindow =
    rawInstrumentTotal === 0 &&
    Number(stored.lossStartM) === Number(stored.lossEndM);
  const instrumentTotal = emptyWindow ? null : rawInstrumentTotal;
  const computedTotal = ev.length
    ? Number(ev.filter((e) => e.distanceM > 1).reduce((a, e) => a + (e.spliceLossDb ?? 0), 0).toFixed(3))
    : 0;
  return {
    file: name,
    format: `v${sor.format}`,
    date: sor.fxd.date.toISOString(),
    cable: sor.gen?.cableId ?? "",
    fiber: sor.gen?.fiberId ?? "",
    operator: sor.gen?.operator ?? "",
    wavelengthNm: sor.gen?.wavelengthNm ?? sor.fxd.wavelengthNm,
    pulseNs: sor.fxd.pulseWidths.join("/"),
    points: sor.fxd.numDataPoints,
    rangeM: Math.round(sor.fxd.rangeM),
    resolutionM: Number(sor.fxd.resolutionM.toFixed(3)),
    ior: sor.fxd.indexOfRefraction,
    unit: sor.fxd.unitCode,
    events: ev.length,
    // Sum of splice losses of all events; it is NOT the total fibre loss
    // (which also includes the attenuation of the spans). The interface and
    // reports use fiberLoss().mainDb for the total.
    eventSpliceSumDb: computedTotal,
    totalLossSource: instrumentTotal == null ? "computed" : "instrument",
    instrumentTotalLossDb: instrumentTotal,
    computedTotalLossDb: computedTotal,
    checksum: sor.checksum?.match ?? null,
    checksumVariant: sor.checksum?.variant ?? null,
    checksumState: sor.checksumState ?? sor.checksum?.state ?? "missing",
    integrity: sor.integrity ?? "ok",
    integrityIssues: sor.integrityIssues ?? [],
    eventList: ev.map((e) => ({
      n: e.number,
      distanceM: Number(e.distanceM.toFixed(2)),
      type: e.type,
      spliceLossDb: e.spliceLossDb,
      reflectionLossDb: e.reflectionLossDb,
      slopeDbPerKm: e.slopeDbPerKm,
      comment: e.comment.trim(),
    })),
  };
}


