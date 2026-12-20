// Regression tests for the second independent review (items U.1.7.1).
//
// Every check here failed before the corresponding fix: the fibre verdict
// ignored an incomplete sum, long traces overflowed the stack in the SVG
// builder, the checksum status was taken from the old file, edits were written
// without an operation mark, report units were hard-coded, a corrupt logo could
// throw inside the HTTP handler, and so on.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";

import { startGui } from "../exporter/src/gui.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { readBlockTable } from "../exporter/src/blocks.mjs";
import { createSor } from "../exporter/src/generator.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { collect, loadEntries, parseDateArg, transformFiles } from "../exporter/src/core.mjs";
import { readMetadata, readTraceEvents, rewriteSor, updateSor } from "../exporter/src/writer.mjs";
import { parseArgs, VALUE_FLAGS } from "../exporter/src/args.mjs";
import { allowPath, diskRoot, isDiskRoot } from "../exporter/src/paths.mjs";
import { fiberLoss, fiberVerdict, instrumentLossDb } from "../exporter/src/fiber.mjs";
import { spanLossDb } from "../exporter/src/span.mjs";
import { relayoutEvents } from "../exporter/src/events.mjs";
import { safeSheetName, buildWorkbook, writeSpanReport } from "../exporter/src/excel.mjs";
import { eventsCsv } from "../exporter/src/csv.mjs";
import {
  modificationCodes,
  noticeText,
  reportNotices,
  summaryNotRecalculated,
  SUMMARY_STALE_TEXT,
} from "../exporter/src/notices.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";
import { translator } from "../exporter/src/i18n.mjs";
import { VERSION } from "../exporter/src/version.mjs";
import { anonymise } from "./anonymize.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const smallFixture = join(here, "fixtures", "small.sor");
const publicDir = join(here, "fixtures-public");
const C_KM_PER_US = 0.299792458;
const t = translator("ru");

// A report-shaped model. Tests only set the fields the code under test reads.
function fixtureModel(extra = {}) {
  return {
    file: "trace.sor",
    date: new Date(Date.UTC(2020, 0, 1)),
    wavelengthNm: 1310,
    pulseNs: [10],
    ior: 1.468,
    rangeM: 1000,
    points: 1000,
    resolutionM: 1,
    gen: {
      language: "ru",
      cableId: "CABLE",
      fiberId: "1",
      locationA: "A",
      locationB: "B",
      operator: "Test",
      comment: "",
      fiberTypeRaw: 0,
      buildCondition: "  ",
      cableCodeFiberType: "",
    },
    sup: {
      supplier: "Vendor",
      otdr: "OTDR",
      otdrSerial: "0001",
      module: "",
      moduleSerial: "",
      software: "1.0",
      other: "",
    },
    events: [],
    summary: {},
    trace: new Float64Array(0),
    ...extra,
  };
}

// Fibre from 0 to 1000 m with one splice at 500 m. Options break one value or
// make the far-end event a reflection gain.
function fiberModel({ instrument = null, brokenEvent = false, brokenSlope = false, endGain = 0 } = {}) {
  return fixtureModel({
    events: [
      {
        number: 1, distanceM: 0, type: "reflection", typeRaw: "1FFFFFLS",
        spliceLossDb: 0, reflectionLossDb: -55,
        slopeDbPerKm: brokenSlope ? null : 0.35, comment: "",
      },
      {
        number: 2, distanceM: 500, type: "loss", typeRaw: "0FFFFFLS",
        spliceLossDb: brokenEvent ? null : 0.2, reflectionLossDb: null,
        slopeDbPerKm: 0.35, comment: "",
      },
      {
        number: 3, distanceM: 1000, type: "reflection", typeRaw: "1FFFFFLS",
        spliceLossDb: endGain, reflectionLossDb: -45,
        slopeDbPerKm: 0, comment: "",
      },
    ],
    summary: { instrumentTotalLossDb: instrument },
  });
}

function spanModel() {
  const model = fiberModel();
  model.file = "span.sor";
  return model;
}

async function setupApi(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review2-"));
  const started = await startGui({
    port: 0,
    openBrowser: false,
    token: "review2-token",
    lang: "ru",
    langFile: "",
    profileDir: dir,
    ...options,
  });
  t.after(() => {
    try {
      started.close();
    } catch {
      // already closed by a quit test
    }
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = new URL(started.url).origin;
  const source = join(dir, "trace.sor");
  copyFileSync(smallFixture, source);
  const post = (path, body, token = started.token) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });
  const scan = await post("/api/scan", { dir });
  assert.equal(scan.status, 200);
  return { dir, source, post, base, started };
}

// ---- P0.1: fibre verdict and incomplete sums -------------------------------

test("P0.1: an incomplete sum asks for a check and names the missing item", () => {
  const event = fiberVerdict(fiberModel({ brokenEvent: true }), 0.5);
  assert.equal(event.computedIncomplete, true);
  assert.equal(event.verdict, t("report.verdict.check"));
  assert.match(event.reason, /сумма неполная/);
  assert.match(event.reason, /событие 2/);

  const slope = fiberVerdict(fiberModel({ brokenSlope: true }), 0.5);
  assert.equal(slope.computedIncomplete, true);
  assert.equal(slope.verdict, t("report.verdict.check"));
  assert.match(slope.reason, /наклон участка 1/);
});

test("P0.1: an instrument total far from the computed one asks for a check", () => {
  const result = fiberVerdict(fiberModel({ instrument: 5 }), 0.5);
  assert.equal(result.verdict, t("report.verdict.check"));
  assert.match(result.reason, /расходятся/);
});

test("P0.1: the two bounds are normalised even for a negative far-end loss", () => {
  const loss = fiberLoss(fiberModel({ endGain: -0.3 }));
  assert.ok(loss.lowerDb <= loss.upperDb, `lower ${loss.lowerDb} > upper ${loss.upperDb}`);
  assert.ok(Math.abs(loss.upperDb - loss.lowerDb - 0.3) < 1e-6, "the gain widens the interval by 0.3 dB");
});

// ---- P0.2: SVG bounds for very long traces ---------------------------------

test("P0.2: traceSvg handles 200 000 and 2 000 000 points without a stack overflow", () => {
  for (const n of [200_000, 2_000_000]) {
    const trace = new Float64Array(n).map((_, i) => Math.sin(i / 1000) - 40);
    const html = buildProtocol([fixtureModel({ trace })], { kind: "rd-6", lang: "ru" });
    assert.match(html, /<polyline points="/, `${n} points produced no polyline`);
  }
});

// ---- P0.3: checksum status comes from the rebuilt file ---------------------

test("P0.3: crcRecalculated follows the bytes actually written", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing; run node tests/make-fixtures.mjs");
    return;
  }
  const buf = readFileSync(smallFixture);
  const comment = readMetadata(buf).comment;
  const longer = comment + "x".repeat(200);

  const grown = updateSor(buf, { comment: longer });
  assert.ok(grown.length > buf.length, "the file grew");
  assert.equal(grown.crcRecalculated, true);
  assert.equal(grown.crcSource, "standard");

  let previous = grown;
  let currentComment = longer;
  for (const n of [1, 10, 100]) {
    currentComment = currentComment.slice(0, currentComment.length - n);
    const next = updateSor(previous, { comment: currentComment });
    assert.equal(previous.length - next.length, n, `the file shrank by ${n} bytes`);
    assert.equal(next.crcRecalculated, true, `a ${n}-byte change recalculates the CRC`);
    previous = next;
  }

  const first = comment[0] ?? "A";
  const other = first === "X" ? "Y" : "X";
  const sameLength = updateSor(buf, { comment: other + comment.slice(1) });
  assert.equal(sameLength.length, buf.length, "same file size");
  assert.equal(sameLength.crcRecalculated, true, "different bytes still recalculate the CRC");

  const unchanged = updateSor(buf, { comment });
  assert.equal(unchanged.crcRecalculated, false, "an untouched file keeps the stored CRC");
});

test("P0.3: vendor, EXFO and not-written sources are reported", (t) => {
  const cases = [
    ["Dem013je.sor", "vendor", true],
    ["example2-exfo-maxtester730c.sor", "exfo", true],
    ["otdr1.sor", "not-written", false],
  ];
  const present = cases.filter(([file]) => existsSync(join(publicDir, file)));
  if (present.length === 0) {
    t.skip("public SOR samples are not downloaded");
    return;
  }
  for (const [file, source, recalculated] of present) {
    const out = updateSor(readFileSync(join(publicDir, file)), { comment: "review2" });
    assert.equal(out.crcSource, source, file);
    assert.equal(out.crcRecalculated, recalculated, file);
  }
});

// ---- P0.4: every write path records the operation --------------------------

function operationOf(file) {
  return parseSor(readFileSync(file)).sup.other;
}

test("P0.4: updateSor and rewriteSor carry the operation mark", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const buf = readFileSync(smallFixture);
  const mark = { version: VERSION, date: "2026-01-01T00:00:00.000Z", operations: "metadata" };
  const edited = updateSor(buf, { comment: "marked", mark });
  assert.match(parseSor(edited).sup.other, /op=metadata/);

  const events = readTraceEvents(buf);
  const rewritten = rewriteSor(buf, { events, mark: { ...mark, operations: "event-edit" } });
  assert.match(parseSor(rewritten).sup.other, /op=event-edit/);
});

test("P0.4: edit, transform and measure append an operation mark", async (t) => {
  const { dir, source, post } = await setupApi(t);

  const edited = await post("/api/edit", { file: source, fields: { comment: "edited" } });
  assert.equal(edited.status, 200);
  const editedOut = (await edited.json()).out;
  const editMark = operationOf(editedOut);
  assert.match(editMark, /изменено OpenSTV/);
  assert.match(editMark, /op=metadata/);

  const editedAgain = await post("/api/edit", { file: editedOut, fields: { comment: "edited twice" } });
  assert.equal(editedAgain.status, 200);
  const twiceOut = (await editedAgain.json()).out;
  const twiceMark = operationOf(twiceOut);
  assert.equal((twiceMark.match(/op=metadata/g) ?? []).length, 1, "one record per operation");

  const transformDir = join(dir, "transform");
  const transformed = await post("/api/transform", { files: [source], outDir: transformDir, comment: "batch" });
  assert.equal(transformed.status, 200);
  assert.equal((await transformed.json()).written, 1);
  assert.match(operationOf(join(transformDir, basename(source))), /op=transform/);

  const measureDir = join(dir, "measure");
  const measured = await post("/api/measure", { files: [source], outDir: measureDir, ior: 1.47 });
  assert.equal(measured.status, 200);
  assert.equal((await measured.json()).written, 1);
  assert.match(operationOf(join(measureDir, basename(source))), /op=measure/);
});

// ---- P0.5: summary sheet units come from the report options ----------------

test("P0.5: summary headers use the requested units", async () => {
  const mk = (name) =>
    toModel(
      parseSor(createSor({ rangeM: 1000, points: 400, events: [{ distanceM: 500, spliceLossDb: 0.1 }], date: new Date(Date.UTC(2020, 0, 1)) })),
      name
    );
  const models = [mk("a.sor"), mk("b.sor")];
  const wb = await buildWorkbook(models, { report: { units: "m" } });
  const ws = wb.getWorksheet(t("report.sheet.summary"));
  assert.ok(ws, "the summary sheet exists");
  const header = ws.getRow(1).values.slice(1);
  assert.ok(header.includes(t("report.info.fiberLengthM")), `no metre length header: ${header.join(" | ")}`);
  assert.ok(header.includes(t("report.info.windowM")), "no metre window header");
  assert.ok(!header.includes(t("report.csv.operator")), "the operator column is off by default");

  const withOperator = await buildWorkbook(models, { report: { units: "km", operator: true } });
  const operatorHeader = withOperator.getWorksheet(t("report.sheet.summary")).getRow(1).values;
  assert.ok(operatorHeader.includes(t("report.csv.operator")), "the operator column appears on request");
});

// ---- P0.6: a corrupt logo is a 400 and the server survives -----------------

test("P0.6: a truncated logo is rejected without killing the server", async (t) => {
  const { dir, source, post } = await setupApi(t);
  const res = await post("/api/export", {
    files: [source],
    out: join(dir, "report.xlsx"),
    report: { logo: "data:image/png;base64,AAAAA" },
  });
  assert.equal(res.status, 400);
  const again = await post("/api/scan", { dir });
  assert.equal(again.status, 200, "the server still answers after the rejected logo");

  const badLogoFile = join(dir, "bad.png");
  writeFileSync(badLogoFile, "not a png");
  const logo = await post("/api/logo", { file: badLogoFile });
  assert.equal(logo.status, 400, "a wrong signature is refused");
  assert.equal((await post("/api/scan", { dir })).status, 200);
});

// ---- P1.7: span loss reasons and the real row count ------------------------

test("P1.7: spanLossDb reports an incomplete sum with reasons", () => {
  const model = spanModel();
  model.events[0].slopeDbPerKm = null;
  const loss = spanLossDb(model, model.events[0], model.events[1]);
  assert.equal(loss.incomplete, true);
  assert.ok(loss.reasons.some((r) => r.kind === "slope" && r.index === 1));
  assert.ok(Number.isFinite(loss.db));
});

test("P1.7: writeSpanReport returns the rows it wrote and lists skipped traces", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review2-span-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const model = spanModel();

  const saved = await writeSpanReport(join(dir, "span.xlsx"), [model], { eventA: 1, eventB: 2, lang: "ru" });
  assert.equal(saved.rows, 1);
  assert.equal(saved.skipped.length, 0);
  assert.ok(existsSync(saved.out));

  const skipped = await writeSpanReport(join(dir, "span-missing.xlsx"), [model], { eventA: 1, eventB: 99, lang: "ru" });
  assert.equal(skipped.rows, 0);
  assert.equal(skipped.skipped.length, 1);
  assert.match(skipped.skipped[0].reason, /событие B/);
});

test("N-8: the span sheet header says loss per km, not attenuation", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review2-span-head-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ExcelJS = createRequire(join(here, "..", "exporter", "package.json"))("exceljs");
  const model = spanModel();
  const cases = [
    ["ru", "Потери участка на км, дБ/км", "Затухание, дБ/км", "Примечание"],
    ["en", "Span loss per km, dB/km", "Attenuation", "Note"],
  ];
  for (const [lang, expected, forbidden, note] of cases) {
    const saved = await writeSpanReport(join(dir, `span-${lang}.xlsx`), [model], { eventA: 1, eventB: 2, lang });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(saved.out));
    const rows = [];
    wb.worksheets[0].eachRow((row) => {
      const cells = [];
      row.eachCell((cell) => cells.push(String(cell.value ?? "")));
      rows.push(cells);
    });
    const header = rows.find((r) => r.includes(lang === "ru" ? "Файл" : "File"));
    assert.ok(header, `${lang}: header row found`);
    assert.ok(header.includes(expected), `${lang}: ${header.join(" | ")}`);
    assert.ok(header.includes(note));
    assert.ok(!header.some((h) => h.includes(forbidden)));
    if (lang === "en") assert.doesNotMatch(header.join(" "), /[\u0400-\u04FF]/);
  }
});

test("P1.7: /api/span returns a row count, not the number of files", async (t) => {
  const { dir, source, post } = await setupApi(t);
  const res = await post("/api/span", {
    files: [source],
    out: join(dir, "span.xlsx"),
    eventA: 1,
    eventB: 2,
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.rows, 1);
  assert.equal(payload.traces, 1);
});

// ---- P1.8: CSV notices and an explicit UTC label ---------------------------

test("P1.8: CSV rows carry the simulated/changed notice and a UTC heading", () => {
  const simulated = fixtureModel();
  simulated.sup.supplier = "OpenSTV";
  simulated.sup.otdr = "Virtual OTDR";
  simulated.events = [{
    number: 1, distanceM: 0, typeRaw: "1FFFFFLS", spliceLossDb: 0,
    reflectionLossDb: -55, slopeDbPerKm: 0.35, comment: "",
  }];
  const simulatedCsv = eventsCsv([simulated], "ru", { localTime: false });
  assert.match(simulatedCsv, /СМОДЕЛИРОВАННАЯ ТРАССА/);
  assert.match(simulatedCsv.split("\r\n")[0], /UTC/);

  const modified = fixtureModel();
  modified.sup.other = "изменено OpenSTV 1.7.1, 2026-01-01T00:00:00.000Z, op=event-edit";
  modified.events = [{
    number: 1, distanceM: 0, typeRaw: "1FFFFFLS", spliceLossDb: 0,
    reflectionLossDb: -55, slopeDbPerKm: 0.35, comment: "",
  }];
  const modifiedCsv = eventsCsv([modified], "ru");
  assert.match(modifiedCsv, /Сводка прибора не пересчитана/);
});

// ---- P1.9: the interface total is the fibre loss, not the splice sum -------

test("P1.9: eventSpliceSumDb is separate from the fibre loss", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const model = toModel(parseSor(readFileSync(smallFixture)), "small.sor");
  const fl = fiberLoss(model);
  assert.equal(model.summary.eventSpliceSumDb, 0.2, "the splice sum counts only the splice losses after the origin");
  assert.equal(fl.mainSource, "computed");
  assert.notEqual(fl.mainDb, model.summary.eventSpliceSumDb, "the total includes the fibre attenuation");
});

test("P1.9: a stale instrument summary is not used after an event edit", () => {
  const model = fiberModel({ instrument: 9.9 });
  model.sup.other = "изменено OpenSTV 1.7.1, 2026-01-01T00:00:00.000Z, op=event-edit";
  assert.equal(summaryNotRecalculated(model), true);
  assert.equal(instrumentLossDb(model), null, "the stored total is ignored");
  assert.equal(fiberLoss(model).mainSource, "computed");
});

test("P1.9: a trace without an instrument summary says so", async () => {
  const model = { ...fiberModel(), backscatterDb: -81 };
  model.summary = {};
  assert.equal(instrumentLossDb(model), null);

  const flatten = (wb) => {
    const values = [];
    wb.worksheets[0].eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
    return values;
  };
  const ru = flatten(await buildWorkbook([model], { summary: false, charts: false }));
  assert.ok(ru.includes("сводка прибором не записана"));
  const en = flatten(await buildWorkbook([model], { summary: false, charts: false, lang: "en" }));
  assert.ok(en.includes("instrument summary not written"));
  assert.doesNotMatch(en.join(" "), /[\u0400-\u04FF]/);
});

// ---- P1.10: generated range fields agree with the trace ----------------

test("P1.10: rangeRaw reproduces the declared range and acquisition range is in 100 m units", () => {
  const rangeM = 5000;
  const ior = 1.468;
  const buf = createSor({ rangeM, points: 5000, ior, wavelengthNm: 1310, pulseNs: 10, events: [], date: new Date(Date.UTC(2020, 0, 1)) });
  const fxd = parseSor(buf).fxd;
  const km = (fxd.rangeRaw * 1e-4 * C_KM_PER_US) / fxd.indexOfRefraction;
  assert.ok(
    Math.abs(km - rangeM / 1000) <= (rangeM / 1000) * 0.001,
    `rangeRaw gives ${km.toFixed(6)} km, expected ${(rangeM / 1000).toFixed(6)}`
  );
  assert.equal(fxd.acquisitionRangeDistance, Math.round(rangeM / 100), "50 units of 100 m");
  assert.ok(Math.abs(fxd.rangeM - rangeM) <= 1, "the data window matches the request");
});

// ---- P1.11: neighbour links in the event table ----------------------------

test("P1.11: relayoutEvents links every event to its neighbours", () => {
  const events = relayoutEvents(
    [{ distanceRaw: 100 }, { distanceRaw: 400 }, { distanceRaw: 900 }],
    1000
  );
  assert.deepEqual(
    events.map((e) => [e.startOfCurrentRaw, e.endOfCurrentRaw, e.peakRaw, e.endOfPreviousRaw, e.startOfNextRaw]),
    [
      [0, 250, 100, 0, 250],
      [250, 650, 400, 250, 650],
      [650, 1000, 900, 650, 1000],
    ]
  );
});

// ---- V.1: sheet names fit Excel's UTF-16 limit ----------------------------

test("V.1: sheet names fit 31 UTF-16 units without lone surrogates", async () => {
  const used = new Set();

  const emoji = safeSheetName("😀".repeat(20) + ".sor", used);
  assert.ok(emoji.length <= 31, `emoji name is ${emoji.length} UTF-16 units`);
  assert.equal(emoji.length, 30, "15 whole pairs fit into 31 units");
  assert.equal(emoji, emoji.toWellFormed(), "no lone surrogate");

  const emoji2 = safeSheetName("😀".repeat(20) + ".sor", used);
  assert.notEqual(emoji2, emoji, "duplicates still get a suffix");
  assert.ok(emoji2.length <= 31);
  assert.equal(emoji2, emoji2.toWellFormed());

  const cjk = safeSheetName("光".repeat(40), used);
  assert.equal(cjk.length, 31, "BMP characters are one unit each");
  const cjk2 = safeSheetName("光".repeat(40), used);
  assert.match(cjk2, / \(2\)$/);
  assert.ok(cjk2.length <= 31);

  const mixed = safeSheetName("a😀b光".repeat(10), used);
  assert.ok(mixed.length <= 31);
  assert.equal(mixed, mixed.toWellFormed(), "a mixed name is cut on a boundary");

  // ExcelJS warns and re-cuts any name longer than 31 units. The workbook must
  // be built without that warning, otherwise Excel really truncates the name.
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await buildWorkbook([fixtureModel({ file: "😀".repeat(20) + ".sor", backscatterDb: -81 })], {
      summary: false,
      charts: false,
    });
  } finally {
    console.warn = original;
  }
  assert.deepEqual(warnings, [], "ExcelJS does not have to truncate the name");
});

// ---- P1.13: unreadable folders and huge listings -------------------------

test("P1.13: an unreadable folder becomes a warning instead of an exception", () => {
  const warnings = [];
  const stat = () => ({ isDirectory: () => true });
  const readdir = () => {
    const error = new Error("access denied");
    error.code = "EACCES";
    throw error;
  };
  const files = collect(["C:\\denied"], { stat, readdir, warnings });
  assert.deepEqual(files, []);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].error, "EACCES");
});

test("P1.13: 200 000 files are collected without a spread overflow", () => {
  const count = 200_000;
  const entries = Array.from({ length: count }, (_, i) => ({
    name: `trace-${i}.sor`,
    isDirectory: () => false,
  }));
  const stat = () => ({ isDirectory: () => true });
  const readdir = () => entries;
  const joinPath = (dir, name) => `${dir}/${name}`;
  const files = collect(["C:\\traces"], { stat, readdir, joinPath });
  assert.equal(files.length, count);
  // collect resolves the starting directory in a platform-specific way, so the
  // test checks the file names rather than a Windows-only prefix.
  assert.ok(files.some((f) => f.endsWith("trace-199999.sor")));
  assert.ok(files.some((f) => f.endsWith("trace-0.sor")));
  assert.equal(new Set(files).size, count);
});

// ---- P1.14: a disk root needs an explicit confirmation --------------------

test("P1.14: a disk root is not added to the allowlist automatically", async (t) => {
  const root = parse(process.cwd()).root;
  assert.equal(diskRoot(root), root);
  assert.equal(isDiskRoot(root), true);
  assert.equal(isDiskRoot(join(root, "users")), false);

  const allowed = new Set();
  assert.equal(allowPath(allowed, root), false, "the root is refused without confirmation");
  assert.equal(allowed.size, 0);
  assert.equal(allowPath(allowed, root, { confirmRoot: true }), true);

  const { post } = await setupApi(t);
  const refused = await post("/api/scan", { dir: root });
  assert.equal(refused.status, 400, "the API asks for confirmation");
  assert.match((await refused.json()).error, /подтверж/i);
});

// ---- P1.15: impossible dates and timestamps ------------------------------

test("P1.15: impossible dates are rejected, a leap day is accepted", () => {
  for (const value of ["2025-02-31", "2025-13-01", "2200-01-01", "1970-01-01T25:00"]) {
    assert.throws(() => parseDateArg(value), /дат/i, value);
  }
  assert.ok(Number.isInteger(parseDateArg("2024-02-29")));
  assert.ok(Number.isInteger(parseDateArg("29.02.2024")));
});

test("P1.15: an out-of-range timestamp is an error, not a wrapped number", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const buf = readFileSync(smallFixture);
  assert.throws(() => updateSor(buf, { timestamp: -1 }), /timestamp|пересобрать/);
  assert.throws(() => updateSor(buf, { timestamp: 0x1_0000_0000 }), /timestamp|пересобрать/);
});

// ---- P1.16: value flags without a value ----------------------------------

test("P1.16: every value flag refuses to become a boolean", () => {
  for (const flag of VALUE_FLAGS) {
    assert.throws(() => parseArgs([`--${flag}`]), new RegExp(`--${flag}`), flag);
  }
  assert.equal(parseArgs(["--out=report.xlsx"]).flags.out, "report.xlsx");
  assert.equal(parseArgs(["--help"]).flags.help, true);
});

// ---- P1.17: the launcher never goes through cmd.exe ----------------------
//
// Exercised on the real NSIS launcher in tests/launcher.test.mjs (a stand-in
// OpenSTV.exe prints the exact argv for metacharacters and spaces).

// ---- P2.19: operation codes and the stale-summary notice -----------------

test("P2.19: operation codes are stored and translated; only loss edits go stale", () => {
  const edited = fixtureModel();
  edited.sup.other = "изменено OpenSTV 1.7.1, 2026-01-01T00:00:00.000Z, op=event-edit";
  assert.deepEqual(modificationCodes(edited), ["event-edit"]);
  assert.equal(summaryNotRecalculated(edited), true);
  assert.ok(reportNotices(edited, "ru").some((n) => n.kind === "summary"));
  assert.match(noticeText(edited, "ru"), /правка событий/);

  const metadata = fixtureModel();
  metadata.sup.other = "изменено OpenSTV 1.7.1, 2026-01-01T00:00:00.000Z, op=metadata";
  assert.deepEqual(modificationCodes(metadata), ["metadata"]);
  assert.equal(summaryNotRecalculated(metadata), false, "a comment edit does not change losses");
  assert.ok(!reportNotices(metadata, "ru").some((n) => n.kind === "summary"));
  assert.ok(reportNotices(metadata, "ru").some((n) => n.kind === "modified"));

  const legacy = fixtureModel();
  legacy.sup.other = "изменено OpenSTV 1.6.0, 2020-01-01T00:00:00.000Z, правка событий";
  assert.deepEqual(modificationCodes(legacy), ["event-edit"], "old Russian text is recognised");
  assert.equal(SUMMARY_STALE_TEXT, t("report.notice.stale"));
});

// ---- P2.20: trace storage and the light scan model -----------------------

test("P2.20: the trace is a Float64Array and a scan model can omit it", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const sor = parseSor(readFileSync(smallFixture));
  const full = toModel(sor, "small.sor");
  assert.ok(full.trace instanceof Float64Array);
  assert.ok(full.trace.length > 1);

  const light = toModel(sor, "small.sor", { trace: false });
  assert.ok(light.trace instanceof Float64Array);
  assert.equal(light.trace.length, 0);
  assert.ok(Number.isFinite(light.fiberComputedLossDb), "the light model still computes the loss");

  const entries = loadEntries([smallFixture], { trace: false });
  assert.equal(entries[0].model.trace.length, 0);
});

// ---- P2.21: the API routes that the review asked to cover ----------------

test("P2.21: /api/edit, /api/reveal, /api/logo and /api/quit respond", async (t) => {
  let quitCalled = false;
  const { dir, source, post, base, started } = await setupApi(t, {
    onQuit: () => {
      quitCalled = true;
    },
  });

  const wrong = await fetch(`${base}/api/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": "wrong" },
    body: JSON.stringify({ dir }),
  });
  assert.equal(wrong.status, 401, "a wrong token is refused");

  const edited = await post("/api/edit", { file: source, fields: { operator: "Reviewer" } });
  assert.equal(edited.status, 200);
  assert.equal(parseSor(readFileSync((await edited.json()).out)).gen.operator, "Reviewer");

  const reveal = await post("/api/reveal", { file: join(tmpdir(), "openstv-not-allowed.sor") });
  assert.equal(reveal.status, 403, "a path outside the allowlist is refused");

  const logo = await post("/api/logo", { file: join(dir, "trace.sor") });
  assert.equal(logo.status, 400, "a .sor is not an image");

  const quit = await post("/api/quit", {});
  assert.equal(quit.status, 200);
  const deadline = Date.now() + 3000;
  while (!quitCalled && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(quitCalled, true, "the quit hook is called");
  assert.ok(started.token);
});

// The CI workflow wiring and the launcher build step have their own tests in
// tests/workflow.test.mjs and tests/launcher-build.test.mjs.

// ---- P2.22: version, licence, anonymiser and reproducible fixtures --------

test("P2.22: the version has one source and the licence ships with the app", () => {
  const exporterPkg = JSON.parse(readFileSync(join(repo, "exporter", "package.json"), "utf8"));
  const desktopPkg = JSON.parse(readFileSync(join(repo, "desktop", "package.json"), "utf8"));
  assert.equal(VERSION, exporterPkg.version);
  assert.equal(VERSION, desktopPkg.version);
  const resources = (desktopPkg.build.extraResources ?? []).map((r) => r.from);
  assert.ok(resources.some((p) => /LICENSE$/.test(p)), "LICENSE is packaged");
  assert.ok(resources.some((p) => /THIRD-PARTY-NOTICES\.md$/.test(p)), "third-party notices are packaged");
});

test("P2.22: the anonymiser clears identifying free-form fields", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const seeded = updateSor(readFileSync(smallFixture), {
    fiberId: "42",
    cableCodeFiberType: "REAL-CABLE",
    sup: { other: "private note" },
  });
  const sor = parseSor(anonymise(seeded));
  assert.equal(sor.gen.fiberId, "1");
  assert.equal(sor.gen.cableCodeFiberType, "");
  assert.equal(sor.sup.other, "");
});

test("P2.22: generated traces are byte-for-byte reproducible", () => {
  const opts = {
    rangeM: 2000,
    points: 500,
    ior: 1.468,
    events: [{ distanceM: 700, spliceLossDb: 0.15 }],
    date: new Date(Date.UTC(2020, 0, 1)),
  };
  const first = createSor(opts);
  const second = createSor(opts);
  assert.ok(first.equals(second), "two runs produce identical bytes");
  assert.equal(
    createHash("sha256").update(first).digest("hex"),
    createHash("sha256").update(second).digest("hex")
  );
});

// Desktop shell failures and argument handling are exercised with fake window
// objects in tests/lifecycle.test.mjs and tests/build-mode.test.mjs.

test("P2.22: an empty Cksum has a clear message", () => {
  const full = Buffer.from(
    createSor({ rangeM: 2000, points: 500, events: [{ distanceM: 700, spliceLossDb: 0.2 }] })
  );
  const table = readBlockTable(full);
  const cksum = table.blocks.find((b) => b.name === "Cksum");
  const nameAt = full.indexOf(Buffer.from("Cksum\0", "latin1"));
  full.writeUInt32LE(6, nameAt + "Cksum\0".length + 2);
  const empty = full.subarray(0, cksum.start + "Cksum\0".length);

  const parsed = parseSor(empty);
  assert.ok(parsed.integrityIssues.some((i) => i.code === "cksum-empty"), "parse warns about the missing CRC");
  assert.ok(parsed.integrityIssues.some((i) => i.code === "cksum-truncated"));

  const rebuilt = updateSor(empty, { comment: "edited" });
  const again = parseSor(rebuilt);
  assert.equal(again.checksumState, "ok-ccitt-false");
  assert.deepEqual(again.integrityIssues, []);
});

// The constant-time token check is a real function tested in tests/auth.test.mjs.

test("P2.22: downloaded public fixtures match their SHA-256", (t) => {
  const listPath = join(here, "fixtures-public.sha256");
  if (!existsSync(listPath)) {
    t.skip("the public fixture checksum list is missing");
    return;
  }
  const lines = readFileSync(listPath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  const checked = [];
  for (const line of lines) {
    const [hash, name] = line.split(/\s+/);
    const file = join(publicDir, name);
    if (!existsSync(file)) continue;
    const actual = createHash("sha256").update(readFileSync(file)).digest("hex");
    assert.equal(actual, hash, `${name} differs from fixtures-public.sha256`);
    checked.push(name);
  }
  if (checked.length === 0) t.skip("public SOR samples are not downloaded");
});

// ---- V.2: numeric transform options are type-checked -----------------------

test("V.2: transformFiles rejects boolean and NaN numeric options", (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "openstv-transform-types-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const cases = [
    ["shiftDays", "--shift-days", true],
    ["shiftDays", "--shift-days", Number.NaN],
    ["pulseNs", "--pulse", true],
    ["averagingTimeS", "--averaging", true],
    ["fiberStart", "--fiber-start", true],
    ["ior", "--ior", true],
    ["dateTs", "--date", true],
    ["dateTs", "--date", Number.NaN],
  ];
  for (const [key, flag, value] of cases) {
    assert.throws(
      () => transformFiles([smallFixture], { outDir: dir, dryRun: true, [key]: value }),
      new RegExp(`нужно значение для ${flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      `${key}=${String(value)}`
    );
  }

  // Real values still work: nothing is silently converted to 1, but "0" and
  // "1.468" keep their meaning.
  const ok = transformFiles([smallFixture], {
    outDir: dir,
    dryRun: true,
    shiftDays: "0",
    fiberStart: "3",
    ior: "1.468",
    pulseNs: "10",
    averagingTimeS: "1",
  });
  assert.equal(ok.errors.length, 0);
});

test("V.2: POST /api/transform rejects a bare numeric flag with 400", async (t) => {
  if (!existsSync(smallFixture)) {
    t.skip("tests/fixtures/small.sor is missing");
    return;
  }
  const { dir, source, post } = await setupApi(t);
  const outDir = join(dir, "typed");

  const shift = await post("/api/transform", { files: [source], outDir, shiftDays: true });
  assert.equal(shift.status, 400);
  assert.match((await shift.json()).error, /нужно значение для --shift-days/);

  const date = await post("/api/transform", { files: [source], outDir, date: true });
  assert.equal(date.status, 400);
  assert.match((await date.json()).error, /нужно значение для --date/);

  const nan = await post("/api/transform", { files: [source], outDir, shiftDays: "abc" });
  assert.equal(nan.status, 400);
  assert.match((await nan.json()).error, /нужно значение для --shift-days/);

  const good = await post("/api/transform", { files: [source], outDir, shiftDays: 0, ior: 1.468 });
  assert.equal(good.status, 200);
  assert.equal((await good.json()).errors.length, 0);
});

// V.3 (metacharacters through the launcher) is checked structurally in
// tests/workflow.test.mjs and exercised on Windows by tests/launcher.test.mjs.
