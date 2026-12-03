// Local graphical shell: a tiny HTTP server + browser UI (no external deps).
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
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
import { parseSor } from "./sor.mjs";
import { toModel } from "./model.mjs";
import { readTraceData, readTraceEvents, rewriteSor, updateSor } from "./writer.mjs";
import { addEvent, deleteEvent, refreshSummary, relayoutEvents, sortAndNumber, updateEvent } from "./events.mjs";
import { rankBackCandidates } from "./bidir.mjs";
import { allowPath, isAllowed } from "./paths.mjs";
import { openUrl, psQuote, revealPath, runPowerShell } from "./shell.mjs";
import { SUMMARY_STALE_TEXT, summaryNotRecalculated } from "./notices.mjs";
import { PAGE } from "./page.mjs";

const VERSION = "1.3.6";
const SOL_KM_PER_US = 0.299792458;
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 1000;

function tooManyFiles(res, files) {
  if (files.length <= MAX_FILES) return false;
  sendJson(res, 413, { error: `слишком много файлов (${files.length}), максимум ${MAX_FILES}` });
  return true;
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
function denyPath(res) {
  sendJson(res, 403, { error: "путь вне выбранных папок" });
  return false;
}

function readJson(req) {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(new Error("слишком большой запрос"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolvePromise(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch (e) {
        reject(new Error("некорректный JSON"));
      }
    });
    req.on("error", reject);
  });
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
  return basename(file, extname(file)).replace(/_(edit|edit2|crop|smooth|events)$/i, "");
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
    `$d.Filter = '${psQuote(filter || "Все файлы (*.*)|*.*")}'`,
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
    `$d.Filter = '${psQuote(filter || "Все файлы (*.*)|*.*")}'`,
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

function tracePayload(rawFile) {
  const raw = String(rawFile ?? "").trim();
  if (!raw) {
    const e = new Error("не указан файл");
    e.status = 400;
    throw e;
  }
  const file = resolve(raw);
  let st;
  try {
    st = statSync(file);
  } catch {
    const e = new Error(`файл не найден: ${file}`);
    e.status = 400;
    throw e;
  }
  if (!st.isFile()) {
    const e = new Error("это не файл");
    e.status = 400;
    throw e;
  }
  let sor;
  try {
    sor = parseSor(readFileSync(file));
  } catch (e) {
    const err = new Error(`не удалось прочитать трассу: ${e.message}`);
    err.status = 400;
    throw err;
  }
  const model = toModel(sor, basename(file));
  const samples = downsample(sor.data?.points, sor.fxd.resolutionM, 1600);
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
    summaryNotice: SUMMARY_STALE_TEXT,
    checksumOk: model.checksumOk,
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
      type: e.type,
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
  const port = req.socket.localPort;
  const host = String(req.headers.host ?? "");
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return sendJson(res, 403, { error: "forbidden host" });
  }
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
    return sendJson(res, 403, { error: "forbidden origin" });
  }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname.startsWith("/api/") && opts.token) {
    const given = req.headers["x-openstv-token"] || url.searchParams.get("token");
    if (given !== opts.token) return sendJson(res, 401, { error: "unauthorized" });
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    const nonce = randomBytes(16).toString("base64");
    const html = PAGE.replaceAll("__VERSION__", VERSION).replaceAll("__NONCE__", nonce);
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
    return sendJson(res, 200, { ok: true, version: VERSION });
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
    const body = await readJson(req);
    const picked = Array.isArray(body.files) ? body.files.map((f) => resolve(String(f))).filter(Boolean) : [];
    let files;
    let base;
    if (picked.length) {
      picked.forEach((f) => allowPath(opts.allowed, f));
      // A drop may contain folders as well as files: expand them the same way
      // the folder scan does, otherwise a dropped directory is read as a file.
      files = collect(picked, { recursive: body.recursive !== false });
      let firstIsDir = false;
      try {
        firstIsDir = statSync(picked[0]).isDirectory();
      } catch {
        // a missing path is reported below as a parse error
      }
      base = picked.length === 1 && firstIsDir ? resolve(picked[0]) : dirname(picked[0]);
    } else {
      // Policy: a folder typed into the interface is an explicit user choice,
      // the same as picking it in the dialog. Only that folder is added to the
      // allowlist; every other path still needs its own choice. The request is
      // accepted only with the per-instance token and from 127.0.0.1 (see the
      // origin/host checks above), so the token is the outer boundary here.
      const dir = String(body.dir ?? "").trim();
      if (!dir) return sendJson(res, 400, { error: "не указана папка или файлы" });
      let st;
      try {
        st = statSync(dir);
      } catch {
        return sendJson(res, 400, { error: `папка не найдена: ${dir}` });
      }
      if (!st.isDirectory()) {
        files = [resolve(dir)];
        base = dirname(files[0]);
        allowPath(opts.allowed, files[0]);
      } else {
        files = collect([dir], { recursive: body.recursive !== false });
        base = resolve(dir).replace(/[\\/]+$/, "");
        allowPath(opts.allowed, base);
      }
    }
    const foundTotal = files.length;
    if (foundTotal === 0) {
      return sendJson(res, 200, { rows: [], total: 0, foundTotal: 0, events: 0, errors: [], suggest: null, nextOffset: null });
    }
    const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
    const limit = Math.min(MAX_FILES, Math.max(1, Math.floor(Number(body.limit) || MAX_FILES)));
    const pageFiles = files.slice(offset, offset + limit);
    const entries = loadEntries(pageFiles);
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
      source: picked.length ? "files" : "dir",
      suggest: {
        xlsx: join(base, "report.xlsx"),
        csv: join(base, "events.csv"),
        outDir: `${base}_испр`,
      },
    });
  }

  if (req.method === "POST" && url.pathname === "/api/export") {
    const body = await readJson(req);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: "не выбраны файлы" });
    if (tooManyFiles(res, files)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res);
    const entries = loadEntries(files);
    const models = entries.filter((e) => e.model).map((e) => e.model);
    const skipped = entries.filter((e) => e.error).map((e) => ({ file: e.path, error: e.error }));
    if (models.length === 0) return sendJson(res, 400, { error: "не удалось прочитать ни одной трассы" });

    const type = body.type === "csv" ? "csv" : "xlsx";
    const fallback = join(resolve(files[0] ?? ".").replace(/[\\/][^\\/]+$/, ""), type === "csv" ? "events.csv" : "report.xlsx");
    const out = String(body.out ?? "").trim() || fallback;
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res);
    try {
      mkdirSync(dirname(resolve(out)), { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось создать папку: ${e.message}` });
    }
    const abs = type === "csv" ? exportCsv(out, models) : await exportXlsx(out, models);
    return sendJson(res, 200, {
      out: abs,
      traces: models.length,
      events: models.reduce((a, m) => a + m.events.length, 0),
      skipped,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/transform") {
    const body = await readJson(req);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: "не выбраны файлы" });
    if (tooManyFiles(res, files)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res);
    const outDir = String(body.outDir ?? "").trim();
    if (!outDir) return sendJson(res, 400, { error: "не указана папка результата" });
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);

    let dateTs;
    if (body.date) {
      try {
        dateTs = parseDateArg(body.date);
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    const result = transformFiles(files, {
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
      dryRun: !!body.dryRun,
    });
    return sendJson(res, 200, {
      written: body.dryRun ? result.planned.length : result.written,
      target: result.target,
      dryRun: !!body.dryRun,
      errors: result.errors,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/trace") {
    const body = await readJson(req);
    const file = String(body.file ?? "").trim();
    if (!file) return sendJson(res, 400, { error: "не указан файл" });
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    try {
      return sendJson(res, 200, tracePayload(file));
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/bidir") {
    const body = await readJson(req);
    const file = String(body.file ?? "").trim();
    let backFile = String(body.backFile ?? "").trim();
    if (!file) return sendJson(res, 400, { error: "не указана прямая трасса" });
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    if (backFile && !isAllowed(opts.allowed, backFile)) return denyPath(res);
    try {
      const frontFile = resolve(file);
      let picked = null;
      if (!backFile) {
        const frontSummary = bidirSummary(frontFile);
        const nearby = collect([dirname(frontFile)], { recursive: false }).slice(0, MAX_FILES);
        const candidates = [];
        for (const candidate of nearby) {
          if (candidate === frontFile) continue;
          try {
            candidates.push(bidirSummary(candidate));
          } catch {
            // a broken file in the folder must not stop the search
          }
        }
        const ranked = rankBackCandidates(frontSummary, candidates);
        if (!ranked.length) {
          return sendJson(res, 400, {
            error: "обратная трасса не найдена: в папке нет файла с тем же кабелем, волокном и длиной",
          });
        }
        picked = ranked[0];
        backFile = picked.path;
        if (!isAllowed(opts.allowed, backFile)) return denyPath(res);
      }
      const front = tracePayload(frontFile);
      const back = tracePayload(backFile);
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
        return {
          number: f.number,
          distanceM: f.distanceM,
          mirrored: matched ? bestMirrored : null,
          forwardLossDb: f.spliceLossDb,
          backwardLossDb: matched ? matched.spliceLossDb : null,
          averageLossDb: matched ? Number(((f.spliceLossDb + matched.spliceLossDb) / 2).toFixed(3)) : null,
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
      });
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/edit") {
    const body = await readJson(req);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: "не указан файл" });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: `файл не найден: ${file}` });
    }

    const fields = body.fields && typeof body.fields === "object" ? body.fields : {};
    const edits = {};
    const text = (v) => String(v ?? "").trim();

    if (text(fields.date)) {
      try {
        edits.timestamp = parseDateArg(text(fields.date));
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }
    if (text(fields.ior)) {
      const ior = Number(text(fields.ior).replace(",", "."));
      if (!isFinite(ior) || ior < 1.0 || ior > 2.0) {
        return sendJson(res, 400, { error: "показатель преломления должен быть в диапазоне 1.0…2.0" });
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
      out = updateSor(buf, edits);
    } catch (e) {
      return sendJson(res, 400, {
        error: `не удалось изменить файл: ${e.message}. Правка поддерживается только для формата Bellcore v2.`,
      });
    }

    const outDir = text(body.outDir) ? resolve(text(body.outDir)) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    try {
      mkdirSync(outDir, { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось создать папку: ${e.message}` });
    }
    const stem = sourceStem(file);
    let target = join(outDir, `${stem}_edit.sor`);
    if (resolve(target) === file) target = join(outDir, `${stem}_edit2.sor`);
    try {
      writeNewFile(target, out);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось записать файл: ${e.message}` });
    }
    return sendJson(res, 200, { out: target, bytes: out.length });
  }

  if (req.method === "POST" && url.pathname === "/api/reveal") {
    const body = await readJson(req);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: "не указан файл" });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    let target = file;
    try {
      if (!statSync(file).isFile()) target = dirname(file);
    } catch {
      target = dirname(file);
    }
    try {
      revealPath(file, target === file);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось открыть проводник: ${e.message}` });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "POST" && url.pathname === "/api/crop") {
    const body = await readJson(req);
    if (!String(body.file ?? "").trim()) return sendJson(res, 400, { error: "не указан файл" });
    const file = resolve(String(body.file).trim());
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: `файл не найден: ${file}` });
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
      return sendJson(res, 400, { error: "обрезка поддерживается только для SOR v2 (блок Map)" });
    }
    if (!data || !sor.data) return sendJson(res, 400, { error: "в файле нет данных рефлектограммы" });

    const resolution = sor.fxd.resolutionM;
    const totalM = resolution * (data.n - 1);
    const aM = Math.max(0, Math.min(Number(body.aM) || 0, totalM));
    const bM = Math.max(0, Math.min(Number(body.bM) || totalM, totalM));
    if (bM - aM < resolution * 4) return sendJson(res, 400, { error: "диапазон обрезки слишком мал" });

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
        mark: { version: VERSION, date: new Date().toISOString(), operations: "обрезка" },
      });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось пересобрать файл: ${e.message}` });
    }

    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    mkdirSync(outDir, { recursive: true });
    const stem = sourceStem(file);
    const target = join(outDir, `${stem}_crop.sor`);
    try {
      writeNewFile(target, out);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось записать файл: ${e.message}` });
    }
    return sendJson(res, 200, {
      out: target,
      points: newData.n,
      rangeM: Number(newEndM.toFixed(3)),
      events: kept.length,
      bytes: out.length,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/denoise") {
    const body = await readJson(req);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: "не указан файл" });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: `файл не найден: ${file}` });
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
      return sendJson(res, 400, { error: "шумоподавление поддерживается только для SOR v2 (блок Map)" });
    }
    if (!data || !sor.data) return sendJson(res, 400, { error: "в файле нет данных рефлектограммы" });
    const resolution = sor.fxd.resolutionM;
    const totalM = resolution * (data.n - 1);
    const aM = Math.max(0, Math.min(Number(body.aM) || 0, totalM));
    const bM = Math.max(0, Math.min(Number(body.bM) || totalM, totalM));
    const width = Math.max(3, Math.min(101, Math.round(Number(body.width) || 9) | 1));
    const aIdx = Math.max(0, Math.round(aM / resolution));
    const bIdx = Math.min(data.n - 1, Math.round(bM / resolution));
    if (bIdx - aIdx < width) return sendJson(res, 400, { error: "участок короче окна сглаживания" });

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
        mark: { version: VERSION, date: new Date().toISOString(), operations: "шумоподавление" },
      });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось пересобрать файл: ${e.message}` });
    }
    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    mkdirSync(outDir, { recursive: true });
    const stem = sourceStem(file);
    const target = join(outDir, `${stem}_smooth.sor`);
    try {
      writeNewFile(target, out);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось записать файл: ${e.message}` });
    }
    return sendJson(res, 200, {
      out: target,
      fromM: Number(aM.toFixed(3)),
      toM: Number(bM.toFixed(3)),
      width,
      bytes: out.length,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/event") {
    const body = await readJson(req);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: "не указан файл" });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: `файл не найден: ${file}` });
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
      return sendJson(res, 400, { error: "правка событий поддерживается только для SOR v2 (блок Map)" });
    }
    if (!evs) return sendJson(res, 400, { error: "в файле нет блока событий" });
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

    try {
      if (action === "add") {
        geometryChanged = addEvent(events, payload, { toRaw, rangeRaw, toDb1000 }).geometryChanged;
      } else if (action === "delete") {
        geometryChanged = deleteEvent(events, body.index).geometryChanged;
      } else if (action === "update") {
        geometryChanged = updateEvent(events, body.index, payload, { toRaw, rangeRaw, toDb1000 }).geometryChanged;
      } else {
        return sendJson(res, 400, { error: "неизвестное действие с событием" });
      }
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }

    sortAndNumber(events);
    if (geometryChanged) relayoutEvents(events, rangeRaw);
    const { summary, adjusted } = refreshSummary(evs.summary, events);
    const totalsPreserved = evs.summary !== null;

    let out;
    try {
      out = rewriteSor(buf, {
        events: { events, summary },
        mark: { version: VERSION, date: new Date().toISOString(), operations: "правка событий" },
      });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось пересобрать файл: ${e.message}` });
    }
    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    mkdirSync(outDir, { recursive: true });
    const stem = sourceStem(file);
    const target = join(outDir, `${stem}_events.sor`);
    try {
      writeNewFile(target, out);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось записать файл: ${e.message}` });
    }
    return sendJson(res, 200, {
      out: target,
      events: events.length,
      totalsPreserved,
      summaryAdjusted: adjusted,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/span") {
    const body = await readJson(req);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: "не выбраны файлы" });
    if (tooManyFiles(res, files)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res);
    const entries = loadEntries(files);
    const models = entries.filter((e) => e.model).map((e) => e.model);
    if (models.length === 0) return sendJson(res, 400, { error: "не удалось прочитать ни одной трассы" });
    const eventA = body.eventA ?? 1;
    const eventB = body.eventB ?? 2;
    const out = String(body.out ?? "").trim() ||
      join(resolve(files[0] ?? ".").replace(/[\\/][^\\/]+$/, ""), "span_report.xlsx");
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res);
    const abs = await writeSpanReport(out, models, { eventA, eventB });
    return sendJson(res, 200, { out: abs, traces: models.length, eventA, eventB });
  }

  if (req.method === "POST" && url.pathname === "/api/protocol") {
    const body = await readJson(req);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: "не выбраны файлы" });
    if (tooManyFiles(res, files)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res);
    const entries = loadEntries(files);
    const models = entries.filter((e) => e.model).map((e) => e.model);
    if (models.length === 0) return sendJson(res, 400, { error: "не удалось прочитать ни одной трассы" });
    const out = String(body.out ?? "").trim() ||
      join(resolve(files[0] ?? ".").replace(/[\\/][^\\/]+$/, ""), "protocol.html");
    if (!isAllowed(opts.allowed, dirname(resolve(out)))) return denyPath(res);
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
      });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось создать протокол: ${e.message}` });
    }
    return sendJson(res, 200, { out: saved, traces: models.length });
  }

  if (req.method === "POST" && url.pathname === "/api/create") {
    const body = await readJson(req);
    const outDir = String(body.outDir ?? "").trim();
    if (!outDir) return sendJson(res, 400, { error: "не указана папка результата" });
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    const rangeM = Number(body.rangeM);
    if (!isFinite(rangeM) || rangeM < 10 || rangeM > 500000) {
      return sendJson(res, 400, { error: "длина окна данных должна быть от 10 м до 500 км" });
    }
    const points = Number(body.points) || 3000;
    if (points < 250 || points > 200000) {
      return sendJson(res, 400, { error: "число точек должно быть от 250 до 200000" });
    }
    const events = Array.isArray(body.events)
      ? body.events
          .filter((e) => e && isFinite(Number(e.distanceM)))
          .map((e) => ({
            distanceM: Math.max(0, Number(e.distanceM)),
            spliceLossDb: Number(e.spliceLossDb) || 0,
            reflectionLossDb: Number(e.reflectionLossDb) || 0,
            slopeDbPerKm: Number(e.slopeDbPerKm) || 0,
            comment: String(e.comment ?? ""),
          }))
      : [];
    const bad = events.find((e) => e.distanceM > rangeM);
    if (bad) return sendJson(res, 400, { error: `событие на ${(bad.distanceM / 1000).toFixed(3)} км выходит за длину трассы` });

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
      return sendJson(res, 400, { error: `не удалось создать трассу: ${e.message}` });
    }

    try {
      mkdirSync(resolve(outDir), { recursive: true });
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось создать папку: ${e.message}` });
    }
    const rawName = String(body.name ?? "").trim() || "new_trace.sor";
    const name = sanitizeFileName(/\.sor$/i.test(rawName) ? rawName : `${rawName}.sor`);
    const target = join(resolve(outDir), name);
    try {
      writeNewFile(target, buf);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось записать файл: ${e.message}` });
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
    const body = await readJson(req);
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    if (files.length === 0) return sendJson(res, 400, { error: "не выбраны файлы" });
    if (tooManyFiles(res, files)) return;
    if (!files.every((f) => isAllowed(opts.allowed, f))) return denyPath(res);
    const outDir = String(body.outDir ?? "").trim();
    if (!outDir) return sendJson(res, 400, { error: "не указана папка результата" });
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    const ior = body.ior !== undefined && String(body.ior).trim() ? Number(String(body.ior).replace(",", ".")) : undefined;
    if (ior !== undefined && (!isFinite(ior) || ior < 1 || ior > 2)) {
      return sendJson(res, 400, { error: "показатель преломления должен быть в диапазоне 1.0…2.0" });
    }
    const pulseNs = body.pulseNs !== undefined && String(body.pulseNs).trim() ? Number(body.pulseNs) : undefined;
    const averagingTimeS = body.averagingTimeS !== undefined && String(body.averagingTimeS).trim()
      ? Number(body.averagingTimeS)
      : undefined;
    if (pulseNs === undefined && averagingTimeS === undefined && ior === undefined) {
      return sendJson(res, 400, { error: "не задан ни один параметр измерения" });
    }

    mkdirSync(resolve(outDir), { recursive: true });
    const written = [];
    const errors = [];
    for (const f of files) {
      try {
        let buf = readFileSync(f);
        if (ior !== undefined) buf = updateSor(buf, { ior });
        if (pulseNs !== undefined || averagingTimeS !== undefined) {
          buf = rewriteSor(buf, { pulseNs, averagingTimeS });
        }
        const target = join(resolve(outDir), basename(f));
        writeNewFile(target, buf);
        written.push(target);
      } catch (e) {
        errors.push({ file: f, error: e.message });
      }
    }
    return sendJson(res, 200, { written: written.length, target: resolve(outDir), errors });
  }

  if (req.method === "POST" && url.pathname === "/api/setpoint") {
    const body = await readJson(req);
    const requested = String(body.file ?? "").trim();
    if (!requested) return sendJson(res, 400, { error: "не указан файл" });
    const file = resolve(requested);
    if (!isAllowed(opts.allowed, file)) return denyPath(res);
    let buf;
    try {
      buf = readFileSync(file);
    } catch {
      return sendJson(res, 400, { error: `файл не найден: ${file}` });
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
      return sendJson(res, 400, { error: "правка графика поддерживается только для SOR v2 (блок Map)" });
    }
    if (!data) return sendJson(res, 400, { error: "в файле нет данных рефлектограммы" });
    const points = Array.isArray(body.points) ? body.points : [];
    if (!points.length) return sendJson(res, 400, { error: "нет изменённых точек" });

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
    if (!changed) return sendJson(res, 400, { error: "точки вне диапазона трассы" });

    const out = rewriteSor(buf, {
      data: { ...data, raw },
      mark: { version: VERSION, date: new Date().toISOString(), operations: "правка графика" },
    });
    const outDir = String(body.outDir ?? "").trim() ? resolve(String(body.outDir).trim()) : dirname(file);
    if (!isAllowed(opts.allowed, outDir)) return denyPath(res);
    mkdirSync(outDir, { recursive: true });
    const stem = sourceStem(file);
    const target = join(outDir, `${stem}_visual.sor`);
    try {
      writeNewFile(target, out);
    } catch (e) {
      return sendJson(res, 400, { error: `не удалось записать файл: ${e.message}` });
    }
    return sendJson(res, 200, { out: target, changed });
  }

  if (req.method === "POST" && url.pathname === "/api/browse") {
    const body = await readJson(req);
    const kind = body.kind === "save" ? "save" : body.kind === "open" ? "open" : body.kind === "files" ? "files" : "dir";
    const title = String(body.title ?? (kind === "save" ? "Куда сохранить" : kind === "files" ? "Выберите файлы трасс" : kind === "open" ? "Выберите файл" : "Выберите папку"));
    const initial = String(body.default ?? "");
    if (kind === "files") {
      const filter = "Трассы (*.sor;*.msor;*.csor;*.trc)|*.sor;*.msor;*.csor;*.trc|Все файлы (*.*)|*.*";
      const out = await pickOpenFile(opts.dialogs, title, initial, filter, true);
      const paths = out ? out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
      paths.forEach((p) => allowPath(opts.allowed, p));
      return sendJson(res, 200, { paths });
    }
    if (kind === "open") {
      const filter = "Трассы (*.sor;*.msor;*.csor;*.trc)|*.sor;*.msor;*.csor;*.trc|Все файлы (*.*)|*.*";
      const picked = await pickOpenFile(opts.dialogs, title, initial, filter);
      if (picked) allowPath(opts.allowed, picked);
      return sendJson(res, 200, { path: picked });
    }
    if (kind === "save") {
      const filter = /\.csv$/i.test(initial)
        ? "CSV (*.csv)|*.csv|Все файлы (*.*)|*.*"
        : /\.html?$/i.test(initial)
          ? "HTML-документ (*.html)|*.html|Все файлы (*.*)|*.*"
          : "Excel (*.xlsx)|*.xlsx|Все файлы (*.*)|*.*";
      const picked = await pickSaveFile(opts.dialogs, title, initial, filter);
      if (picked) {
        allowPath(opts.allowed, picked);
        allowPath(opts.allowed, dirname(picked));
      }
      return sendJson(res, 200, { path: picked });
    }
    const folder = await pickFolder(opts.dialogs, title, initial);
    if (folder) allowPath(opts.allowed, folder);
    return sendJson(res, 200, { path: folder });
  }

  return sendJson(res, 404, { error: "not found" });
}

export { openUrl as openBrowserUrl };

export function startGui({ port = 0, openBrowser = true, onQuit, token, dialogs = null } = {}) {
  const secret = token || randomBytes(16).toString("hex");
  const allowed = new Set();
  const server = createServer((req, res) => {
    handle(req, res, { onQuit, token: secret, allowed, dialogs }).catch((e) => {
      try {
        sendJson(res, 500, { error: e?.message ?? String(e) });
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
      if (openBrowser) openUrl(url);
      resolvePromise({ url, token: secret, server, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

export { VERSION as GUI_VERSION };
