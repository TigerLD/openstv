// Excel export (xlsx) for one or many OTDR traces.
import ExcelJS from "exceljs";
import { renderTracePng } from "./chartpng.mjs";
import { writeFileExclusive } from "./paths.mjs";
import { eventConditionLabel, findEventByCondition, spanLossDb } from "./span.mjs";
import { fiberEndEvent, fiberLoss } from "./fiber.mjs";
import { instrumentSummaryAbsent, noticeText, reportNotices, summaryNotRecalculated } from "./notices.mjs";
import { DASH, checksumStateText, integrityText } from "./format.mjs";
import { translator } from "./i18n.mjs";
import { decodeEventType } from "./sor.mjs";
import { eventExceedances, limitsForWavelength } from "./thresholds.mjs";
import { normalizeReportOptions, reportImage } from "./report.mjs";

// Large exports are dominated by the embedded PNG reflectograms: every chart
// is a 900x320 image kept in memory until the workbook is written. The
// interface and the CLI offer `charts: false` for such batches and show this
// threshold as a hint.
export const CHART_HINT_TRACES = 500;

const THIN = { style: "thin", color: { argb: "FF9E9E9E" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDEBF7" } };
const TITLE_FONT = { bold: true, size: 14 };
const LABEL_FONT = { bold: true };

function eventColumns(t, units) {
  return [
    { header: t("report.csv.number"), key: "number", width: 6 },
    { header: t("report.csv.type"), key: "type", width: 22 },
    { header: t(units === "m" ? "report.csv.distanceM" : "report.csv.distanceKm"), key: "distance", width: 16 },
    { header: t("report.csv.lossDb"), key: "splice", width: 14 },
    { header: t("report.csv.reflectionDb"), key: "reflection", width: 16 },
    { header: t("report.csv.slope"), key: "slope", width: 18 },
    { header: t("report.csv.comment"), key: "comment", width: 32 },
  ];
}

// The report units are a display choice only: SOR stores metres. Kilometres
// keep six decimals (millimetre precision), metres keep three.
function distNumber(m, units) {
  return units === "m" ? +Number(m).toFixed(3) : +(Number(m) / 1000).toFixed(6);
}

function fmtDate(d, local = false) {
  const p = (n) => String(n).padStart(2, "0");
  if (local) {
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function styleHeader(row) {
  row.eachCell((cell) => {
    cell.font = LABEL_FONT;
    cell.fill = HEADER_FILL;
    cell.border = BORDER;
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  row.height = 28;
}

function addInfo(ws, model, t, lang, thresholds, report) {
  const fl = fiberLoss(model);
  const units = report.units;
  const limits = report.thresholds ? limitsForWavelength(model.wavelengthNm, thresholds) : null;
  const rows = [];
  if (report.fileName) rows.push([t("report.info.file"), model.file]);
  if (report.workInfo) {
    rows.push(
      [t("report.info.dateTime"), fmtDate(model.date, report.localTime)],
      [t("report.info.wavelength"), model.wavelengthNm],
      [t(units === "m" ? "report.info.fiberLengthM" : "report.info.fiberLength"), fl.lengthM == null ? "—" : distNumber(fl.lengthM, units)],
      [t(units === "m" ? "report.info.windowM" : "report.info.window"), distNumber(model.rangeM, units)],
      [t("report.info.resolution"), +model.resolutionM.toFixed(3)],
      [t("report.info.points"), model.points],
      [t("report.info.pulse"), model.pulseNs.join(" / ")],
      [t("report.info.ior"), +model.ior.toFixed(5)],
      [t("report.info.backscatter"), +model.backscatterDb.toFixed(2)],
      [t("report.info.cable"), model.gen.cableId],
      [t("report.info.fiber"), model.gen.fiberId],
    );
  }
  if (report.startEnd) {
    rows.push(
      [t("report.info.locationA"), model.gen.locationA],
      [t("report.info.locationB"), model.gen.locationB],
    );
  }
  if (report.operator) rows.push([t("report.info.operator"), model.gen.operator]);
  if (report.comment) rows.push([t("report.info.comment"), model.gen.comment]);
  rows.push([t("report.info.notice"), noticeText(model, lang) || "—"]);
  if (report.workInfo) {
    rows.push(
      [t(fl.computedIncomplete ? "report.info.computedLossIncomplete" : "report.info.computedLoss"), fl.computedDb == null ? "-" : +fl.computedDb.toFixed(3)],
      [t("report.info.endLoss"), fl.endEventLossDb == null
        ? "—"
        : +fl.endEventLossDb.toFixed(3)],
      [t("report.info.endLossChoice"), fl.endEventLossChoice == null
        ? t("report.info.endLossNotSet")
        : fl.endEventLossChoice === "include" ? t("report.info.endLossIncluded") : t("report.info.endLossExcluded")],
      [t("report.info.instrumentLoss"), fl.instrumentDb == null ? "—" : +fl.instrumentDb.toFixed(3)],
      [t("report.info.totalLoss"), fl.mainDb == null
        ? "—"
        : `${fl.mainDb.toFixed(3)} (${fl.mainSource === "instrument" ? t("report.info.mainInstrument") : t("report.info.mainComputed")})${
            fl.endEventLossPending ? t("report.info.endLossPending") : ""
          }`],
      [t("report.info.summary"), summaryNotRecalculated(model)
        ? t("report.notice.stale")
        : instrumentSummaryAbsent(model) ? t("report.info.summaryAbsent") : t("report.info.summaryInstrument")],
      [t("report.info.otdr"), model.sup.otdr],
      [t("report.info.module"), model.sup.module],
      [t("report.info.moduleSerial"), model.sup.moduleSerial],
      [t("report.info.otdrSerial"), model.sup.otdrSerial],
      [t("report.info.software"), model.sup.software],
    );
  }
  if (limits) {
    rows.push([
      t("report.info.thresholds"),
      t("report.threshold.values", {
        splice: limits.spliceDb == null ? DASH : limits.spliceDb.toFixed(2),
        reflection: limits.reflectionDb == null ? DASH : limits.reflectionDb.toFixed(2),
      }),
    ]);
  }
  if (report.cursors) {
    rows.push(
      [t(units === "m" ? "report.info.cursorAM" : "report.info.cursorA"), 0],
      [t(units === "m" ? "report.info.cursorBM" : "report.info.cursorB"), distNumber(model.rangeM, units)],
      [t(units === "m" ? "report.info.cursorSpanM" : "report.info.cursorSpan"), distNumber(model.rangeM, units)],
      [t("report.info.cursorLoss"), fl.mainDb == null ? "—" : +fl.mainDb.toFixed(3)],
    );
  }
  for (const [label, value] of rows) {
    const r = ws.addRow([label, value]);
    r.getCell(1).font = LABEL_FONT;
    r.getCell(1).border = BORDER;
    r.getCell(2).border = BORDER;
    r.getCell(1).alignment = { wrapText: true, vertical: "top" };
    r.getCell(2).alignment = { wrapText: true, vertical: "top" };
  }
}

function addEvents(ws, model, t, lang, thresholds, report, maxRows = EXCEL_MAX_ROWS) {
  const limits = report.thresholds ? limitsForWavelength(model.wavelengthNm, thresholds) : null;
  // Header row, one row per event, two total rows and the optional legend.
  checkSheetRows(ws.rowCount + 1 + model.events.length + (model.events.length ? 3 : 0), t, maxRows);
  const header = ws.addRow(eventColumns(t, report.units).map((c) => c.header));
  styleHeader(header);
  let exceeded = 0;
  for (const e of model.events) {
    const reasons = eventExceedances(e, limits);
    const row = ws.addRow([
      e.number,
      decodeEventType(e.typeRaw, lang),
      distNumber(e.distanceM, report.units),
      e.spliceLossDb == null ? DASH : +e.spliceLossDb.toFixed(3),
      e.reflectionLossDb == null ? DASH : +e.reflectionLossDb.toFixed(3),
      e.slopeDbPerKm == null ? DASH : +e.slopeDbPerKm.toFixed(3),
      e.comment,
    ]);
    row.eachCell((cell, col) => {
      cell.border = BORDER;
      if (col === 3 || col === 4 || col === 5 || col === 6) cell.numFmt = "0.000";
      cell.alignment = { vertical: "top", wrapText: col === 7 };
      if (reasons.length) {
        cell.font = { bold: true, color: { argb: "FFB00020" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF0F0" } };
      }
    });
    if (reasons.length) exceeded++;
  }
  // Loss totals: the instrument value is shown as such and the computed value
  // (events + slope) is printed separately, never mixed with it.
  const last = model.events[model.events.length - 1];
  if (last) {
    const fl = fiberLoss(model);
    if (fl.instrumentDb != null) {
      const row = ws.addRow(["", t("report.total.instrument"), "", +fl.instrumentDb.toFixed(3)]);
      row.getCell(2).font = LABEL_FONT;
      row.getCell(4).font = LABEL_FONT;
      row.eachCell((cell) => (cell.border = BORDER));
    }
    const row = ws.addRow(["", t("report.total.computed"), "", fl.computedDb == null ? "—" : +fl.computedDb.toFixed(3)]);
    row.getCell(2).font = LABEL_FONT;
    row.getCell(4).font = LABEL_FONT;
    row.eachCell((cell) => (cell.border = BORDER));
  }
  if (limits && exceeded > 0) {
    const row = ws.addRow([t("report.threshold.legend", { n: exceeded })]);
    row.font = { italic: true, color: { argb: "FFB00020" } };
    ws.mergeCells(row.number, 1, row.number, 7);
  }
}

function addTraceSheet(wb, model, sheetName, t, lang, thresholds, report, charts = true, maxRows = EXCEL_MAX_ROWS) {
  const ws = wb.addWorksheet(sheetName ?? safeSheetName(model.file, new Set(), t));
  ws.columns = [
    { width: 32 },
    { width: 42 },
    ...eventColumns(t, report.units).slice(2).map((c) => ({ width: c.width })),
  ];
  const logo = reportImage(report.logo);
  if (logo) {
    ws.addRow([]);
    ws.getRow(1).height = 44;
    const imageId = wb.addImage({ base64: logo.base64, extension: logo.extension });
    ws.addImage(imageId, {
      tl: { col: 4.4, row: 0.1 },
      ext: { width: 150, height: 56 },
    });
  }
  if (report.headerText) {
    const head = ws.addRow([report.headerText]);
    head.font = { bold: true, size: 12 };
    head.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(head.number, 1, head.number, 7);
  }
  const title = ws.addRow([t("report.title.trace")]);
  title.font = TITLE_FONT;
  ws.mergeCells(title.number, 1, title.number, 7);
  ws.addRow([]);
  const notices = reportNotices(model, lang);
  if (notices.length) {
    const alert = ws.addRow([notices.map((n) => n.text).join(" ")]);
    alert.font = { bold: true, color: { argb: "FFB00020" } };
    ws.mergeCells(alert.number, 1, alert.number, 7);
  }
  addInfo(ws, model, t, lang, thresholds, report);
  if (report.extraInfo) {
    ws.addRow([]);
    const extra = ws.addRow([report.extraInfo]);
    extra.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(extra.number, 1, extra.number, 7);
  }
  ws.addRow([]);
  const h = ws.addRow([t("report.title.events")]);
  h.font = LABEL_FONT;
  ws.addRow([]);
  addEvents(ws, model, t, lang, thresholds, report, maxRows);

  if (charts && model.trace && model.trace.length > 1) {
    ws.addRow([]);
    const cap = ws.addRow([t(report.units === "m" ? "report.captionM" : "report.captionKm")]);
    cap.font = LABEL_FONT;
    const topRow = ws.rowCount;
    for (let i = 0; i < 17; i++) ws.addRow([]);
    const imageId = wb.addImage({
      buffer: renderTracePng(model, { width: 900, height: 320, units: report.units }),
      extension: "png",
    });
    ws.addImage(imageId, {
      tl: { col: 0.15, row: topRow + 0.3 },
      ext: { width: 820, height: 292 },
    });
  }
  if (report.footerText) {
    ws.addRow([]);
    const footer = ws.addRow([report.footerText]);
    footer.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(footer.number, 1, footer.number, 7);
  }
  return ws;
}

// One row per event across every trace: useful for sorting and filtering
// splices, connectors and reflective events on a whole cable.
function addEventSummarySheet(wb, models, t, lang, report, maxRows = EXCEL_MAX_ROWS) {
  const totalEvents = models.reduce((n, m) => n + m.events.length, 0);
  checkSheetRows(1 + totalEvents, t, maxRows);
  const ws = wb.addWorksheet(t("report.sheet.events"));
  const units = report.units;
  const showComment = report.comment !== false;
  const columns = [
    t("report.csv.file"), t("report.csv.date"), t("report.csv.cable"), t("report.csv.fiber"),
    t("report.csv.number"), t("report.csv.type"),
    t(units === "m" ? "report.csv.distanceM" : "report.csv.distanceKm"),
    t("report.csv.lossDb"), t("report.csv.reflectionDb"), t("report.csv.slope"),
  ];
  if (showComment) columns.push(t("report.csv.comment"));
  const header = ws.addRow(columns);
  styleHeader(header);
  ws.columns = [
    { width: 34 }, { width: 20 }, { width: 14 }, { width: 10 }, { width: 6 },
    { width: 22 }, { width: 16 }, { width: 14 }, { width: 16 }, { width: 18 },
    ...(showComment ? [{ width: 32 }] : []),
  ];
  for (const m of models) {
    for (const e of m.events) {
      const row = [
        m.file,
        fmtDate(m.date, report.localTime),
        m.gen.cableId,
        m.gen.fiberId,
        e.number,
        decodeEventType(e.typeRaw, lang),
        distNumber(e.distanceM, units),
        e.spliceLossDb == null ? DASH : +e.spliceLossDb.toFixed(3),
        e.reflectionLossDb == null ? DASH : +e.reflectionLossDb.toFixed(3),
        e.slopeDbPerKm == null ? DASH : +e.slopeDbPerKm.toFixed(3),
      ];
      if (showComment) row.push(e.comment);
      const added = ws.addRow(row);
      added.eachCell((cell, col) => {
        cell.border = BORDER;
        if (col >= 7 && col <= 10) cell.numFmt = "0.000";
        if (showComment && col === 11) cell.alignment = { vertical: "top", wrapText: true };
      });
    }
  }
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return ws;
}

// Excel stores at most 1,048,576 rows per sheet (header included). A batch of
// traces can exceed that, and ExcelJS would happily build a file Excel then
// refuses to open, so the workbook builder checks the projected size first.
export const EXCEL_MAX_ROWS = 1_048_576;

function checkSheetRows(rows, t, max = EXCEL_MAX_ROWS) {
  if (rows > max) throw new Error(t("report.tooManyRows", { rows, max }));
}

// Excel limits sheet names to 31 characters and measures them in UTF-16 code
// units (ExcelJS uses String.length), so the cut must be made in units, not in
// code points. A 31-unit cut may land in the middle of a surrogate pair (an
// emoji), so the high half is dropped instead of copied alone. Lone surrogates
// that came in with the file name are removed for the same reason: ExcelJS
// would truncate the name again and leave a broken character.
function stripLoneSurrogates(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i] + text[i + 1];
        i += 1;
      }
    } else if (code < 0xdc00 || code > 0xdfff) {
      out += text[i];
    }
  }
  return out;
}

function cutUnits(text, max) {
  if (text.length <= max) return text;
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

export function safeSheetName(name, used = new Set(), t = translator("ru")) {
  let base = String(name ?? "").trim();
  base = base.replace(/\.[^.]+$/, "").trim() || t("report.sheet.defaultName");
  base = base.replace(/[\\/?*[\]:]/g, "_").replace(/[\u0000-\u001f]/g, "").trim();
  base = base.replace(/^'+|'+$/g, "").trim();
  base = stripLoneSurrogates(base);
  base = cutUnits(base, 31).trim() || t("report.sheet.defaultName");
  if (/^history$/i.test(base)) base = `_${base}`;
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n++})`;
    candidate = cutUnits(base, 31 - suffix.length).trimEnd() + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function buildWorkbook(models, {
  summary = true,
  lang = "ru",
  thresholds = null,
  report = null,
  charts = true,
  maxRows = EXCEL_MAX_ROWS,
} = {}) {
  const t = translator(lang);
  const opts = normalizeReportOptions(report);
  const drawCharts = charts !== false;
  const wb = new ExcelJS.Workbook();
  wb.creator = "OpenSTV";
  wb.created = new Date();

  if (summary && models.length > 1) {
    checkSheetRows(1 + models.length, t, maxRows);
    const ws = wb.addWorksheet(t("report.sheet.summary"));
    const cols = [
      t("report.csv.file"), t("report.csv.date"), t("report.csv.wavelength"), t("report.csv.cable"),
      t("report.csv.fiber"), t(opts.units === "m" ? "report.info.fiberLengthM" : "report.info.fiberLength"),
      t(opts.units === "m" ? "report.info.windowM" : "report.info.window"), t("report.info.pulse"),
      t("report.info.events"),
    ];
    // The operator column is off by default; it appears only when the report
    // explicitly asks for it, like on the trace sheet.
    if (opts.operator) cols.push(t("report.csv.operator"));
    cols.push("S/N", "CRC", t("params.integrity"), t("report.info.notice"));
    ws.addRow(cols);
    styleHeader(ws.getRow(1));
    ws.columns = [
      { width: 34 }, { width: 20 }, { width: 16 }, { width: 14 }, { width: 10 },
      { width: 18 }, { width: 16 }, { width: 12 }, { width: 10 },
      ...(opts.operator ? [{ width: 24 }] : []),
      { width: 16 }, { width: 24 }, { width: 26 }, { width: 42 },
    ];
    for (const m of models) {
      const fl = fiberLoss(m);
      const row = [
        m.file,
        fmtDate(m.date, opts.localTime),
        m.wavelengthNm,
        m.gen.cableId,
        m.gen.fiberId,
        fl.lengthM == null ? "—" : distNumber(fl.lengthM, opts.units),
        distNumber(m.rangeM, opts.units),
        m.pulseNs.join("/"),
        m.events.length,
      ];
      if (opts.operator) row.push(m.gen.operator);
      row.push(
        m.sup.otdrSerial,
        checksumStateText(m.checksumState, t),
        integrityText(m.integrity, t),
        noticeText(m, lang) || "—",
      );
      const added = ws.addRow(row);
      added.eachCell((cell) => (cell.border = BORDER));
    }
    ws.views = [{ state: "frozen", ySplit: 1 }];
    addEventSummarySheet(wb, models, t, lang, opts, maxRows);
  }

  const usedSheets = new Set([
    t("report.sheet.summary").toLowerCase(),
    t("report.sheet.events").toLowerCase(),
  ]);
  for (const m of models) {
    addTraceSheet(wb, m, safeSheetName(m.file, usedSheets, t), t, lang, thresholds, opts, drawCharts, maxRows);
  }
  return wb;
}

export async function writeWorkbook(path, models, opts) {
  const wb = await buildWorkbook(models, opts);
  const buf = await wb.xlsx.writeBuffer();
  return writeFileExclusive(path, Buffer.from(buf));
}

// Loss between two events selected by number, type, distance or range,
// including fibre attenuation of every span in between. Mirrors the extended
// report for GPON sections. The returned `rows` is the number of traces that
// actually produced a data row; skipped traces are listed on the sheet.
export async function writeSpanReport(path, models, { eventA = 1, eventB = 2, lang = "ru", report = null, maxRows = EXCEL_MAX_ROWS } = {}) {
  const t = translator(lang);
  const opts = normalizeReportOptions(report);
  // Title, header, notes and the optional curve margin on top of one row per trace.
  checkSheetRows(12 + models.length, t, maxRows);
  const wb = new ExcelJS.Workbook();
  wb.creator = "OpenSTV";
  wb.created = new Date();
  const ws = wb.addWorksheet(t("report.sheet.span"));
  const logo = reportImage(opts.logo);
  if (logo) {
    const imageId = wb.addImage({ base64: logo.base64, extension: logo.extension });
    ws.addImage(imageId, { tl: { col: 7.4, row: 0.1 }, ext: { width: 150, height: 56 } });
  }
  if (opts.headerText) {
    const header = ws.addRow([opts.headerText]);
    header.font = { bold: true, size: 12 };
    header.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(header.number, 1, header.number, 11);
  }
  const title = ws.addRow([
    t("report.title.span", {
      a: eventConditionLabel(eventA, lang),
      b: eventConditionLabel(eventB, lang),
    }),
  ]);
  title.font = TITLE_FONT;
  ws.mergeCells(title.number, 1, title.number, 11);
  ws.addRow([]);

  const header = ws.addRow([
    t("report.span.header.file"), t("report.span.header.date"), t("report.span.header.wavelength"),
    t("report.span.header.cable"), t("report.span.header.fiber"),
    t(opts.units === "m" ? "report.span.header.aM" : "report.span.header.aKm"),
    t(opts.units === "m" ? "report.span.header.bM" : "report.span.header.bKm"),
    t(opts.units === "m" ? "report.span.header.lengthM" : "report.span.header.lengthKm"),
    t("report.span.header.lossDb"),
    t("report.span.header.slope"),
    t("report.span.header.note"),
  ]);
  styleHeader(header);
  ws.columns = [
    { width: 34 }, { width: 20 }, { width: 16 }, { width: 16 }, { width: 10 },
    { width: 12 }, { width: 12 }, { width: 18 }, { width: 20 }, { width: 18 }, { width: 42 },
  ];

  let rows = 0;
  const skipped = [];
  const incompleteText = (loss) =>
    loss.incomplete
      ? t("report.reason.incomplete", {
          parts: loss.reasons
            .map((r) =>
              r.kind === "slope"
                ? t("report.reason.incompleteSlope", { n: r.index })
                : t("report.reason.incompleteEvent", { n: r.index })
            )
            .join(", "),
        })
      : "";

  for (const m of models) {
    const a = findEventByCondition(m.events, eventA);
    const b = findEventByCondition(m.events, eventB);
    if (!a || !b) {
      skipped.push({ file: m.file, reason: t(!a ? "report.span.skip.a" : "report.span.skip.b") });
      continue;
    }
    if (b.distanceM <= a.distanceM) {
      skipped.push({ file: m.file, reason: t("report.span.skip.order") });
      continue;
    }
    const loss = spanLossDb(m, a, b);
    if (loss.db == null) {
      skipped.push({
        file: m.file,
        reason: t(fiberEndEvent(m) ? "report.span.skip.noData" : "report.span.skip.noEnd"),
      });
      continue;
    }
    const lenKm = (b.distanceM - a.distanceM) / 1000;
    const row = ws.addRow([
      m.file,
      fmtDate(m.date, opts.localTime),
      m.wavelengthNm,
      m.gen.cableId,
      m.gen.fiberId,
      distNumber(a.distanceM, opts.units),
      distNumber(b.distanceM, opts.units),
      distNumber(b.distanceM - a.distanceM, opts.units),
      +loss.db.toFixed(3),
      +(loss.db / Math.max(lenKm, 1e-9)).toFixed(3),
      incompleteText(loss),
    ]);
    row.eachCell((cell) => (cell.border = BORDER));
    rows++;
  }

  if (skipped.length) {
    ws.addRow([]);
    const head = ws.addRow([t("report.span.skipped")]);
    head.font = LABEL_FONT;
    for (const item of skipped) {
      const row = ws.addRow([item.file, item.reason]);
      row.eachCell((cell) => (cell.border = BORDER));
    }
  }
  if (opts.extraInfo) {
    ws.addRow([]);
    const extra = ws.addRow([opts.extraInfo]);
    extra.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(extra.number, 1, extra.number, 11);
  }
  if (opts.footerText) {
    ws.addRow([]);
    const footer = ws.addRow([opts.footerText]);
    footer.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(footer.number, 1, footer.number, 11);
  }
  ws.views = [{ state: "frozen", ySplit: 3 }];
  const buf = await wb.xlsx.writeBuffer();
  const out = writeFileExclusive(path, Buffer.from(buf));
  return { out, rows, skipped };
}
