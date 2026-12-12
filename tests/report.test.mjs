import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { eventsCsv } from "../exporter/src/csv.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const model = toModel(parseSor(readFileSync(join(here, "fixtures", "small.sor"))), "small.sor");

function withEvents(overrides) {
  return {
    ...model,
    events: model.events.map((e, i) => (i === 0 ? { ...e, ...overrides } : e)),
  };
}

test("CSV keeps text that looks like a formula as text", () => {
  const guarded = {
    ...withEvents({ comment: "=HYPERLINK(\"http://x\")" }),
    gen: { ...model.gen, operator: "+7" },
  };
  const csv = eventsCsv([guarded]);
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /'\+7/);
});

test("CSV quotes separators and quotes, leaving numbers untouched", () => {
  const csv = eventsCsv([withEvents({ comment: 'муфта; "новая"' })]);
  assert.match(csv, /"муфта; ""новая"""/);
  const dataLine = csv.split("\r\n")[1];
  assert.match(dataLine, /;-?\d+\.\d{3};/, "numeric loss cells stay numeric");
});

test("sheet names are unique, valid and not the reserved History", async () => {
  const a = { ...model, file: "a.sor" };
  const b = { ...model, file: "a.trc" };
  const wb = await buildWorkbook([a, b], { summary: false });
  const names = wb.worksheets.map((ws) => ws.name);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length);
  assert.ok(names.every((n) => n.length <= 31));

  const weird = await buildWorkbook([{ ...model, file: "x[y]:z*?/\\History.sor" }], { summary: false });
  const name = weird.worksheets[0].name;
  assert.doesNotMatch(name, /[\\/?*[\]:]/);
  assert.notEqual(name.toLowerCase(), "history");
});

test("a multi-trace workbook has one shared event summary sheet", async () => {
  const a = { ...model, file: "a.sor" };
  const b = { ...model, file: "b.sor" };
  const wb = await buildWorkbook([a, b]);
  const ws = wb.getWorksheet("События");
  assert.ok(ws, "the events sheet is present");
  assert.equal(ws.getRow(1).getCell(1).value, "Файл");
  assert.equal(ws.rowCount - 1, model.events.length * 2);
  assert.equal(ws.getRow(2).getCell(1).value, "a.sor");
  assert.equal(ws.getRow(2).getCell(5).value, model.events[0].number);
});

test("Excel total is marked as instrument when the file stores it", async () => {
  const instrumented = {
    ...model,
    summary: { ...model.summary, instrumentTotalLossDb: 1.234, totalLossSource: "instrument" },
  };
  const wb = await buildWorkbook([instrumented], { summary: false });
  const ws = wb.worksheets[0];
  const values = [];
  ws.eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
  assert.ok(values.some((v) => typeof v === "string" && v.includes("Итого потерь (прибор)")));
  assert.ok(values.some((v) => typeof v === "string" && v.includes("(прибор)")));
  assert.ok(values.some((v) => v === 1.234));
});

test("Excel names the data window separately and shows the computed loss", async () => {
  const wb = await buildWorkbook([model], { summary: false });
  const ws = wb.worksheets[0];
  const values = [];
  ws.eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
  assert.ok(values.includes("Длина по данным прибора (n), км"));
  assert.ok(values.includes("Длина окна данных, км"));
  assert.ok(values.includes("Итого потерь (расчёт), дБ"));
  assert.ok(values.some((v) => v === 0.375), "computed loss is written as a number");
  assert.ok(!values.includes("Длина трассы, км"));
});
