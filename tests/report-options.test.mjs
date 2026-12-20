import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REPORT_OPTIONS,
  normalizeReportOptions,
  reportImage,
} from "../exporter/src/report.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "small.sor");
const PNG_1X1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function model() {
  return toModel(parseSor(readFileSync(fixture)), "small.sor");
}

function cellTexts(ws) {
  const out = [];
  ws.eachRow((row) => row.eachCell((cell) => out.push(String(cell.value ?? ""))));
  return out;
}

test("report options have defaults, accept overrides and trim free text", () => {
  const defaults = normalizeReportOptions(null);
  assert.deepEqual(defaults, { ...DEFAULT_REPORT_OPTIONS });
  const custom = normalizeReportOptions({
    fileName: false,
    operator: true,
    cursors: true,
    localTime: false,
    headerText: "  ООО Связь  ",
    extraInfo: "  extra ",
    footerText: " signature ",
  });
  assert.equal(custom.fileName, false);
  assert.equal(custom.operator, true);
  assert.equal(custom.cursors, true);
  assert.equal(custom.localTime, false);
  assert.equal(custom.headerText, "ООО Связь");
  assert.equal(custom.extraInfo, "extra");
  assert.equal(custom.footerText, "signature");
  // Non-boolean values do not flip a switch.
  assert.equal(normalizeReportOptions({ fileName: "no" }).fileName, true);
});

test("only a base64 PNG/JPEG data URL is accepted as a logo", () => {
  assert.equal(normalizeReportOptions({ logo: PNG_1X1 }).logo, PNG_1X1);
  assert.deepEqual(reportImage(PNG_1X1), {
    extension: "png",
    base64: PNG_1X1.split(",")[1],
  });
  const upperPng = PNG_1X1.replace("image/png", "image/PNG");
  assert.equal(normalizeReportOptions({ logo: upperPng }).logo, upperPng);
  assert.deepEqual(reportImage(upperPng), { extension: "png", base64: PNG_1X1.split(",")[1] });
  const upperJpeg = "data:image/JPEG;base64,/9j/";
  assert.equal(normalizeReportOptions({ logo: upperJpeg }).logo, upperJpeg);
  assert.deepEqual(reportImage(upperJpeg), { extension: "jpeg", base64: "/9j/" });
  assert.equal(normalizeReportOptions({ logo: "file:///logo.png" }).logo, "");
  assert.equal(normalizeReportOptions({ logo: "data:image/gif;base64,AAAA" }).logo, "");
  assert.equal(reportImage("not a data url"), null);
});

test("Excel report follows the include switches", async () => {
  const m = model();
  const report = normalizeReportOptions({
    fileName: false,
    operator: true,
    cursors: true,
    headerText: "ООО Связь",
    extraInfo: "Дополнительная информация",
    footerText: "Иванов И. И.",
    localTime: false,
  });
  const wb = await buildWorkbook([m], { summary: false, report });
  const ws = wb.worksheets[0];
  const values = cellTexts(ws);
  assert.ok(values.includes("ООО Связь"));
  assert.ok(values.includes("Дополнительная информация"));
  assert.ok(values.includes("Иванов И. И."));
  assert.ok(values.includes("Оператор"));
  assert.ok(!values.includes("Имя файла"));
  assert.ok(values.includes("Курсор A, км"));
  assert.ok(values.includes("Потери A→B, дБ"));

  const p = (n) => String(n).padStart(2, "0");
  const expected = `${p(m.date.getUTCDate())}.${p(m.date.getUTCMonth() + 1)}.${m.date.getUTCFullYear()} ${p(m.date.getUTCHours())}:${p(m.date.getUTCMinutes())}:${p(m.date.getUTCSeconds())}`;
  assert.ok(values.includes(expected));
});

test("work information can be hidden without losing the notice row", async () => {
  const m = model();
  const report = normalizeReportOptions({ workInfo: false, startEnd: false, comment: false });
  const wb = await buildWorkbook([m], { summary: false, report });
  const values = cellTexts(wb.worksheets[0]);
  assert.ok(!values.includes("Длина волны, нм"));
  assert.ok(!values.includes("Начало (A)"));
  assert.ok(!values.includes(m.gen.comment));
  assert.ok(values.includes("Примечание"));
});

test("M-11: report.comment=false hides comments on the events sheet", async () => {
  const m = model();
  const a = { ...m, file: "a.sor" };
  const b = { ...m, file: "b.sor" };

  const shown = await buildWorkbook([a, b], { report: normalizeReportOptions({}) });
  const shownSheet = shown.getWorksheet("События");
  assert.ok(shownSheet, "the events sheet is present");
  const shownValues = cellTexts(shownSheet);
  assert.ok(shownValues.includes("Комментарий"));
  assert.ok(shownValues.includes(m.events[0].comment));

  const hidden = await buildWorkbook([a, b], { report: normalizeReportOptions({ comment: false }) });
  const hiddenSheet = hidden.getWorksheet("События");
  assert.ok(hiddenSheet, "the events sheet stays without the comment column");
  const hiddenValues = cellTexts(hiddenSheet);
  assert.ok(!hiddenValues.includes("Комментарий"));
  assert.ok(!hiddenValues.includes(m.events[0].comment));
  assert.ok(hiddenValues.includes("Файл"));
});

test("report option labels follow the report language", async () => {
  const m = model();
  const wb = await buildWorkbook([m], {
    summary: false,
    lang: "en",
    report: normalizeReportOptions({ cursors: true, operator: true }),
  });
  const values = cellTexts(wb.worksheets[0]);
  assert.ok(values.includes("Cursor A, km"));
  assert.ok(values.includes("Loss A→B, dB"));
  assert.ok(values.includes("Operator"));
  assert.doesNotMatch(values.join(" "), /[\u0400-\u04FF]/);
});

test("report units switch distances to metres in Excel", async () => {
  const m = model();
  assert.equal(normalizeReportOptions({ units: "m" }).units, "m");
  assert.equal(normalizeReportOptions({ units: "ft" }).units, "km");
  const wb = await buildWorkbook([m], {
    summary: false,
    report: normalizeReportOptions({ units: "m" }),
  });
  const values = cellTexts(wb.worksheets[0]);
  assert.ok(values.includes("Дистанция, м"));
  assert.ok(!values.includes("Дистанция, км"));
  assert.ok(values.includes("Длина окна данных, м"));
  assert.ok(values.includes("Длина по данным прибора (n), м"));
  const ev = m.events.find((e) => e.distanceM > 1) ?? m.events[0];
  assert.ok(values.includes(String(+ev.distanceM.toFixed(3))));
});

test("a workbook that would exceed the Excel row limit is refused before building", async () => {
  const m = model();
  const events = m.events.length;
  assert.ok(events >= 2, `в трассе ${events} событий`);
  // Trace sheet: fixed header rows + events + totals overflow a small budget.
  await assert.rejects(
    buildWorkbook([m], { summary: false, lang: "ru", maxRows: events + 3 }),
    (e) => /Слишком много строк для листа Excel/.test(e.message) && /\d/.test(e.message)
  );
  await assert.rejects(
    buildWorkbook([m], { summary: false, lang: "en", maxRows: 3 }),
    /Too many rows for one Excel sheet/
  );
  // The event summary sheet counts rows across every trace: 20 traces × events
  // rows exceed the budget even though each trace sheet alone fits.
  const many = Array.from({ length: 20 }, () => m);
  await assert.rejects(
    buildWorkbook(many, { summary: true, lang: "en", maxRows: events * 20 }),
    /Too many rows for one Excel sheet/
  );
  // The limit is opt-in for the check; a normal workbook still builds.
  const wb = await buildWorkbook([m], { summary: false, lang: "en" });
  assert.ok(wb.worksheets[0].rowCount > events);
  assert.ok(wb.worksheets[0].rowCount <= 1_048_576);
});

test("a valid logo is embedded into the trace sheet", async () => {
  const m = model();
  const report = normalizeReportOptions({ logo: PNG_1X1 });
  const wb = await buildWorkbook([m], { summary: false, report });
  assert.equal(wb.model.media.length, 2); // the logo and the trace chart
  assert.equal(wb.worksheets[0].getImages().length, 2);
});
