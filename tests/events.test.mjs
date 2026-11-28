import test from "node:test";
import assert from "node:assert/strict";

import { SorError } from "../exporter/src/errors.mjs";
import { decodeEventType } from "../exporter/src/sor.mjs";
import { addEvent, deleteEvent, refreshSummary, relayoutEvents, sortAndNumber, updateEvent } from "../exporter/src/events.mjs";

const toRaw = (m) => Math.round(m / 0.1);
const toDb1000 = (v) => Math.round(Number(v) * 1000);
const base = () => [
  { number: 1, distanceRaw: 100, spliceLossDb: 10, reflectionLossDb: 0, slopeDbPerKm: 0, comment: "" },
  { number: 2, distanceRaw: 500, spliceLossDb: 20, reflectionLossDb: 0, slopeDbPerKm: 0, comment: "" },
  { number: 3, distanceRaw: 900, spliceLossDb: 30, reflectionLossDb: 0, slopeDbPerKm: 0, comment: "" },
];

test("addEvent converts metres and rejects out-of-range distances", () => {
  const events = [];
  addEvent(events, { distanceM: 12.5, spliceLossDb: 0.3 }, { toRaw, rangeRaw: 1000, toDb1000 });
  assert.equal(events.length, 1);
  assert.equal(events[0].distanceRaw, toRaw(12.5));
  assert.equal(events[0].spliceLossDb, 300);

  assert.throws(
    () => addEvent(events, { distanceM: 500 }, { toRaw, rangeRaw: 1000, toDb1000 }),
    (e) => e instanceof SorError && /вне диапазона/.test(e.message)
  );
  assert.throws(
    () => addEvent(events, { distanceM: -1 }, { toRaw, rangeRaw: 1000, toDb1000 }),
    (e) => e instanceof SorError && /неотрицательным/.test(e.message)
  );
});

test("addEvent marks negative reflection as a reflective event", () => {
  const events = [];
  addEvent(events, { distanceM: 5, reflectionLossDb: -45 }, { toRaw, rangeRaw: 1000, toDb1000 });
  assert.equal(events[0].typeRaw, "1FFFFFLS");
});

test("deleteEvent removes by number and refuses unknown numbers", () => {
  const events = base();
  assert.deepEqual(deleteEvent(events, 2).events.map((e) => e.distanceRaw), [100, 900]);
  assert.throws(
    () => deleteEvent(events, 99),
    (e) => e instanceof SorError && /не найдено/.test(e.message)
  );
});

test("relayoutEvents keeps boundaries ordered and inside the trace", () => {
  const events = base();
  relayoutEvents(events, 1000);
  assert.equal(events[0].startOfCurrentRaw, 0);
  assert.equal(events[2].endOfCurrentRaw, 1000);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    assert.equal(e.peakRaw, e.distanceRaw);
    assert.ok(e.startOfCurrentRaw <= e.distanceRaw);
    assert.ok(e.endOfCurrentRaw >= e.distanceRaw);
    if (i > 0) assert.equal(e.startOfCurrentRaw, events[i - 1].endOfCurrentRaw);
  }
});

test("updateEvent moves the distance and reports geometry changes", () => {
  const events = base();
  const result = updateEvent(events, 2, { distanceM: 20 }, { toRaw, rangeRaw: 1000, toDb1000 });
  assert.equal(result.geometryChanged, true);
  assert.equal(events[1].distanceRaw, toRaw(20));

  const fields = updateEvent(events, 2, { comment: "муфта", spliceLossDb: 0.5 }, { toRaw, rangeRaw: 1000, toDb1000 });
  assert.equal(fields.geometryChanged, false);
  assert.equal(events[1].comment, "муфта");
  assert.equal(events[1].spliceLossDb, 500);
});

test("sortAndNumber orders by distance and renumbers", () => {
  const events = base().reverse();
  sortAndNumber(events);
  assert.deepEqual(events.map((e) => e.number), [1, 2, 3]);
  assert.deepEqual(events.map((e) => e.distanceRaw), [100, 500, 900]);
});

test("refreshSummary keeps instrument totals and only clips the loss window", () => {
  const summary = { totalLossDb: 2500, lossStartRaw: 50, lossEndRaw: 950, orlDb: 41000, orlStartRaw: 0, orlFinishRaw: 0 };

  const kept = refreshSummary(summary, base());
  assert.equal(kept.adjusted, false);
  assert.equal(kept.summary.totalLossDb, 2500, "instrument total must not be overwritten");

  const clipped = refreshSummary(summary, [{ distanceRaw: 100 }, { distanceRaw: 990 }]);
  assert.equal(clipped.adjusted, true);
  assert.equal(clipped.summary.lossEndRaw, 990);
  assert.equal(clipped.summary.lossStartRaw, 50);
  assert.equal(clipped.summary.totalLossDb, 2500);
});

test("event type codes: FFFF means no threshold, unknown stays raw", () => {
  assert.equal(decodeEventType("1FFFFFLS"), "Отражение");
  assert.match(decodeEventType("100010LS"), /порог 0010/);
  assert.equal(decodeEventType("garbage!"), "garbage!");
});
