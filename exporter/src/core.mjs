// Shared core: scanning, parsing, reports, batch transform.
// Used by both the CLI and the local web GUI.
import { writeFileSync, readFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { parseSor } from "./sor.mjs";
import { toModel } from "./model.mjs";
import { writeWorkbook } from "./excel.mjs";
import { writeEventsCsv } from "./csv.mjs";
import { refuseSymlink } from "./paths.mjs";
import { updateSor, readMetadata, readTraceEvents, rewriteSor } from "./writer.mjs";
import { detectTrace, detectionSummary, normalizeDetectionOptions, toSorEvents } from "./autodetect.mjs";
import { refreshSummary } from "./events.mjs";
import { translator } from "./i18n.mjs";
import { checksumRecalculatedText } from "./format.mjs";
import { VERSION } from "./version.mjs";

export const SOR_EXT = new Set([".sor", ".msor", ".csor", ".trc"]);

const SOL_KM_PER_US = 0.299792458; // speed of light, km per microsecond

export function collect(
  paths,
  { recursive = true, stat = statSync, readdir = readdirSync, joinPath = join, warnings = [] } = {},
) {
  const out = [];
  for (const p of paths) {
    const abs = resolve(p);
    let st;
    try {
      st = stat(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      let entries;
      // "System Volume Information" and other system folders cannot be read
      // without elevation. A scan must skip them and record why instead of
      // aborting the whole batch.
      try {
        entries = readdir(abs, { withFileTypes: true });
      } catch (e) {
        warnings.push({ path: abs, error: e?.code || e?.message || String(e) });
        continue;
      }
      for (const entry of entries) {
        const full = joinPath(abs, entry.name);
        if (entry.isDirectory()) {
          if (recursive) {
            // A recursive spread would overflow the stack on a folder with
            // hundreds of thousands of files; append one by one.
            for (const file of collect([full], { recursive, stat, readdir, joinPath, warnings })) out.push(file);
          }
        } else if (SOR_EXT.has(extname(entry.name).toLowerCase())) {
          out.push(full);
        }
      }
    } else {
      out.push(abs);
    }
  }
  return Array.from(new Set(out)).sort();
}

export function load(files) {
  const models = [];
  const errors = [];
  for (const file of files) {
    try {
      const sor = parseSor(readFileSync(file));
      models.push(toModel(sor, basename(file)));
    } catch (e) {
      errors.push({ file, error: e.message });
    }
  }
  return { models, errors };
}

// Same, but keeps the source path next to each parsed model (GUI needs it).
// `trace: false` keeps only the metadata and events: a scan of thousands of
// files must not hold every reflectogram in memory.
export function loadEntries(files, { trace = true } = {}) {
  return files.map((file) => {
    try {
      const sor = parseSor(readFileSync(file));
      return { path: file, model: toModel(sor, basename(file), { trace }) };
    } catch (e) {
      return { path: file, error: e.message };
    }
  });
}

// Compact row for tables (GUI / summary).
export function traceRow(model) {
  return {
    file: model.file,
    date: model.date.toISOString(),
    wavelength: model.wavelengthNm,
    cable: model.gen.cableId,
    fiber: model.gen.fiberId,
    operator: model.gen.operator,
    events: model.events.length,
    rangeKm: +(model.rangeM / 1000).toFixed(3),
    pulse: model.pulseNs.join("/"),
    crc: model.checksumState,
    crcVariant: model.checksumVariant,
    integrity: model.integrity,
  };
}

export async function exportXlsx(out, models, lang = "ru", opts = {}) {
  const abs = resolve(out);
  mkdirSync(dirname(abs), { recursive: true });
  return writeWorkbook(abs, models, { summary: models.length > 1, lang, ...opts });
}

export function exportCsv(out, models, lang = "ru", opts = {}) {
  const abs = resolve(out);
  mkdirSync(dirname(abs), { recursive: true });
  return writeEventsCsv(abs, models, lang, opts);
}

// "2025-01-31 10:20" / "2025-01-31T10:20:30" / "31.01.2025 10:20" — interpreted as UTC.
// Date.UTC silently rolls invalid values over (2025-02-31 becomes March 3), so
// every component is checked against the constructed date.
export function parseDateArg(value, lang = "ru") {
  const s = String(value).trim();
  const build = (y, mo, d, h, mi, se) => {
    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = Number(h);
    const minute = Number(mi);
    const second = Number(se);
    const bad = () => {
      throw new Error(translator(lang)("core.badDate", { value }));
    };
    if (year < 1970 || year > 2105) bad();
    if (month < 1 || month > 12) bad();
    if (day < 1 || day > 31) bad();
    if (hour > 23 || minute > 59 || second > 59) bad();
    const dt = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day ||
      dt.getUTCHours() !== hour ||
      dt.getUTCMinutes() !== minute ||
      dt.getUTCSeconds() !== second
    ) {
      bad();
    }
    return Math.floor(dt.getTime() / 1000);
  };
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const [, y, mo, d, h = 0, mi = 0, se = 0] = m;
    return build(y, mo, d, h, mi, se);
  }
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const [, d, mo, y, h = 0, mi = 0, se = 0] = m;
    return build(y, mo, d, h, mi, se);
  }
  throw new Error(translator(lang)("core.badDate", { value }));
}

export function applyTemplate(tpl, vars) {
  return String(tpl).replace(/\{(cable|fiber|index|index3|name|ext|extUpper|EXT|date)\}/g, (_, k) => String(vars[k] ?? ""));
}

// New traces are never allowed to replace an existing file: the operator
// keeps the original and decides what to do with the previous result.
export function writeNewFile(target, data, lang = "ru") {
  refuseSymlink(target);
  try {
    writeFileSync(target, data, { flag: "wx" });
  } catch (e) {
    if (e.code === "EEXIST") {
      const err = new Error(translator(lang)("core.exists", { name: basename(target) }));
      err.code = "EEXIST";
      throw err;
    }
    throw e;
  }
  return target;
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// Output names come from a user template, so they must not be able to escape
// the target folder or create names Windows cannot open.
export function sanitizeFileName(name) {
  let out = String(name ?? "");
  out = out.replace(/[\u0000-\u001f]/g, "");
  out = out.replace(/[\\/]+/g, "_");
  out = out.replace(/[<>:"|?*]/g, "_");
  out = out.replace(/^[. ]+/, "").replace(/[. ]+$/, "");
  if (WINDOWS_RESERVED.test(out)) out = `_${out}`;
  if (out.length > 200) {
    const dot = out.lastIndexOf(".");
    const ext = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : "";
    out = out.slice(0, 200 - ext.length) + ext;
  }
  return out || "trace";
}

// Numeric transform options arrive either from the CLI (as strings) or from the
// JSON API (any JSON value). Number(true) is 1 and Number("abc") is NaN, so a
// bare flag used to become a silent 1 ns pulse or a 1970 date. Booleans and
// non-finite values are rejected before any file is touched.
function transformNumber(value, flag, t) {
  if (value === undefined || value === "" || value === null) return undefined;
  if (typeof value === "boolean") throw new Error(t("core.needValue", { flag }));
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(t("core.needValue", { flag }));
  return n;
}

function transformDate(value, t) {
  if (value === undefined || value === "" || value === null) return undefined;
  if (typeof value === "boolean" || typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(t("core.needValue", { flag: "--date" }));
  }
  return value;
}

/**
 * Batch-edit metadata of SOR v2 files into a separate directory.
 * @returns {{written:number, planned:Array, errors:Array, target:string}}
 */
export function transformFiles(files, opts) {
  const {
    outDir,
    dateTs,
    shiftDays,
    fiberStart,
    fiberId,
    cable,
    operator,
    locationA,
    locationB,
    comment,
    ior,
    pulseNs,
    averagingTimeS,
    template,
    recalcCrc = false,
    dryRun = false,
    mark = null,
    onProgress,
    lang = "ru",
  } = opts;

  const t = translator(lang);
  const iorValue = transformNumber(ior, "--ior", t);
  if (iorValue !== undefined && !(iorValue > 1 && iorValue < 2)) throw new Error(t("core.ior"));
  const pulseValue = transformNumber(pulseNs, "--pulse", t);
  if (pulseValue !== undefined && !(pulseValue > 0 && pulseValue <= 100000)) throw new Error(t("core.pulse"));
  const averagingValue = transformNumber(averagingTimeS, "--averaging", t);
  if (averagingValue !== undefined && !(averagingValue > 0 && averagingValue <= 86400)) throw new Error(t("core.averaging"));
  const shiftValue = transformNumber(shiftDays, "--shift-days", t);
  const fiberStartValue = transformNumber(fiberStart, "--fiber-start", t);
  const dateValue = transformDate(dateTs, t);

  const target = resolve(outDir);
  if (!dryRun) mkdirSync(target, { recursive: true });

  const fields = {};
  if (cable !== undefined && cable !== "") fields.cableId = cable;
  if (operator !== undefined && operator !== "") fields.operator = operator;
  if (locationA !== undefined && locationA !== "") fields.locationA = locationA;
  if (locationB !== undefined && locationB !== "") fields.locationB = locationB;
  if (comment !== undefined && comment !== "") fields.comment = comment;

  const planned = [];
  const errors = [];
  const warnings = [];
  const used = new Set();
  let written = 0;

  files.forEach((file, index) => {
    try {
      const buf = readFileSync(file);
      let meta;
      try {
        meta = readMetadata(buf);
      } catch (e) {
        throw new Error(t("core.notReadable", { error: e.message }));
      }
      if (!meta) throw new Error(t("core.noGen"));

      const edits = { ...fields };
      if (recalcCrc) edits.recalcCrc = true;
      if (mark) edits.mark = { ...mark, date: mark.date ?? new Date().toISOString() };
      if (iorValue !== undefined) edits.ior = iorValue;
      if (pulseValue !== undefined) edits.pulseNs = pulseValue;
      if (averagingValue !== undefined) edits.averagingTimeS = averagingValue;
      if (dateValue !== undefined) edits.timestamp = dateValue;
      else if (shiftValue !== undefined && meta.timestamp != null) {
        edits.timestamp = meta.timestamp + Math.round(shiftValue * 86400);
      }
      if (fiberStartValue !== undefined) edits.fiberId = String(fiberStartValue + index);
      if (fiberId !== undefined && fiberId !== "") edits.fiberId = String(fiberId);

      const srcName = basename(file, extname(file));
      const ext = extname(file);
      const vars = {
        cable: edits.cableId ?? meta.cableId,
        fiber: edits.fiberId ?? meta.fiberId,
        index: index + 1,
        index3: String(index + 1).padStart(3, "0"),
        name: srcName,
        ext: ext.replace(/^\./, ""),
        extUpper: ext.replace(/^\./, "").toUpperCase(),
        EXT: ext.toUpperCase(),
        date: new Date((edits.timestamp ?? meta.timestamp ?? 0) * 1000).toISOString().slice(0, 10),
      };
      const outName = sanitizeFileName(template ? applyTemplate(template, vars) : `${srcName}${ext}`);
      const outPath = resolve(join(target, outName));
      if (outPath !== target && !outPath.startsWith(target + sep)) {
        throw new Error(t("core.outside", { name: outName }));
      }

      if (outPath.toLowerCase() === resolve(file).toLowerCase()) {
        throw new Error(t("core.sameAsSource"));
      }
      if (used.has(outPath.toLowerCase())) throw new Error(t("core.nameTaken", { name: outName }));
      used.add(outPath.toLowerCase());

      if (!dryRun) {
        refuseSymlink(outPath);
        try {
          const out = updateSor(buf, edits);
          if (out.crcRecalculated) {
            warnings.push({ file, warning: checksumRecalculatedText(out.crcSource, t) });
          }
          writeFileSync(outPath, out, { flag: "wx" });
        } catch (e) {
          if (e.code === "EEXIST") {
            const err = new Error(t("core.exists", { name: outName }));
            err.code = "EEXIST";
            throw err;
          }
          throw e;
        }
        written++;
      }
      planned.push({ file, out: outName, path: outPath });
      onProgress?.(index + 1, files.length, { file, out: outName, ok: true });
    } catch (e) {
      errors.push({ file, error: e.message });
      onProgress?.(index + 1, files.length, { file, error: e.message, ok: false });
    }
  });

  return { written, planned, errors, warnings, target };
}

// Replace the event table of every trace with the events found on its own
// trace. The result goes to a new file: the source SOR is never touched.
export function detectFiles(files, opts) {
  const {
    outDir,
    options = {},
    dryRun = false,
    mark = null,
    onProgress,
    lang = "ru",
  } = opts;

  const t = translator(lang);
  const target = resolve(outDir);
  if (!dryRun) mkdirSync(target, { recursive: true });

  const planned = [];
  const errors = [];
  const warnings = [];
  const used = new Set();
  let written = 0;

  files.forEach((file, index) => {
    try {
      const buf = readFileSync(file);
      let sor;
      try {
        sor = parseSor(buf);
      } catch (e) {
        throw new Error(t("core.notReadable", { error: e.message }));
      }
      let evs;
      try {
        evs = readTraceEvents(buf);
      } catch {
        throw new Error(t("core.autodetectV2"));
      }
      if (!evs) throw new Error(t("core.autodetectNoEvents"));

      const normalized = normalizeDetectionOptions(options);
      const detected = detectTrace(toModel(sor, basename(file)), normalized);
      if (detected.events.length === 0) throw new Error(t("core.autodetectEmpty"));

      const metersPerRaw = (1e-4 * SOL_KM_PER_US) / sor.fxd.indexOfRefraction * 1000;
      const toRaw = (m) => Math.max(0, Math.round(Number(m) / metersPerRaw));
      const toDb1000 = (v) => Math.round(Number(v) * 1000);
      const rangeRaw = Math.max(1, Math.round(sor.fxd.rangeM / metersPerRaw));
      const events = toSorEvents(detected, { toRaw, toDb1000, rangeRaw, maxEvents: normalized.maxEvents });
      for (const warning of events.warnings ?? []) warnings.push({ file, warning });
      const { summary } = refreshSummary(evs.summary, events);

      const stem = basename(file, extname(file)).replace(/_(edit|edit2|crop|smooth|events|visual)$/i, "");
      const outName = sanitizeFileName(`${stem}_events${extname(file) || ".sor"}`);
      const outPath = resolve(join(target, outName));
      if (outPath !== target && !outPath.startsWith(target + sep)) {
        throw new Error(t("core.outside", { name: outName }));
      }
      if (outPath.toLowerCase() === resolve(file).toLowerCase()) {
        throw new Error(t("core.sameAsSource"));
      }
      if (used.has(outPath.toLowerCase())) throw new Error(t("core.nameTaken", { name: outName }));
      used.add(outPath.toLowerCase());

      if (!dryRun) {
        const out = rewriteSor(buf, {
          events: { events, summary },
          mark: mark
            ? { ...mark, date: mark.date ?? new Date().toISOString() }
            : {
                version: VERSION,
                date: new Date().toISOString(),
                operations: "detect",
                params: detectionSummary(normalized),
              },
        });
        if (out.crcRecalculated) {
          warnings.push({ file, warning: checksumRecalculatedText(out.crcSource, t) });
        }
        writeNewFile(outPath, out, lang);
        written++;
      }
      planned.push({ file, out: outName, path: outPath, events: events.length });
      onProgress?.(index + 1, files.length, { file, out: outName, ok: true });
    } catch (e) {
      errors.push({ file, error: e.message });
      onProgress?.(index + 1, files.length, { file, error: e.message, ok: false });
    }
  });

  return { written, planned, errors, warnings, target };
}
