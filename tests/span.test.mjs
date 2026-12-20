import test from "node:test";
import assert from "node:assert/strict";

import { eventConditionLabel, findEventByCondition, spanLossDb } from "../exporter/src/span.mjs";

const events = [
  { number: 1, distanceM: 0, spliceLossDb: 0.3, slopeDbPerKm: 0.35, typeRaw: "1FFFFFLS" },
  { number: 2, distanceM: 500, spliceLossDb: 0.2, slopeDbPerKm: 0.35, typeRaw: "0FFFFFLS" },
  { number: 3, distanceM: 1500, spliceLossDb: 0.1, slopeDbPerKm: 0.35, typeRaw: "2FFFFFLS" },
];
const model = { events };

test("events can be found by number, type, distance and range", () => {
  assert.equal(findEventByCondition(events, 2).number, 2);
  assert.equal(findEventByCondition(events, "3").number, 3);
  assert.equal(findEventByCondition(events, { number: 1 }).number, 1);

  assert.equal(findEventByCondition(events, { type: "reflection" }).number, 1);
  assert.equal(findEventByCondition(events, { type: "loss" }).number, 2);
  assert.equal(findEventByCondition(events, { type: "multi" }).number, 3);

  assert.equal(findEventByCondition(events, { distanceM: 1510, toleranceM: 20 }).number, 3);
  assert.equal(findEventByCondition(events, { distanceM: 1510, toleranceM: 5 }), null);

  assert.equal(findEventByCondition(events, { fromM: 400, toM: 1600 }).number, 2);
  assert.equal(findEventByCondition(events, { type: "loss", fromM: 400, toM: 1600 }).number, 2);
  assert.equal(findEventByCondition(events, {}).number, 1);
  assert.equal(findEventByCondition([], 1), null);
});

test("condition labels are readable and do not invent a norm", () => {
  assert.equal(eventConditionLabel(1), "событие 1");
  assert.equal(eventConditionLabel({ distanceM: 1500 }), "расстояние 1.500 км");
  assert.equal(eventConditionLabel({ fromM: 400, toM: 1600 }), "диапазон 0.400–1.600 км");
  assert.equal(eventConditionLabel({}), "любое событие");
});

test("condition labels translate the event kind instead of echoing it", () => {
  assert.equal(eventConditionLabel({ type: "loss" }), "тип потерь");
  assert.equal(eventConditionLabel({ type: "reflection" }), "тип отражения");
  assert.equal(eventConditionLabel({ type: "reflection" }, "en"), "type reflection");
  assert.equal(
    eventConditionLabel({ type: "multi", fromM: 400, toM: 1600 }, "ru"),
    "тип мульти, диапазон 0.400–1.600 км"
  );
  assert.equal(eventConditionLabel({ type: "loss" }, "en"), "type loss");
  // An unknown kind is shown as written rather than dropped or replaced.
  assert.equal(eventConditionLabel({ type: "custom" }), "тип custom");
});

test("span loss adds splice losses and fibre attenuation between the events", () => {
  const loss = spanLossDb(model, events[0], events[2]).db;
  // 0.2 + 0.35*0.5 (0.5 km) + 0.1 + 0.35*1.0 (1.0 km)
  assert.ok(Math.abs(loss - (0.2 + 0.35 * 0.5 + 0.1 + 0.35)) < 1e-9);
  assert.equal(spanLossDb(model, events[2], events[0]).db, null);
  assert.equal(spanLossDb(model, events[1], events[1]).db, null);
});
