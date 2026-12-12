// A slope stored on an event describes the span AFTER it, up to the next event.
// The old code multiplied by the span BEFORE the event, which shifted the
// attenuation by one segment.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { fiberComputedLossDb, fiberVerdict } from "../exporter/src/fiber.mjs";
import { spanLossDb } from "../exporter/src/span.mjs";

const here = dirname(fileURLToPath(import.meta.url));

const ev = (number, distanceM, spliceLossDb, slopeDbPerKm) => ({
  number,
  distanceM,
  spliceLossDb,
  slopeDbPerKm,
  reflectionLossDb: -45,
  typeRaw: "1FFFFFLS",
  type: "Отражение",
});

const model = {
  rangeM: 2000,
  fiberLengthM: 2000,
  events: [
    ev(1, 0, null, 0.2),
    ev(2, 1000, 0.1, 0.5),
    ev(3, 2000, 0.1, null),
  ],
};

test("fibre loss uses the slope of the preceding event for each span", () => {
  // splices 0.1 + 0.1, spans 0.2*1 km and 0.5*1 km
  assert.ok(Math.abs(fiberComputedLossDb(model) - 0.9) < 1e-9);
});

test("span loss uses the slope of the event before the span", () => {
  // event 2: 0.1 + 0.2*1; event 3: 0.1 + 0.5*1
  assert.ok(Math.abs(spanLossDb(model, model.events[0], model.events[2]).db - 0.9) < 1e-9);
});

test("a real trace with a long fibre and a missing end slope is not understated", () => {
  const real = toModel(
    parseSor(readFileSync(join(here, "fixtures-real", "cross-1_1310_047.sor"))),
    "cross-1_1310_047.sor"
  );
  const loss = fiberComputedLossDb(real);
  assert.ok(loss >= 5.696, `затухание ${loss} дБ меньше суммы потерь событий 2 и 3`);
  assert.ok(loss <= 6, `затухание ${loss} дБ вышло за ожидаемые 6 дБ`);
  assert.equal(fiberVerdict(real, 0.35, { endEventLoss: "include" }).verdict, "не годен");
});
