// Shared core: scanning, parsing, reports, batch transform.
// Used by both the CLI and the local web GUI.
import { writeFileSync, readFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { parseSor } from "./sor.mjs";
import { toModel } from "./model.mjs";
import { writeWorkbook } from "./excel.mjs";
import { writeEventsCsv } from "./csv.mjs";
import { refuseSymlink } from "./paths.mjs";
import { updateSor, readMetadata } from "./writer.mjs";
import { translator } from "./i18n.mjs";
import { checksumRecalculatedText } from "./format.mjs";

export const SOR_EXT = new Set([".sor", ".msor", ".csor", ".trc"]);

export function collect(
  paths,
  { recursive = true, stat = statSync, readdir = readdirSync, joinPath = join } = {},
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
      for (const entry of readdir(abs, { withFileTypes: true })) {
        const full = joinPath(abs, entry.name);
        if (entry.isDirectory()) {
          if (recursive) {
            // A recursive spread would overflow the stack on a folder with
            // hundreds of thousands of files; append one by one.
            for (const file of collect([full], { recursive, stat, readdir, joinPath })) out.push(file);
          }
        } else if (SOR_EXT.has(extname(entry.name).toLowerCase())) {
          out.push(full);
        }
      }
    } else {
      out.push(abs);
    }
  }
  return [...new Set(out)].sort();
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
export function loadEntries(files) {
  return files.map((file) => {
    try {
      const sor = parseSor(readFileSync(file));
      return { path: file, model: toModel(sor, basename(file)) };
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

export function exportCsv(out, models, lang = "ru") {
  const abs = resolve(out);
  mkdirSync(dirname(abs), { recursive: true });
  return writeEventsCsv(abs, models, lang);
}

// "2025-01-31 10:20" / "2025-01-31T10:20:30" / "31.01.2025 10:20" — interpreted as UTC.
export function parseDateArg(value, lang = "ru") {
  const s = String(value).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const [, y, mo, d, h = 0, mi = 0, se = 0] = m;
    return Math.floor(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se) / 1000);
  }
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const [, d, mo, y, h = 0, mi = 0, se = 0] = m;
    return Math.floor(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se) / 1000);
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
    onProgress,
    lang = "ru",
  } = opts;

  const t = translator(lang);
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
      if (ior !== undefined && ior !== "") {
        const n = Number(ior);
        if (!(n > 1 && n < 2)) throw new Error(t("core.ior"));
        edits.ior = n;
      }
      if (pulseNs !== undefined && pulseNs !== "") {
        const n = Number(pulseNs);
        if (!(n > 0 && n <= 100000)) throw new Error(t("core.pulse"));
        edits.pulseNs = n;
      }
      if (averagingTimeS !== undefined && averagingTimeS !== "") {
        const n = Number(averagingTimeS);
        if (!(n > 0 && n <= 86400)) throw new Error(t("core.averaging"));
        edits.averagingTimeS = n;
      }
      if (dateTs !== undefined) edits.timestamp = dateTs;
      else if (shiftDays !== undefined && shiftDays !== "") {
        const days = Number(shiftDays);
        if (!Number.isFinite(days)) throw new Error(t("core.shift"));
        if (meta.timestamp != null) edits.timestamp = meta.timestamp + Math.round(days * 86400);
      }
      if (fiberStart !== undefined && fiberStart !== "") {
        const start = Number(fiberStart);
        if (!Number.isFinite(start)) throw new Error(t("core.fiberStart"));
        edits.fiberId = String(start + index);
      }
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
