// Local graphical shell: a tiny HTTP server + browser UI (no external deps).
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { sameToken } from "./auth.mjs";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import {
  collect,
  exportCsv,
  exportXlsx,
  loadEntries,
  parseDateArg,
  sanitizeFileName,
  traceRow,
  transformFiles,
  writeNewFile,
} from "./core.mjs";
import { writeSpanReport } from "./excel.mjs";
import { writeProtocol } from "./protocol.mjs";
import { createSor } from "./generator.mjs";
import { decodeEventType, parseSor } from "./sor.mjs";
import { toModel } from "./model.mjs";
import { readTraceData, readTraceEvents, rewriteSor, updateSor } from "./writer.mjs";
import { addEvent, deleteEvent, refreshSummary, relayoutEvents, sortAndNumber, updateEvent } from "./events.mjs";
import { detectTrace, detectionSummary, normalizeDetectionOptions, toSorEvents } from "./autodetect.mjs";
import { rankBackCandidates } from "./bidir.mjs";
import { allowPath, isAllowed, isDiskRoot, diskRoot, writeFileExclusive } from "./paths.mjs";
import { openUrl, psQuote, revealPath, runPowerShell } from "./shell.mjs";
import { summaryNotRecalculated } from "./notices.mjs";
import { normalizeThresholds } from "./thresholds.mjs";
import { normalizeReportOptions, parseLogoDataUrl } from "./report.mjs";
import { renderPage } from "./page.mjs";
import { fiberLoss } from "./fiber.mjs";
import { detectLang, normalizeLang, translator } from "./i18n.mjs";
import { checksumRecalculatedText, checksumStateText, integrityText } from "./format.mjs";
import { keepPreviousFile, launcherDir, stateDir } from "./instance.mjs";
import { VERSION } from "./version.mjs";

const SOL_KM_PER_US = 0.299792458;
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 1000;

function tooManyFiles(res, files, t) {
  if (files.length <= MAX_FILES) return false;
  sendJson(res, 413, { error: t("api.tooManyFiles", { n: files.length, max: MAX_FILES }) });
  return true;
}

// A report logo is user-supplied base64. Reject a truncated or mislabelled
// image before ExcelJS starts building a workbook, so the API answers 400 and
// the server stays available for the next request.
function badLogo(res, report, t) {
  const logo = report && typeof report === "object" ? report.logo : null;
  if (typeof logo !== "string" || !logo.trim()) return false;
  try {
    parseLogoDataUrl(logo);
    return false;
  } catch (e) {
    sendJson(res, 400, { error: t("api.badLogo", { error: e.message }) });
    return true;
  }
}

// Localized warning for a rebuilt file: the CRC was recalculated, and the
// message names what the source file had. null when nothing changed.
function crcWarning(out, t) {
  return out && out.crcRecalculated ? checksumRecalculatedText(out.crcSource, t) : null;
}

function send(res, code, type, body, headers = {}) {
  res.writeHead(code, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...headers,
  });
  res.end(body);
}

function sendJson(res, code, obj) {
  send(res, code, "application/json; charset=utf-8", JSON.stringify(obj));
}

// Only paths chosen by the user (file dialogs, typed folder, opened traces) are
// readable/writable through the local API.
function denyPath(res, t) {
  sendJson(res, 403, { error: t("api.pathOutside") });
  return false;
}

function readJson(req, t, maxBytes = MAX_REQUEST_BYTES) {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        const err = new Error(t("api.requestTooLarge"));
        err.status = 413;
        req.removeAllListeners("data");
        req.resume();
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolvePromise(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch (e) {
        reject(new Error(t("api.badJson")));
      }
    });
    req.on("error", reject);
  });
}

// Form values and user registries live in the application profile, not in
// localStorage: Chromium scopes storage by origin, and the GUI listens on a
// random port, so a saved value would not survive a restart. Only these fixed
// names inside stateDir() are reachable through the API, never an arbitrary path.
const PROFILE_FILES = {
  settings: "openstv-settings.json",
  registries: "openstv-registries.json",
};
const MAX_PROFILE_BYTES = 1024 * 1024;

function profileFile(kind, dir) {
  const name = PROFILE_FILES[kind];
  if (!name) return null;
  const base = resolve(dir || stateDir());
  const full = resolve(base, name);
  const prefix = base.endsWith(sep) ? base : base + sep;
  return full.startsWith(prefix) ? full : null;
}

// A missing or damaged file is not an error: the page falls back to its defaults
// and rewrites the file on the next change. A profile larger than 1 MB is ignored
// as well, so a hand-made file cannot flood the browser.
function readProfileFile(kind, dir) {
  const file = profileFile(kind, dir);
  if (!file) return null;
  try {
    const text = readFileSync(file, "utf8");
    if (Buffer.byteLength(text, "utf8") > MAX_PROFILE_BYTES) return null;
    const data = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

// Atomic write: a temporary file in the same directory is renamed over the
// target, so a crash or a full disk never leaves a half-written profile.
function writeProfileFile(kind, dir, data) {
  const file = profileFile(kind, dir);
  if (!file) return { error: "name" };
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_PROFILE_BYTES) return { error: "large" };
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      writeFileSync(tmp, text, "utf8");
      renameSync(tmp, file);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    return { bytes };
  } catch (e) {
    return { error: "write", message: e.message };
  }
}

// Downsample a reflectogram to min/max pairs so the browser gets a light payload
// that still keeps narrow spikes and dips (important for event detection).
function downsample(points, resolutionM, maxBuckets = 1600) {
  const x = [];
  const y = [];
  if (!points || points.length === 0) return { x, y };
  const n = points.length;
  const push = (i) => {
    x.push(Number((i * resolutionM).toFixed(3)));
    y.push(Number(points[i].toFixed(3)));
  };
  if (n <= maxBuckets * 2) {
    for (let i = 0; i < n; i++) push(i);
    return { x, y };
  }
  const step = n / maxBuckets;
  for (let b = 0; b < maxBuckets; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(n, Math.floor((b + 1) * step));
    if (end <= start) continue;
    let iMin = start;
    let iMax = start;
    for (let i = start + 1; i < end; i++) {
      if (points[i] < points[iMin]) iMin = i;
      if (points[i] > points[iMax]) iMax = i;
    }
    if (iMin === iMax) {
      push(iMin);
    } else if (iMin < iMax) {
      push(iMin);
      push(iMax);
    } else {
      push(iMax);
      push(iMin);
    }
  }
  return { x, y };
}

// Keep repeated edits from piling up suffixes: a_edit -> a_crop, not a_edit_crop.
function sourceStem(file) {
  return basename(file, extname(file)).replace(/_(edit|edit2|crop|smooth|events|visual)$/i, "");
}

// File dialogs: the Electron shell injects native dialog functions; without
// them (standalone browser build) the Windows WinForms scripts are used.
function pickFolder(dialogs, title, initial) {
  if (dialogs?.pickFolder) return dialogs.pickFolder(title, initial);
  const lines = [
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
    `$d.Description = '${psQuote(title)}'`,
    "$d.ShowNewFolderButton = $true",
  ];
  if (initial) lines.push(`$d.SelectedPath = '${psQuote(initial)}'`);
  lines.push("if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }");
  return runPowerShell(lines);
}

function pickSaveFile(dialogs, title, initial, filter) {
  if (dialogs?.pickSaveFile) return dialogs.pickSaveFile(title, initial, filter);
  const name = initial ? initial.split(/[\\/]/).pop() : "";
  const lines = [
    "$d = New-Object System.Windows.Forms.SaveFileDialog",
    `$d.Title = '${psQuote(title)}'`,
    `$d.Filter = '${psQuote(filter || "All files (*.*)|*.*")}'`,
    `$d.OverwritePrompt = $true`,
  ];
  if (name) lines.push(`$d.FileName = '${psQuote(name)}'`);
  lines.push("if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }");
  return runPowerShell(lines);
}

function pickOpenFile(dialogs, title, initial, filter, multiselect = false) {
  if (dialogs?.pickOpenFile) return dialogs.pickOpenFile(title, initial, filter, multiselect);
  const lines = [
    "$d = New-Object System.Windows.Forms.OpenFileDialog",
    `$d.Title = '${psQuote(title)}'`,
    `$d.Filter = '${psQuote(filter || "All files (*.*)|*.*")}'`,
  ];
  if (multiselect) lines.push("$d.Multiselect = $true");
  if (initial) lines.push(`$d.InitialDirectory = '${psQuote(dirname(initial))}'`);
  if (multiselect) {
    lines.push("if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $d.FileNames | ForEach-Object { [Console]::Out.WriteLine($_) } }");
  } else {
    lines.push("if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }");
  }
  return runPowerShell(lines);
}

function tracePayload(rawFile, lang, t) {
  const raw = String(rawFile ?? "").trim();
  if (!raw) {
    const e = new Error(t("api.noFile"));
    e.status = 400;
    throw e;
  }
  const file = resolve(raw);
  let st;
  try {
    st = statSync(file);
  } catch {
    const e = new Error(t("api.fileNotFound", { file }));
    e.status = 400;
    throw e;
  }
  if (!st.isFile()) {
    const e = new Error(t("api.notAFile"));
    e.status = 400;
    throw e;
  }
  let sor;
  try {
    sor = parseSor(readFileSync(file));
  } catch (e) {
    const err = new Error(t("api.cantReadTrace", { error: e.message }));
    err.status = 400;
    throw err;
  }
  const model = toModel(sor, basename(file));
  const samples = downsample(sor.data?.points, sor.fxd.resolutionM, 1600);
  const fl = fiberLoss(model);
  const params = {
    date: sor.fxd.date.toISOString(),
    wavelengthNm: model.wavelengthNm,
    pulseNs: sor.fxd.pulseWidths,
    ior: model.ior,
    numAverages: model.numAverages,
    averagingTimeS: sor.fxd.averagingTimeS ?? 0,
    cable: model.gen.cableId,
    fiber: model.gen.fiberId,
    operator: model.gen.operator,
    locationA: model.gen.locationA,
    locationB: model.gen.locationB,
    comment: model.gen.comment,
    supplier: model.sup.supplier,
    otdr: model.sup.otdr,
    otdrSerial: model.sup.otdrSerial,
    module: model.sup.module,
    software: model.sup.software,
    other: model.sup.other,
    summaryStale: summaryNotRecalculated(model),
    summaryNotice: t("params.summaryStale"),
    // The interface shows the same total as the report: the instrument value
    // when it is usable, otherwise the computed one. A cropped trace keeps the
    // source summary but it no longer describes the trace, so instrumentDb is
    // null there and the panel says the instrument summary was not written.
    mainLossDb: fl.mainDb,
    mainLossSource: fl.mainSource,
    instrumentLossDb: fl.instrumentDb,
    computedLossDb: fl.computedDb,
    computedLossIncomplete: fl.computedIncomplete,
    fiberLengthForLossM: fl.lengthM,
    checksumOk: model.checksumOk,
    checksumState: model.checksumState,
    checksumVariant: model.checksumVariant,
    checksumText: checksumStateText(model.checksumState, t),
    integrity: model.integrity,
    integrityText: integrityText(model.integrity, t),
    integrityIssues: model.integrityIssues,
  };
  return {
    name: basename(file),
    path: file,
    dir: dirname(file),
    format: String(sor.format),
    points: model.points,
    rangeM: model.rangeM,
    fiberLengthM: model.fiberLengthM,
    resolutionM: model.resolutionM,
    summary: model.summary,
    params,
    events: model.events.map((e) => ({
      number: e.number,
      distanceM: Number(e.distanceM.toFixed(2)),
      type: decodeEventType(e.typeRaw, lang),
      typeRaw: e.typeRaw,
      spliceLossDb: e.spliceLossDb,
      reflectionLossDb: e.reflectionLossDb,
      slopeDbPerKm: e.slopeDbPerKm,
      comment: e.comment,
    })),
    samples,
  };
}

// Minimal facts needed to recognise the same fibre measured from the other end.
function bidirSummary(file) {
  const sor = parseSor(readFileSync(file));
  const model = toModel(sor, basename(file));
  return {
    path: resolve(file),
    cableId: model.gen.cableId,
    fiberId: model.gen.fiberId,
    wavelengthNm: model.wavelengthNm,
    rangeM: model.rangeM,
    pulseNs: model.pulseNs,
    timestamp: Math.round(model.date.getTime() / 1000),
  };
}

async function handle(req, res, opts = {}) {
  const runtime = opts.runtime ?? { lang: normalizeLang(opts.lang) ?? "ru" };
  const collectOptions = opts.collectOptions ?? {};
  const lang = runtime.lang;
  const t = translator(lang);
  const port = req.socket.localPort;
  const host = String(req.headers.host ?? "");
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return sendJson(res, 403, { error: t("api.forbiddenHost") });
  }
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
    return sendJson(res, 403, { error: t("api.forbiddenOrigin") });
  }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname.startsWith("/api/") && opts.token) {
    const given = req.headers["x-openstv-token"] || url.searchParams.get("token");
    if (!sameToken(given, opts.token)) return sendJson(res, 401, { error: t("api.unauthorized") });
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    const nonce = randomBytes(16).toString("base64");
    const html = renderPage(lang).replaceAll("__VERSION__", VERSION).replaceAll("__NONCE__", nonce);
    return send(res, 200, "text/html; charset=utf-8", html, {
      "content-security-policy":
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; ` +
        "img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
  }
  if (req.method === "GET" && url.pathname === "/favicon.ico") {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === "GET" && url.pathname === "/api/ping") {
    const marker = keepPreviousFile();
    return sendJson(res, 200, {
      ok: true,
      version: VERSION,
      lang,
      launcher: launcherDir() !== null,
      keepPrevious: marker ? existsSync(marker) : false,
    });
  }

  if (req.method === "GET" && url.pathname === "/api/profile") {
    const dir = runtime.profileDir;
    return sendJson(res, 200, {
      settings: readProfileFile("settings", dir),
      registries: readProfileFile("registries", dir),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/profile") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const kind = body.name === "settings" ? "settings" : body.name === "registries" ? "registries" : null;
    if (!kind) return sendJson(res, 400, { error: t("api.profileBadName") });
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
      return sendJson(res, 400, { error: t("api.profileBadData") });
    }
    const out = writeProfileFile(kind, runtime.profileDir, body.data);
    if (out.error === "large") return sendJson(res, 413, { error: t("api.profileTooLarge") });
    if (out.error) return sendJson(res, 400, { error: t("api.cantWrite", { error: out.message }) });
    return sendJson(res, 200, { ok: true, bytes: out.bytes });
  }

  if (req.method === "POST" && url.pathname === "/api/keep-previous") {
    const marker = keepPreviousFile();
    if (!marker) return sendJson(res, 400, { error: t("api.noLauncher") });
    const body = await readJson(req, t, runtime.maxRequestBytes);
    try {
      if (body.keep === true) {
        mkdirSync(dirname(marker), { recursive: true });
        writeFileSync(marker, "1\n", "utf8");
      } else {
        rmSync(marker, { force: true });
      }
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, { keepPrevious: body.keep === true });
  }

  // The language belongs to the server: reports are generated there, so a
  // browser-only preference would leave Excel, CSV and protocols in the old
  // language. The choice is stored next to the instance files.
  if (req.method === "POST" && url.pathname === "/api/lang") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const next = normalizeLang(body.lang);
    if (!next) return sendJson(res, 400, { error: t("api.badLang", { lang: String(body.lang ?? "") }) });
    runtime.lang = next;
    if (runtime.langFile) {
      try {
        mkdirSync(dirname(runtime.langFile), { recursive: true });
        writeFileSync(runtime.langFile, `${next}\n`, "utf8");
      } catch {
        // The in-memory switch still works; persistence is best effort.
      }
    }
    return sendJson(res, 200, { ok: true, lang: next });
  }

  if (req.method === "POST" && url.pathname === "/api/quit") {
    sendJson(res, 200, { ok: true });
    const quit = typeof opts.onQuit === "function" ? opts.onQuit : () => process.exit(0);
    setTimeout(() => {
      try {
        quit();
      } catch {
        process.exit(0);
      }
    }, 150);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/scan") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const picked = Array.isArray(body.files) ? body.files.map((f) => resolve(String(f))).filter(Boolean) : [];
    const scanWarnings = [];
    let files;
    let base;
    if (picked.length) {
      // Dragging a file that sits in a drive root (C:\file.sor) or the root
      // folder itself would silently whitelist the whole disk. That is a
      // deliberate action and must be confirmed explicitly by the user.
      const rootPicked = picked.find((f) => isDiskRoot(f) || isDiskRoot(dirname(f)));
      if (rootPicked && body.confirmRoot !== true) {
        return sendJson(res, 400, {
          error: t("api.confirmRoot", { dir: diskRoot(dirname(rootPicked)) }),
          code: "confirmRoot",
        });
      }
      picked.forEach((f) => {
        allowPath(opts.allowed, f, { confirmRoot: true });
        // Like "save" in browse: choosing a file also allows its folder, so a
        // follow-up edit without outDir can write next to the source.
        allowPath(opts.allowed, dirname(f), { confirmRoot: true });
      });
      // A drop may contain folders as well as files: expand them the same way
      // the folder scan does, otherwise a dropped directory is read as a file.
      files = collect(picked, { ...collectOptions, recursive: body.recursive !== false, warnings: scanWarnings });
      let firstIsDir = false;
      try {
        firstIsDir = statSync(picked[0]).isDirectory();
      } catch {
        // a missing path is reported below as a parse error
      }
      base = picked.length === 1 && firstIsDir ? resolve(picked[0]) : dirname(picked[0]);
      // A dropped file is an explicit choice of its folder too: a later edit
      // without outDir writes next to the source, which is what the user sees.
      allowPath(opts.allowed, base);
    } else {
      // Policy: a folder typed into the interface is an explicit user choice,
      // the same as picking it in the dialog. Only that folder is added to the
      // allowlist; every other path still needs its own choice. The request is
      // accepted only with the per-instance token and from 127.0.0.1 (see the
      // origin/host checks above), so the token is the outer boundary here.
      const dir = String(body.dir ?? "").trim();
      if (!dir) return sendJson(res, 400, { error: t("api.noFolderOrFiles") });
      let st;
      try {
        st = statSync(dir);
      } catch {
        return sendJson(res, 400, { error: t("api.folderNotFound", { dir }) });
      }
      if (!st.isDirectory()) {
        files = [resolve(dir)];
        base = dirname(files[0]);
        allowPath(opts.allowed, files[0]);
      } else {
        const resolvedDir = resolve(dir);
        // Refuse a whole-disk scan before walking it: collecting millions of
        // files and only then asking for confirmation wastes minutes and I/O.
        if (isDiskRoot(resolvedDir) && body.confirmRoot !== true) {
          return sendJson(res, 400, {
            error: t("api.confirmRoot", { dir: diskRoot(resolvedDir) }),
            code: "confirmRoot",
          });
        }
        files = collect([dir], { ...collectOptions, recursive: body.recursive !== false, warnings: scanWarnings });
        if (isDiskRoot(resolvedDir)) {
          // Scanning a whole disk is a deliberate action, not a side effect of
          // typing "C:\". The request must carry the explicit confirmation.
          base = diskRoot(resolvedDir);
          allowPath(opts.allowed, base, { confirmRoot: true });
        } else {
          base = resolvedDir;
          allowPath(opts.allowed, base);
        }
      }
    }
    const foundTotal = files.length;
    const scanWarningList = scanWarnings.map((w) => ({
      file: w.path,
      warning: t("api.folderUnreadable", { error: w.error }),
    }));
    if (foundTotal === 0) {
      return sendJson(res, 200, { rows: [], total: 0, foundTotal: 0, events: 0, errors: [], warnings: scanWarningList, suggest: null, nextOffset: null });
    }
    const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
    const limit = Math.min(MAX_FILES, Math.max(1, Math.floor(Number(body.limit) || MAX_FILES)));
    const pageFiles = files.slice(offset, offset + limit);
    const entries = loadEntries(pageFiles, { trace: false });
    const rows = [];
    const errors = [];
    let events = 0;
    for (const e of entries) {
      if (e.error) {
        errors.push({ file: e.path, error: e.error });
        continue;
      }
      const row = traceRow(e.model);
      row.path = e.path;
      rows.push(row);
      events += e.model.events.length;
    }
    return sendJson(res, 200, {
      rows,
      total: rows.length,
      foundTotal,
      offset,
      limit,
      nextOffset: offset + pageFiles.length < foundTotal ? offset + pageFiles.length : null,
      events,
      errors,
      warnings: scanWarningList,
      source: picked.length ? "files" : "dir",
      suggest: {
        xlsx: join(base, "report.xlsx"),
        csv: join(base, "events.csv"),
        outDir: `${base}_испр`,
      },
    });
  }

  if (req.method === "POST" && url.pathname === "/api/export") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    if (badLogo(res, body.report, t)) return;
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: t("api.noFilesSelected") });
    if (tooManyFiles(res, files, t)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res, t);
    const entries = loadEntries(files);
    const models = entries.filter((e) => e.model).map((e) => e.model);
    const skipped = entries.filter((e) => e.error).map((e) => ({ file: e.path, error: e.error }));
    if (models.length === 0) return sendJson(res, 400, { error: t("api.noTraceRead") });

    const type = body.type === "csv" ? "csv" : "xlsx";
    const fallback = join(resolve(files[0] ?? ".").replace(/[\\/][^\\/]+$/, ""), type === "csv" ? "events.csv" : "report.xlsx");
    const out = String(body.out ?? "").trim() || fallback;
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res, t);
    try {
      mkdirSync(dirname(resolve(out)), { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantCreateFolder", { error: e.message }) });
    }
    let abs;
    try {
      abs = type === "csv"
        ? exportCsv(out, models, lang, normalizeReportOptions(body.report))
        : await exportXlsx(out, models, lang, {
          thresholds: normalizeThresholds(body.thresholds),
          report: normalizeReportOptions(body.report),
          charts: body.charts !== false,
        });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.exportFailed", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: abs,
      traces: models.length,
      events: models.reduce((a, m) => a + m.events.length, 0),
      skipped,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/transform") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: t("api.noFilesSelected") });
    if (tooManyFiles(res, files, t)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res, t);
    const outDir = String(body.outDir ?? "").trim();
    if (!outDir) return sendJson(res, 400, { error: t("api.noOutDir") });
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);

    let dateTs;
    if (body.date !== undefined && body.date !== "") {
      if (typeof body.date === "boolean" || (typeof body.date === "number" && !Number.isFinite(body.date))) {
        return sendJson(res, 400, { error: t("core.needValue", { flag: "--date" }) });
      }
      try {
        dateTs = parseDateArg(body.date, lang);
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    let result;
    try {
      result = transformFiles(files, {
        outDir,
        dateTs,
        shiftDays: body.shiftDays,
        fiberStart: body.fiberStart,
        fiberId: body.fiberId,
        cable: body.cable,
        operator: body.operator,
        locationA: body.locationA,
        locationB: body.locationB,
        comment: body.comment,
        ior: body.ior,
        pulseNs: body.pulseNs,
        averagingTimeS: body.averagingTimeS,
        template: body.template,
        recalcCrc: !!body.recalcCrc,
        dryRun: !!body.dryRun,
        mark: { version: VERSION, operations: "transform" },
        lang,
      });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    return sendJson(res, 200, {
      written: body.dryRun ? result.planned.length : result.written,
      target: result.target,
      dryRun: !!body.dryRun,
      errors: result.errors,
      warnings: result.warnings ?? [],
    });
  }

  if (req.method === "POST" && url.pathname === "/api/trace") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const file = String(body.file ?? "").trim();
    if (!file) return sendJson(res, 400, { error: t("api.noFile") });
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    try {
      return sendJson(res, 200, tracePayload(file, lang, t));
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/bidir") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const file = String(body.file ?? "").trim();
    let backFile = String(body.backFile ?? "").trim();
    if (!file) return sendJson(res, 400, { error: t("api.noFrontTrace") });
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    if (backFile && !isAllowed(opts.allowed, backFile)) return denyPath(res, t);
    const bidirWarnings = [];
    try {
      const frontFile = resolve(file);
      let picked = null;
      if (!backFile) {
        const frontSummary = bidirSummary(frontFile);
        const nearby = collect([dirname(frontFile)], { ...collectOptions, recursive: false, warnings: bidirWarnings }).slice(0, MAX_FILES);
        const candidates = [];
        for (const candidate of nearby) {
          if (candidate === frontFile) continue;
          try {
            candidates.push(bidirSummary(candidate));
          } catch {
            // a broken file in the folder must not stop the search
          }
        }
        const ranked = rankBackCandidates(frontSummary, candidates, { lang });
        if (!ranked.length) {
          return sendJson(res, 400, {
            error: t("api.noBackTrace"),
          });
        }
        picked = ranked[0];
        backFile = picked.path;
        if (!isAllowed(opts.allowed, backFile)) return denyPath(res, t);
      }
      const front = tracePayload(frontFile, lang, t);
      const back = tracePayload(backFile, lang, t);
      const totalM = Math.max(front.rangeM, back.rangeM);
      const tol = Math.max(5, totalM * 0.002);
      const pairs = front.events.map((f) => {
        const candidates = [
          { distanceM: f.distanceM, mirrored: false },
          { distanceM: totalM - f.distanceM, mirrored: true },
        ];
        let best = null;
        let bestDiff = Infinity;
        let bestMirrored = false;
        for (const c of candidates) {
          for (const b of back.events) {
            const diff = Math.abs(b.distanceM - c.distanceM);
            if (diff < bestDiff) {
              bestDiff = diff;
              best = b;
              bestMirrored = c.mirrored;
            }
          }
        }
        const matched = best && bestDiff <= tol ? best : null;
        const forwardLoss = f.spliceLossDb;
        const backwardLoss = matched ? matched.spliceLossDb : null;
        return {
          number: f.number,
          distanceM: f.distanceM,
          mirrored: matched ? bestMirrored : null,
          forwardLossDb: forwardLoss,
          backwardLossDb: backwardLoss,
          // An average is meaningful only when both directions carry a value:
          // 32700 in one file means "not set", and treating it as zero would
          // invent a loss on the balanced link.
          averageLossDb: forwardLoss != null && backwardLoss != null
            ? Number(((forwardLoss + backwardLoss) / 2).toFixed(3))
            : null,
          forwardReflectionDb: f.reflectionLossDb,
          backwardReflectionDb: matched ? matched.reflectionLossDb : null,
          comment: f.comment,
        };
      });
      return sendJson(res, 200, {
        front,
        back,
        totalM,
        toleranceM: tol,
        pairs,
        pickedBy: picked ? "auto" : "manual",
        candidate: picked ? { path: picked.path, score: picked.score, reasons: picked.reasons } : null,
        warnings: bidirWarnings.map((w) => ({ file: w.path, warning: t("api.folderUnreadable", { error: w.error }) })),
      });
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/edit") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: t("api.noFile") });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: t("api.fileNotFound", { file }) });
    }

    const fields = body.fields && typeof body.fields === "object" ? body.fields : {};
    const edits = {};
    const text = (v) => String(v ?? "").trim();

    if (text(fields.date)) {
      try {
        edits.timestamp = parseDateArg(text(fields.date), lang);
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }
    if (text(fields.ior)) {
      const ior = Number(text(fields.ior).replace(",", "."));
      if (!isFinite(ior) || ior < 1.0 || ior > 2.0) {
        return sendJson(res, 400, { error: t("api.iorRange") });
      }
      edits.ior = ior;
    }
    for (const [key, field] of [
      ["cableId", "cable"],
      ["fiberId", "fiber"],
      ["operator", "operator"],
      ["locationA", "locationA"],
      ["locationB", "locationB"],
      ["comment", "comment"],
    ]) {
      if (fields[field] !== undefined) edits[key] = text(fields[field]);
    }

    let out;
    try {
      out = updateSor(buf, {
        ...edits,
        mark: { version: VERSION, date: new Date().toISOString(), operations: "metadata" },
      });
    } catch (e) {
      return sendJson(res, 400, {
        error: t("api.cantEditV2", { error: e.message }),
      });
    }

    const outDir = text(body.outDir) ? resolve(text(body.outDir)) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    try {
      mkdirSync(outDir, { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantCreateFolder", { error: e.message }) });
    }
    const stem = sourceStem(file);
    let target;
    try {
      mkdirSync(outDir, { recursive: true });
      target = writeFileExclusive(join(outDir, `${stem}_edit.sor`), out);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: target,
      bytes: out.length,
      crcRecalculated: out.crcRecalculated === true,
      crcWarning: crcWarning(out, t),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/reveal") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: t("api.noFile") });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    let target = file;
    try {
      if (!statSync(file).isFile()) target = dirname(file);
    } catch {
      target = dirname(file);
    }
    try {
      await revealPath(file, target === file);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantReveal", { error: e.message }) });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "POST" && url.pathname === "/api/crop") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    if (!String(body.file ?? "").trim()) return sendJson(res, 400, { error: t("api.noFile") });
    const file = resolve(String(body.file).trim());
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: t("api.fileNotFound", { file }) });
    }
    let sor;
    try {
      sor = parseSor(buf);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    let data;
    let evs;
    try {
      data = readTraceData(buf);
      evs = readTraceEvents(buf);
    } catch {
      return sendJson(res, 400, { error: t("api.cropV2") });
    }
    if (!data || !sor.data) return sendJson(res, 400, { error: t("api.noTraceData") });

    const resolution = sor.fxd.resolutionM;
    const totalM = resolution * (data.n - 1);
    const aM = Math.max(0, Math.min(Number(body.aM) || 0, totalM));
    const bM = Math.max(0, Math.min(Number(body.bM) || totalM, totalM));
    if (bM - aM < resolution * 4) return sendJson(res, 400, { error: t("api.cropTooSmall") });

    const aIdx = Math.max(0, Math.min(data.n - 2, Math.round(aM / resolution)));
    const bIdx = Math.max(aIdx + 1, Math.min(data.n - 1, Math.round(bM / resolution)));
    const newRaw = data.raw.slice(aIdx, bIdx + 1);
    const newData = { ...data, n: newRaw.length, n2: newRaw.length, raw: newRaw };

    const ior = sor.fxd.indexOfRefraction;
    const metersPerRaw = 1e-4 * SOL_KM_PER_US / ior * 1000;
    const shiftM = aIdx * resolution;
    const shiftRaw = Math.round(shiftM / metersPerRaw);
    const newEndM = (newRaw.length - 1) * resolution;

    const kept = [];
    for (const ev of evs.events) {
      const m = ev.distanceRaw * metersPerRaw;
      if (m < shiftM - resolution || m > shiftM + newEndM + resolution) continue;
      const next = { ...ev, distanceRaw: Math.max(0, ev.distanceRaw - shiftRaw) };
      for (const key of ["endOfPreviousRaw", "startOfCurrentRaw", "endOfCurrentRaw", "startOfNextRaw", "peakRaw"]) {
        if (next[key] !== undefined) next[key] = Math.max(0, next[key] - shiftRaw);
      }
      kept.push(next);
    }
    kept.forEach((ev, i) => (ev.number = i + 1));

    const maxRaw = newData.n - 1;
    const clampRaw = (v) => Math.max(0, Math.min(maxRaw, v));
    const shifted = evs.summary
      ? {
          ...evs.summary,
          lossStartRaw: clampRaw(evs.summary.lossStartRaw - shiftRaw),
          lossEndRaw: clampRaw(evs.summary.lossEndRaw - shiftRaw),
          orlStartRaw: clampRaw(evs.summary.orlStartRaw - shiftRaw),
          orlFinishRaw: clampRaw(evs.summary.orlFinishRaw - shiftRaw),
        }
      : null;
    const summary = refreshSummary(shifted, kept).summary;

    let out;
    try {
      out = rewriteSor(buf, {
        data: newData,
        events: { events: kept, summary },
        numDataPoints: newData.n,
        mark: { version: VERSION, date: new Date().toISOString(), operations: "crop" },
      });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantRebuild", { error: e.message }) });
    }

    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    const stem = sourceStem(file);
    let target;
    try {
      mkdirSync(outDir, { recursive: true });
      // A second crop keeps both results: the name gets _2, _3, ... An existing
      // symbolic link is refused by writeFileExclusive.
      target = writeFileExclusive(join(outDir, `${stem}_crop.sor`), out);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: target,
      points: newData.n,
      rangeM: Number(newEndM.toFixed(3)),
      events: kept.length,
      bytes: out.length,
      crcRecalculated: out.crcRecalculated === true,
      crcWarning: crcWarning(out, t),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/denoise") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: t("api.noFile") });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: t("api.fileNotFound", { file }) });
    }
    let sor;
    try {
      sor = parseSor(buf);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    let data;
    try {
      data = readTraceData(buf);
    } catch {
      return sendJson(res, 400, { error: t("api.denoiseV2") });
    }
    if (!data || !sor.data) return sendJson(res, 400, { error: t("api.noTraceData") });
    const resolution = sor.fxd.resolutionM;
    const totalM = resolution * (data.n - 1);
    const aM = Math.max(0, Math.min(Number(body.aM) || 0, totalM));
    const bM = Math.max(0, Math.min(Number(body.bM) || totalM, totalM));
    const width = Math.max(3, Math.min(101, Math.round(Number(body.width) || 9) | 1));
    const aIdx = Math.max(0, Math.round(aM / resolution));
    const bIdx = Math.min(data.n - 1, Math.round(bM / resolution));
    if (bIdx - aIdx < width) return sendJson(res, 400, { error: t("api.spanTooShort") });

    const raw = Uint16Array.from(data.raw);
    const half = (width - 1) >> 1;
    const window = [];
    for (let i = aIdx; i <= bIdx; i++) {
      const lo = Math.max(aIdx, i - half);
      const hi = Math.min(bIdx, i + half);
      let sum = 0;
      let count = 0;
      for (let j = lo; j <= hi; j++) {
        sum += data.raw[j];
        count++;
      }
      window.push([i, Math.round(sum / count)]);
    }
    for (const [i, v] of window) raw[i] = v;

    let out;
    try {
      out = rewriteSor(buf, {
        data: { ...data, raw },
        mark: { version: VERSION, date: new Date().toISOString(), operations: "denoise" },
      });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantRebuild", { error: e.message }) });
    }
    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    const stem = sourceStem(file);
    let target;
    try {
      mkdirSync(outDir, { recursive: true });
      target = writeFileExclusive(join(outDir, `${stem}_smooth.sor`), out);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: target,
      fromM: Number(aM.toFixed(3)),
      toM: Number(bM.toFixed(3)),
      width,
      bytes: out.length,
      crcRecalculated: out.crcRecalculated === true,
      crcWarning: crcWarning(out, t),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/event") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: t("api.noFile") });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: t("api.fileNotFound", { file }) });
    }
    let sor;
    try {
      sor = parseSor(buf);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    let evs;
    try {
      evs = readTraceEvents(buf);
    } catch {
      return sendJson(res, 400, { error: t("api.eventV2") });
    }
    if (!evs) return sendJson(res, 400, { error: t("api.noEventBlock") });
    const ior = sor.fxd.indexOfRefraction;
    const metersPerRaw = 1e-4 * SOL_KM_PER_US / ior * 1000;
    const toRaw = (m) => Math.max(0, Math.round(Number(m) / metersPerRaw));
    const toDb1000 = (v) => Math.round(Number(v) * 1000);
    const rangeM = sor.fxd.rangeM;

    let events = evs.events.map((e) => ({ ...e }));
    const action = String(body.action ?? "");
    const payload = body.event && typeof body.event === "object" ? body.event : {};
    const rangeRaw = Math.max(1, Math.round(rangeM / metersPerRaw));
    let geometryChanged = false;
    let autodetectWarnings = [];
    let detectParams = null;

    try {
      if (action === "add") {
        geometryChanged = addEvent(events, payload, { toRaw, rangeRaw, toDb1000, lang }).geometryChanged;
      } else if (action === "delete") {
        const r = deleteEvent(events, body.index, lang);
        events = r.events;
        geometryChanged = r.geometryChanged;
      } else if (action === "update") {
        geometryChanged = updateEvent(events, body.index, payload, { toRaw, rangeRaw, toDb1000, lang }).geometryChanged;
      } else if (action === "detect") {
        // Replace the whole table with what the detector sees on the trace. The
        // instrument summary is kept as is and only its loss window is clipped.
        const options = normalizeDetectionOptions(body.options ?? {});
        const detected = detectTrace(toModel(sor, file, { trace: true }), options);
        if (detected.events.length === 0) return sendJson(res, 400, { error: t("api.autodetectEmpty") });
        events = toSorEvents(detected, { toRaw, toDb1000, rangeRaw, maxEvents: options.maxEvents });
        autodetectWarnings = events.warnings ?? [];
        detectParams = detectionSummary(options);
        geometryChanged = true;
      } else {
        return sendJson(res, 400, { error: t("api.unknownEventAction") });
      }
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }

    sortAndNumber(events);
    if (geometryChanged) relayoutEvents(events, rangeRaw);
    const { summary, adjusted } = refreshSummary(evs.summary, events);
    const totalsPreserved = evs.summary !== null;

    let out;
    const changesLossOrGeometry = ["spliceLossDb", "reflectionLossDb", "slopeDbPerKm", "distanceM", "type"].some(
      (key) => payload[key] !== undefined
    );
    // A comment-only edit does not change any loss, so it must not mark the
    // instrument summary as stale; it is recorded as a metadata change.
    const operation =
      action === "update" && !changesLossOrGeometry && !geometryChanged ? "metadata" : "event-edit";
    try {
      out = rewriteSor(buf, {
        events: { events, summary },
        mark: detectParams
          ? { version: VERSION, date: new Date().toISOString(), operations: "detect", params: detectParams }
          : { version: VERSION, date: new Date().toISOString(), operations: operation },
      });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantRebuild", { error: e.message }) });
    }
    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    const stem = sourceStem(file);
    let target;
    try {
      mkdirSync(outDir, { recursive: true });
      target = writeFileExclusive(join(outDir, `${stem}_events.sor`), out);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: target,
      events: events.length,
      totalsPreserved,
      summaryAdjusted: adjusted,
      crcRecalculated: out.crcRecalculated === true,
      crcWarning: crcWarning(out, t),
      warnings: autodetectWarnings,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/span") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    if (badLogo(res, body.report, t)) return;
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: t("api.noFilesSelected") });
    if (tooManyFiles(res, files, t)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res, t);
    const entries = loadEntries(files);
    const models = entries.filter((e) => e.model).map((e) => e.model);
    if (models.length === 0) return sendJson(res, 400, { error: t("api.noTraceRead") });
    const eventA = body.eventA ?? 1;
    const eventB = body.eventB ?? 2;
    const out = String(body.out ?? "").trim() ||
      join(resolve(files[0] ?? ".").replace(/[\\/][^\\/]+$/, ""), "span_report.xlsx");
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res, t);
    let saved;
    try {
      saved = await writeSpanReport(out, models, { eventA, eventB, lang, report: normalizeReportOptions(body.report) });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.spanFailed", { error: e.message }) });
    }
    return sendJson(res, 200, { out: saved.out, rows: saved.rows, traces: models.length, eventA, eventB });
  }

  if (req.method === "POST" && url.pathname === "/api/protocol") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: t("api.noFilesSelected") });
    if (tooManyFiles(res, files, t)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res, t);
    const entries = loadEntries(files);
    const models = entries.filter((e) => e.model).map((e) => e.model);
    if (models.length === 0) return sendJson(res, 400, { error: t("api.noTraceRead") });
    const out = String(body.out ?? "").trim() ||
      join(resolve(files[0] ?? ".").replace(/[\\/][^\\/]+$/, ""), "protocol.html");
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res, t);
    let saved;
    try {
      saved = writeProtocol(out, models, {
        kind: body.kind,
        org: body.org,
        object: body.object,
        cable: body.cable,
        date: body.date,
        normPerKm: body.normPerKm,
        endEventLoss: body.endEventLoss,
        lang,
      });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.protocolFailed", { error: e.message }) });
    }
    return sendJson(res, 200, { out: saved, traces: models.length });
  }

  if (req.method === "POST" && url.pathname === "/api/create") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const outDir = String(body.outDir ?? "").trim();
    if (!outDir) return sendJson(res, 400, { error: t("api.noOutDir") });
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    const rangeM = Number(body.rangeM);
    if (!isFinite(rangeM) || rangeM < 10 || rangeM > 500000) {
      return sendJson(res, 400, { error: t("api.rangeInvalid") });
    }
    const points = Number(body.points) || 3000;
    if (points < 250 || points > 200000) {
      return sendJson(res, 400, { error: t("api.pointsInvalid") });
    }
    const rawEvents = Array.isArray(body.events) ? body.events : [];
    for (const e of rawEvents) {
      if (!e || !Number.isFinite(Number(e.distanceM)) || Number(e.distanceM) < 0) {
        return sendJson(res, 400, { error: t("api.event.distance") });
      }
      for (const key of ["spliceLossDb", "reflectionLossDb", "slopeDbPerKm"]) {
        if (e[key] !== undefined && !Number.isFinite(Number(e[key]))) {
          return sendJson(res, 400, { error: t("api.event.lossNumber") });
        }
      }
    }
    const events = rawEvents.map((e) => ({
      distanceM: Math.max(0, Number(e.distanceM)),
      spliceLossDb: Number(e.spliceLossDb) || 0,
      reflectionLossDb: Number(e.reflectionLossDb) || 0,
      slopeDbPerKm: Number(e.slopeDbPerKm) || 0,
      comment: String(e.comment ?? ""),
    }));
    const bad = events.find((e) => e.distanceM > rangeM);
    if (bad) return sendJson(res, 400, { error: t("api.eventOutside", { km: (bad.distanceM / 1000).toFixed(3) }) });

    let buf;
    try {
      buf = createSor({
        rangeM,
        points,
        ior: Number(body.ior) || 1.468,
        wavelengthNm: Number(body.wavelengthNm) || 1310,
        pulseNs: Number(body.pulseNs) || 10,
        slopeDbPerKm: Number(body.slopeDbPerKm) || 0.35,
        noiseDb: Number(body.noiseDb) || 0.02,
        cableId: String(body.cableId ?? ""),
        fiberId: String(body.fiberId ?? ""),
        operator: String(body.operator ?? ""),
        comment: String(body.comment ?? ""),
        locationA: String(body.locationA ?? ""),
        locationB: String(body.locationB ?? ""),
        events,
      });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.createFailed", { error: e.message }) });
    }

    try {
      mkdirSync(resolve(outDir), { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantCreateFolder", { error: e.message }) });
    }
    const rawName = String(body.name ?? "").trim() || "new_trace.sor";
    const name = sanitizeFileName(/\.sor$/i.test(rawName) ? rawName : `${rawName}.sor`);
    const target = join(resolve(outDir), name);
    try {
      writeNewFile(target, buf, lang);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: target,
      bytes: buf.length,
      points,
      rangeM,
      events: events.length,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/measure") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: t("api.noFilesSelected") });
    if (tooManyFiles(res, files, t)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res, t);
    const outDir = String(body.outDir ?? "").trim();
    if (!outDir) return sendJson(res, 400, { error: t("api.noOutDir") });
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    const ior = body.ior !== undefined && String(body.ior).trim() ? Number(String(body.ior).replace(",", ".")) : undefined;
    if (ior !== undefined && (!isFinite(ior) || ior < 1 || ior > 2)) {
      return sendJson(res, 400, { error: t("api.iorRange") });
    }
    const pulseNs = body.pulseNs !== undefined && String(body.pulseNs).trim() ? Number(body.pulseNs) : undefined;
    const averagingTimeS = body.averagingTimeS !== undefined && String(body.averagingTimeS).trim()
      ? Number(body.averagingTimeS)
      : undefined;
    if (pulseNs === undefined && averagingTimeS === undefined && ior === undefined) {
      return sendJson(res, 400, { error: t("api.noMeasureParam") });
    }

    try {
      mkdirSync(resolve(outDir), { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantCreateFolder", { error: e.message }) });
    }
    const written = [];
    const errors = [];
    const warnings = [];
    for (const f of files) {
      try {
        let buf = readFileSync(f);
        let crcSource = null;
        if (ior !== undefined) {
          buf = updateSor(buf, { ior, mark: { version: VERSION, date: new Date().toISOString(), operations: "measure" } });
          if (buf.crcRecalculated) crcSource = buf.crcSource;
        }
        if (pulseNs !== undefined || averagingTimeS !== undefined) {
          buf = rewriteSor(buf, {
            pulseNs,
            averagingTimeS,
            mark: { version: VERSION, date: new Date().toISOString(), operations: "measure" },
          });
          if (!crcSource && buf.crcRecalculated) crcSource = buf.crcSource;
        }
        const target = join(resolve(outDir), basename(f));
        writeNewFile(target, buf, lang);
        written.push(target);
        if (crcSource) warnings.push({ file: f, warning: checksumRecalculatedText(crcSource, t) });
      } catch (e) {
        errors.push({ file: f, error: e.message });
      }
    }
    return sendJson(res, 200, {
      written: written.length,
      target: resolve(outDir),
      errors,
      warnings,
      crcRecalculated: warnings.length,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/setpoint") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: t("api.noFile") });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: t("api.fileNotFound", { file }) });
    }
    let sor;
    try {
      sor = parseSor(buf);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    let data;
    try {
      data = readTraceData(buf);
    } catch {
      return sendJson(res, 400, { error: t("api.visualV2") });
    }
    if (!data) return sendJson(res, 400, { error: t("api.noTraceData") });
    const points = Array.isArray(body.points) ? body.points : [];
    if (!points.length) return sendJson(res, 400, { error: t("api.noChangedPoints") });

    let ref = sor.fxd.noiseFloorLevel > 0 ? sor.fxd.noiseFloorLevel : 0;
    if (!ref) for (let i = 0; i < data.raw.length; i++) if (data.raw[i] > ref) ref = data.raw[i];
    const countsPerDb = data.countsPerDb || 1000;
    const resolution = sor.fxd.resolutionM;
    const raw = Uint16Array.from(data.raw);
    let changed = 0;
    for (const p of points) {
      const idx = Math.round(Number(p.distanceM) / resolution);
      if (!isFinite(idx) || idx < 0 || idx >= raw.length) continue;
      const level = Math.max(0, Math.min(65, Number(p.levelDb) || 0));
      raw[idx] = Math.max(0, Math.min(65535, Math.round(ref - level * countsPerDb)));
      changed++;
    }
    if (!changed) return sendJson(res, 400, { error: t("api.pointsOutside") });

    let out;
    try {
      out = rewriteSor(buf, {
        data: { ...data, raw },
        mark: { version: VERSION, date: new Date().toISOString(), operations: "visual" },
      });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantRebuild", { error: e.message }) });
    }
    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res, t);
    const stem = sourceStem(file);
    let target;
    try {
      mkdirSync(outDir, { recursive: true });
      target = writeFileExclusive(join(outDir, `${stem}_visual.sor`), out);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
    return sendJson(res, 200, {
      out: target,
      changed,
      crcRecalculated: out.crcRecalculated === true,
      crcWarning: crcWarning(out, t),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/logo") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const file = String(body.file ?? "").trim();
    if (!file) return sendJson(res, 400, { error: t("api.noFile") });
    if (!isAllowed(opts.allowed, file)) return denyPath(res, t);
    const ext = extname(file).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : null;
    if (!mime) return sendJson(res, 400, { error: t("api.logoType") });
    let buf;
    try {
      buf = readFileSync(file);
    } catch (e) {
      return sendJson(res, 400, { error: t("api.fileNotFound", { file }) });
    }
    if (buf.length > 4 * 1024 * 1024) return sendJson(res, 400, { error: t("api.logoTooLarge") });
    const signatureOk = mime === "image/png"
      ? buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (!signatureOk) return sendJson(res, 400, { error: t("api.logoCorrupt") });
    return sendJson(res, 200, { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, file });
  }

  if (req.method === "POST" && url.pathname === "/api/screenshot") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const out = String(body.out ?? "").trim();
    if (!out) return sendJson(res, 400, { error: t("api.noOutFile") });
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res, t);
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl ?? ""));
    if (!m) return sendJson(res, 400, { error: t("api.noPngData") });
    const buf = Buffer.from(m[1], "base64");
    if (buf.length > 16 * 1024 * 1024) return sendJson(res, 400, { error: t("api.pngTooLarge") });
    try {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      const written = writeFileExclusive(resolve(out), buf);
      return sendJson(res, 200, { out: written, bytes: buf.length });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/registries") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const out = String(body.out ?? "").trim();
    if (!out) return sendJson(res, 400, { error: t("api.noOutFile") });
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res, t);
    const text = String(body.json ?? "");
    if (!text) return sendJson(res, 400, { error: t("api.noJsonData") });
    if (Buffer.byteLength(text, "utf8") > 1024 * 1024) return sendJson(res, 400, { error: t("api.jsonTooLarge") });
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return sendJson(res, 400, { error: t("api.registriesBadJson") });
    }
    const buf = Buffer.from(JSON.stringify(parsed, null, 2) + "\n", "utf8");
    try {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      const written = writeFileExclusive(resolve(out), buf);
      return sendJson(res, 200, { out: written, bytes: buf.length });
    } catch (e) {
      return sendJson(res, 400, { error: t("api.cantWrite", { error: e.message }) });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/browse") {
    const body = await readJson(req, t, runtime.maxRequestBytes);
    const kind = body.kind === "save" ? "save" : body.kind === "open" ? "open" : body.kind === "files" ? "files" : body.kind === "image" ? "image" : "dir";
    const title = String(body.title ?? t(kind === "save" ? "api.browse.save" : kind === "files" ? "api.browse.files" : kind === "open" ? "api.browse.open" : kind === "image" ? "api.browse.image" : "api.browse.dir"));
    const initial = String(body.default ?? "");
    if (kind === "files") {
      const filter = t("api.filter.traces");
      const out = await pickOpenFile(opts.dialogs, title, initial, filter, true);
      const paths = out ? out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
      paths.forEach((p) => allowPath(opts.allowed, p, { confirmRoot: true }));
      return sendJson(res, 200, { paths });
    }
    if (kind === "open") {
      const filter = t("api.filter.traces");
      const picked = await pickOpenFile(opts.dialogs, title, initial, filter);
      if (picked) allowPath(opts.allowed, picked, { confirmRoot: true });
      return sendJson(res, 200, { path: picked });
    }
    if (kind === "image") {
      const filter = t("api.filter.images");
      const picked = await pickOpenFile(opts.dialogs, title, initial, filter);
      if (picked) allowPath(opts.allowed, picked, { confirmRoot: true });
      return sendJson(res, 200, { path: picked });
    }
    if (kind === "save") {
      const filter = /\.csv$/i.test(initial)
        ? t("api.filter.csv")
        : /\.html?$/i.test(initial)
          ? t("api.filter.html")
          : /\.json$/i.test(initial)
            ? t("api.filter.json")
            : /\.png$/i.test(initial)
              ? t("api.filter.png")
              : t("api.filter.excel");
      const picked = await pickSaveFile(opts.dialogs, title, initial, filter);
      if (picked) {
        allowPath(opts.allowed, picked, { confirmRoot: true });
        allowPath(opts.allowed, dirname(picked), { confirmRoot: true });
      }
      return sendJson(res, 200, { path: picked });
    }
    const folder = await pickFolder(opts.dialogs, title, initial);
    if (folder) allowPath(opts.allowed, folder, { confirmRoot: true });
    return sendJson(res, 200, { path: folder });
  }

  return sendJson(res, 404, { error: t("api.notFound") });
}

export { openUrl as openBrowserUrl };

export function startGui({
  port = 0,
  openBrowser = true,
  onQuit,
  token,
  dialogs = null,
  lang,
  profileDir = stateDir(),
  langFile,
  maxRequestBytes = MAX_REQUEST_BYTES,
  collectOptions = {},
} = {}) {
  const secret = token || randomBytes(16).toString("hex");
  const allowed = new Set();
  // The language file sits next to the settings and registries. An explicit
  // langFile (including "" to disable persistence in tests) always wins.
  const langPath = langFile === undefined ? join(profileDir, "openstv.lang") : langFile;
  // Explicit option (tests, the desktop shell) wins, then the saved choice,
  // then the operating-system locale on the first run.
  let initialLang = normalizeLang(lang);
  if (!initialLang && langPath) {
    try {
      initialLang = normalizeLang(readFileSync(langPath, "utf8"));
    } catch {
      // no saved choice yet
    }
  }
  if (!initialLang) initialLang = detectLang();
  const runtime = { lang: initialLang, langFile: langPath, profileDir, maxRequestBytes };
  const server = createServer((req, res) => {
    handle(req, res, { onQuit, token: secret, allowed, dialogs, runtime, collectOptions }).catch((e) => {
      try {
        sendJson(res, e?.status || 500, { error: e?.message ?? String(e) });
      } catch {
        res.destroy();
      }
    });
  });

  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      const url = `http://127.0.0.1:${actual}/?token=${secret}`;
      if (openBrowser) {
        openUrl(url).catch((e) => {
          console.error(translator(runtime.lang)("api.cantOpenBrowser", { error: e.message }));
        });
      }
      resolvePromise({
        url,
        token: secret,
        lang: runtime.lang,
        server,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

export { VERSION as GUI_VERSION };
