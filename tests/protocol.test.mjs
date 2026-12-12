import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const model = toModel(parseSor(readFileSync(join(here, "fixtures", "small.sor"))), "small.sor");

test("protocol names the refractive index used for the length", () => {
  const html = buildProtocol([model], { kind: "rd-4" });
  assert.match(html, /Показатель преломления, использованный при расчёте:/);
  assert.ok(html.includes(model.ior.toFixed(4)), "the actual IOR value is printed");
  assert.match(html, /запас волокна/i, "the difference between fibre and cable length is explained");
});

test("protocol without a norm does not invent a limit", () => {
  const html = buildProtocol([model], { kind: "rd-4" });
  assert.match(html, /норма не задана/i);
  assert.doesNotMatch(html, /0\.35/);
});

test("protocol uses the provided norm", () => {
  const html = buildProtocol([model], { kind: "rd-4", normPerKm: 0.4 });
  assert.match(html, /0\.40/);
  assert.match(html, /Норма затухания принята 0\.40/);
});

test("rd-6 shows the norm column it uses for the verdict", () => {
  const html = buildProtocol([model], { kind: "rd-6", normPerKm: 0.4 });
  assert.match(html, /<th>Норма, дБ<\/th>/);
  const cells = html.match(/<td>(\d+\.\d{2})<\/td>/g) || [];
  assert.ok(cells.length >= 2, "loss and norm cells must both be present");
});

test("protocol prefers the instrument total and says so", () => {
  const instrumented = {
    ...model,
    summary: { ...model.summary, instrumentTotalLossDb: 1.234, totalLossSource: "instrument" },
  };
  const html = buildProtocol([instrumented], { kind: "rd-4" });
  assert.match(html, /1\.23/);
  assert.match(html, /приборное значение/i);
  assert.match(html, /KeyEvents/);
});

test("computed loss is labelled when the instrument did not store it", () => {
  const html = buildProtocol([model], { kind: "rd-4" });
  assert.match(html, /рассчитано как сумма потерь/i);
});

const firstRow = (html) => [...html.match(/<tbody><tr>([\s\S]*?)<\/tr>/)[1].matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);

test("protocol length is the far-end event, not the data window", () => {
  const cells = firstRow(buildProtocol([model], { kind: "rd-4" }));
  assert.equal(cells[2], "0.500");
  assert.equal(model.rangeM, 1000);
});

test("protocol prints computed and instrument losses with their source", () => {
  const instrumented = {
    ...model,
    summary: { ...model.summary, instrumentTotalLossDb: 1.234, totalLossSource: "instrument" },
  };
  const html = buildProtocol([instrumented], { kind: "rd-4" });
  assert.match(html, /расчётное 0\.375 дБ \(события и наклон\)/);
  assert.match(html, /приборное 1\.234 дБ \(KeyEvents\)/);
});

test("protocol demands a check when no far-end event proves the fibre length", () => {
  const noEnd = {
    ...model,
    events: model.events.map((e, i) =>
      i === model.events.length - 1 ? { ...e, typeRaw: "0FFFFFLS", type: "Потери" } : e
    ),
  };
  const html = buildProtocol([noEnd], { kind: "rd-4", normPerKm: 0.4 });
  const cells = firstRow(html);
  assert.equal(cells[2], "—");
  assert.equal(cells.at(-1), "требуется проверка");
});
