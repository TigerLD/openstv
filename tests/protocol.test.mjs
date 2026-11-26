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
    summary: { ...model.summary, totalLossDb: 1.234, totalLossSource: "instrument" },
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
