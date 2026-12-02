// Fibre length and total loss derived from the end-of-fibre event.
//
// A SOR file stores two different lengths:
//   * the data window (FxdParams: resolution × points), which only says how
//     much backscatter the instrument recorded;
//   * the fibre itself, which ends at the far-end reflective event.
// Reports must use the second one. When there is no reflective last event the
// length is unknown and no verdict may be given.
import { eventKind } from "./span.mjs";

function sortedEvents(model) {
  return (model?.events ?? []).slice().sort((a, b) => a.distanceM - b.distanceM);
}

// The far end of the fibre is the last event when it is reflective. A loss-only
// last event (a splice or a broken fibre without reflection) does not prove
// where the fibre ends, so it is not treated as the end.
export function fiberEndEvent(model) {
  const events = sortedEvents(model);
  if (events.length === 0) return null;
  const last = events[events.length - 1];
  if (!(Number(last.distanceM) > 0)) return null;
  if (eventKind(last) !== "reflection") return null;
  if (!(Number(last.reflectionLossDb) < 0)) return null;
  return last;
}

export function fiberLengthM(model) {
  const end = fiberEndEvent(model);
  return end ? Number(end.distanceM) : null;
}

// Fibre loss from the origin to the far end: splice losses of every event plus
// the fibre attenuation of each span. The slope stored on an event describes
// the span that FOLLOWS it (up to the next event), so the span uses the
// previous event's slope. The launch connector at the origin is excluded.
export function fiberComputedLossDb(model) {
  const end = fiberEndEvent(model);
  if (!end) return null;
  const events = sortedEvents(model).filter((e) => e.distanceM <= end.distanceM + 1e-6);
  let total = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event.distanceM > 1) total += Number(event.spliceLossDb) || 0;
    const next = events[i + 1];
    if (!next || event.slopeDbPerKm == null) continue;
    const lengthKm = Math.max(0, next.distanceM - event.distanceM) / 1000;
    total += event.slopeDbPerKm * lengthKm;
  }
  return Number(total.toFixed(6));
}

export function instrumentLossDb(model) {
  const value = model?.summary?.instrumentTotalLossDb;
  if (Number.isFinite(value)) return value;
  if (model?.summary?.totalLossSource === "instrument" && Number.isFinite(model.summary.totalLossDb)) {
    return model.summary.totalLossDb;
  }
  return null;
}

// Both values with their source. "main" is what the primary report column
// shows: the instrument value when the file stores one, otherwise the computed
// one. The other value is printed next to it.
export function fiberLoss(model) {
  const lengthM = fiberLengthM(model);
  const computedDb = fiberComputedLossDb(model);
  const instrumentDb = instrumentLossDb(model);
  const mainDb = instrumentDb != null ? instrumentDb : computedDb;
  return {
    lengthM,
    endEvent: fiberEndEvent(model),
    computedDb,
    instrumentDb,
    mainDb,
    mainSource: instrumentDb != null ? "instrument" : "computed",
  };
}

export function fiberVerdict(model, normPerKm) {
  const loss = fiberLoss(model);
  const norm = Number(normPerKm) > 0 ? Number(normPerKm) : null;
  if (norm == null) return { ...loss, normDb: null, verdict: "норма не задана" };
  if (loss.lengthM == null || loss.mainDb == null) {
    return { ...loss, normDb: null, verdict: "требуется проверка" };
  }
  const normDb = norm * (loss.lengthM / 1000);
  const verdict = loss.mainDb <= normDb + 1e-6 ? "годен" : "не годен";
  return { ...loss, normDb, verdict };
}
