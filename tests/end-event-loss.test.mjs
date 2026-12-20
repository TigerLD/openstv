// The far-end reflection carries its own splice loss. Whether that loss belongs
// in the link budget is a site decision, so the report must not guess: without
// an explicit endEventLoss setting the verdict is withheld and the value is
// printed separately.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { endEventLossDb, fiberLoss, fiberVerdict } from "../exporter/src/fiber.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const model = toModel(
  parseSor(readFileSync(join(here, "fixtures-real", "cross-1_1310_047.sor"))),
  "cross-1_1310_047.sor"
);

test("far-end event loss is exposed on its own", () => {
  const value = endEventLossDb(model);
  assert.ok(Math.abs(value - 2.643) < 1e-9, `потери конечного события ${value}`);
  const loss = fiberLoss(model);
  assert.ok(Math.abs(loss.computedDb - 5.922) < 1e-3, `расчёт с концевым ${loss.computedDb}`);
  assert.ok(Math.abs(loss.computedWithoutEndDb - 3.279) < 1e-3, `расчёт без концевого ${loss.computedWithoutEndDb}`);
  assert.equal(loss.endEventLossPending, true);
  assert.equal(loss.endEventLossChoice, null);
});

test("the verdict is withheld until the norm sits between the bounds", () => {
  const result = fiberVerdict(model, 5);
  assert.equal(result.verdict, "требуется проверка");
  assert.match(result.reason, /потери конечного события/);
});

test("include and exclude only change the displayed total, not the bounds", () => {
  const included = fiberVerdict(model, 5, { endEventLoss: "include" });
  assert.ok(Math.abs(included.mainDb - 5.922) < 1e-3);
  assert.ok(Math.abs(included.lowerDb - 3.279) < 1e-3);
  assert.ok(Math.abs(included.upperDb - 5.922) < 1e-3);
  assert.equal(included.verdict, "требуется проверка");

  const excluded = fiberVerdict(model, 5, { endEventLoss: "exclude" });
  assert.ok(Math.abs(excluded.mainDb - 3.279) < 1e-3);
  assert.ok(Math.abs(excluded.lowerDb - 3.279) < 1e-3);
  assert.ok(Math.abs(excluded.upperDb - 5.922) < 1e-3);
  assert.equal(excluded.verdict, "требуется проверка");
});

test("the lower bound alone can reject the link even with endEventLoss excluded", () => {
  const result = fiberVerdict(model, 0.35, { endEventLoss: "exclude" });
  assert.ok(Math.abs(result.lowerDb - 3.279) < 1e-3);
  assert.ok(result.normDb < 0.25, `норма ${result.normDb}`);
  assert.equal(result.verdict, "не годен");
  assert.match(result.reason, /нижняя граница 3\.28 дБ выше нормы 0\.25 дБ/);
});

test("the upper bound alone can pass the link", () => {
  const result = fiberVerdict(model, 9);
  assert.ok(Math.abs(result.upperDb - 5.922) < 1e-3);
  assert.equal(result.verdict, "годен");
  assert.match(result.reason, /верхняя граница 5\.92 дБ не выше нормы 6\.41 дБ/);
});

test("the protocol prints the far-end loss and asks for the setting", () => {
  const html = buildProtocol([model], { kind: "rd-4", normPerKm: 5 });
  assert.match(html, /потери конечного события 2\.643 дБ \(включение в итог не задано\)/);
  assert.match(html, /Настройка endEventLoss не задана/);
  assert.match(html, /требуется проверка/);
});

test("the protocol shows both bounds and the reason for the verdict", () => {
  const html = buildProtocol([model], { kind: "rd-4", normPerKm: 0.35 });
  assert.match(html, /<th>Нижняя, дБ<\/th><th>Верхняя, дБ<\/th>/);
  assert.match(html, /<td>5\.92<\/td><td>3\.28<\/td><td>5\.92<\/td>/);
  assert.match(html, /Причина заключения: 1\) нижняя граница 3\.28 дБ выше нормы 0\.25 дБ/);
  assert.match(html, /не годен/);
});

test("the protocol follows an explicit include setting for the total", () => {
  const html = buildProtocol([model], { kind: "rd-4", normPerKm: 5, endEventLoss: "include" });
  assert.match(html, /потери конечного события 2\.643 дБ \(включены в итог\)/);
  assert.doesNotMatch(html, /Настройка endEventLoss не задана/);
  assert.match(html, /<td>5\.92<\/td><td>3\.28<\/td><td>5\.92<\/td>/);
  assert.match(html, /требуется проверка/);
});

test("a far-end splice loss of exactly zero is printed as 0, not as missing", async () => {
  const last = model.events.reduce((a, b) => (a.distanceM >= b.distanceM ? a : b));
  const zero = {
    ...model,
    events: model.events.map((e) => (e === last ? { ...e, spliceLossDb: 0 } : e)),
  };
  assert.equal(endEventLossDb(zero), 0);
  const wb = await buildWorkbook([zero], { summary: false });
  const rows = [];
  wb.worksheets[0].eachRow((row) => rows.push(row.values.slice(1)));
  const value = (label) => rows.find((r) => r[0] === label)?.[1];
  assert.equal(value("Потери конечного события, дБ"), 0);
  assert.notEqual(value("Потери конечного события, дБ"), "—");
});

test("Excel lists the far-end loss with an undefined-total note", async () => {
  const wb = await buildWorkbook([model], { summary: false });
  const rows = [];
  wb.worksheets[0].eachRow((row) => rows.push(row.values.slice(1)));
  const value = (label) => rows.find((r) => r[0] === label)?.[1];
  assert.equal(value("Потери конечного события, дБ"), 2.643);
  assert.equal(value("Включение потерь конечного события"), "не задано (endEventLoss)");
  assert.match(String(value("Общие потери, дБ")), /итог не определён/);
});
