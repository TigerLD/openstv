import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createSor } from "../exporter/src/generator.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { rewriteSor, updateSor } from "../exporter/src/writer.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";
import { isModified, isSimulated, modificationLine, reportNotices, summaryNotRecalculated } from "../exporter/src/notices.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const small = readFileSync(join(here, "fixtures", "small.sor"));

function generated() {
  return createSor({
    rangeM: 5000,
    points: 5000,
    slopeDbPerKm: 0.35,
    noiseDb: 0,
    events: [{ distanceM: 3000, spliceLossDb: 0.1, reflectionLossDb: -45 }],
  });
}

test("a generated trace is marked as simulated in the protocol", () => {
  const model = toModel(parseSor(generated()), "virtual.sor");
  assert.equal(isSimulated(model), true);
  assert.match(buildProtocol([model], { kind: "rd-4" }), /СМОДЕЛИРОВАННАЯ ТРАССА\. Не является результатом измерения\./);
});

test("a real trace is not marked as simulated", () => {
  const base = toModel(parseSor(small), "small.sor");
  const model = { ...base, sup: { ...base.sup, supplier: "Acme", otdr: "OTDR-1" } };
  assert.equal(isSimulated(model), false);
  assert.doesNotMatch(buildProtocol([model], { kind: "rd-4" }), /СМОДЕЛИРОВАННАЯ ТРАССА/);
});

test("editing appends a modification line and keeps the original SupParams.other", () => {
  const withOther = updateSor(small, {});
  const original = parseSor(withOther).sup.other;
  const patched = rewriteSor(withOther, {
    mark: { version: "1.3.4", date: "2026-12-01T00:00:00.000Z", operations: "правка событий" },
  });
  const sup = parseSor(patched).sup;
  assert.ok(sup.other.startsWith(original));
  assert.match(sup.other, /изменено OpenSTV 1\.3\.4, 2026-12-01T00:00:00\.000Z, правка событий/);
  assert.equal(parseSor(patched).checksum.match, true);

  const model = toModel(parseSor(patched), "edited.sor");
  assert.equal(isModified(model), true);
  assert.match(modificationLine(model), /правка событий/);
  const html = buildProtocol([model], { kind: "rd-4" });
  assert.match(html, /Изменённая трасса/);
});

test("the same modification line is not appended twice", () => {
  const mark = { version: "1.3.4", date: "2026-12-01T00:00:00.000Z", operations: "обрезка" };
  const once = rewriteSor(small, { mark });
  const twice = rewriteSor(once, { mark });
  const other = parseSor(twice).sup.other;
  assert.equal(other.split("изменено OpenSTV").length - 1, 1);
});

test("reportNotices names both simulated and edited traces", () => {
  const patched = rewriteSor(generated(), {
    mark: { version: "1.3.4", date: "2026-12-01T00:00:00.000Z", operations: "правка графика" },
  });
  const notices = reportNotices(toModel(parseSor(patched)));
  assert.deepEqual(notices.map((n) => n.kind), ["simulated", "modified"]);
});

test("Excel carries the simulated-trace notice on the trace sheet", async () => {
  const wb = await buildWorkbook([toModel(parseSor(generated()), "virtual.sor")], { summary: false });
  const values = [];
  wb.worksheets[0].eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
  assert.ok(values.some((v) => typeof v === "string" && v.includes("СМОДЕЛИРОВАННАЯ ТРАССА")));
});

test("after an event-loss edit the reports say the instrument summary is stale", async () => {
  const patched = rewriteSor(small, {
    mark: { version: "1.3.4", date: "2026-12-01T00:00:00.000Z", operations: "правка событий" },
  });
  const model = toModel(parseSor(patched), "edited.sor");
  assert.equal(summaryNotRecalculated(model), true);
  assert.match(buildProtocol([model], { kind: "rd-4" }), /сводка прибора не пересчитана/i);

  const wb = await buildWorkbook([model], { summary: false });
  const values = [];
  wb.worksheets[0].eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
  assert.ok(values.some((v) => typeof v === "string" && /сводка прибора не пересчитана/i.test(v)));
});

test("a crop does not claim the summary is stale", () => {
  const patched = rewriteSor(small, {
    mark: { version: "1.3.4", date: "2026-12-01T00:00:00.000Z", operations: "обрезка" },
  });
  const model = toModel(parseSor(patched), "cropped.sor");
  assert.equal(summaryNotRecalculated(model), false);
  assert.doesNotMatch(buildProtocol([model], { kind: "rd-4" }), /сводка прибора не пересчитана/i);
});
