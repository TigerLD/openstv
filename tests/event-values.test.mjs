// Instrument sentinel values: 32700 in an event loss or slope means "not set".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { decodeEventValue, parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { eventsCsv } from "../exporter/src/csv.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, "fixtures-real", "cross-1_1310_047.sor");
const sor = parseSor(readFileSync(file));
const model = toModel(sor, "cross-1_1310_047.sor");

test("32700 in event 1 loss and event 3 slope is unknown, not 32.700", () => {
  assert.equal(sor.events.events[0].spliceLossDb, null);
  assert.equal(sor.events.events[0].spliceLossRaw, 32700);
  assert.equal(sor.events.events[2].slopeDbPerKm, null);
  assert.equal(sor.events.events[2].slopeRaw, 32700);
  assert.equal(sor.events.events[1].spliceLossDb, 3.053);
});

test("both undefined raw values (32700 and i16 saturation 32767) are unknown", () => {
  assert.equal(decodeEventValue(32700), null);
  assert.equal(decodeEventValue(32767), null);
  assert.equal(decodeEventValue(32766), 32.766);
  assert.equal(decodeEventValue(0), 0);
});

test("unknown event values are printed as a dash in CSV", () => {
  const lines = eventsCsv([model]).split("\r\n");
  const row1 = lines[1].split(";");
  const row3 = lines[3].split(";");
  assert.equal(row1[9], "—", "потери события 1");
  assert.equal(row3[11], "—", "наклон события 3");
});

test("unknown event values are printed as a dash in Excel", async () => {
  const wb = await buildWorkbook([model], { summary: false });
  const values = [];
  wb.worksheets[0].eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
  assert.ok(values.includes("—"), "в листе трассы есть прочерк");
  assert.ok(!values.includes(32.7), "32.700 не попадает в таблицу");
});

test("the protocol still builds and does not print 32.700 as a loss", () => {
  const html = buildProtocol([model], { kind: "rd-4", normPerKm: 0.35 });
  assert.doesNotMatch(html, /32\.700/);
  assert.match(html, /требуется проверка|годен|не годен/);
});

test("the rd-6 event table prints a dash for unknown loss and slope", () => {
  const html = buildProtocol([model], { kind: "rd-6", normPerKm: 0.35 });
  assert.doesNotMatch(html, /32\.700/);
  assert.match(html, /<td>—<\/td><td>-59\.9<\/td>/);
  assert.match(html, /<td>-17\.2<\/td>\s*<td>—<\/td>/);
});
