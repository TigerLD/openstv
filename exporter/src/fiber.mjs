// Fibre length and total loss derived from the end-of-fibre event.
//
// A SOR file stores two different lengths:
//   * the data window (FxdParams: resolution × points), which only says how
//     much backscatter the instrument recorded;
//   * the fibre itself, which ends at the far-end reflective event.
// Reports must use the second one. When there is no reflective last event the
// length is unknown and no verdict may be given.
import { eventKind } from "./span.mjs";
import { translator } from "./i18n.mjs";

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
export function fiberComputedLoss(model) {
  const end = fiberEndEvent(model);
  if (!end) return { db: null, incomplete: false };
  const events = sortedEvents(model).filter((e) => e.distanceM <= end.distanceM + 1e-6);
  let total = 0;
  let incomplete = false;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event.distanceM > 1) {
      if (event.spliceLossDb == null) incomplete = true;
      else total += Number(event.spliceLossDb) || 0;
    }
    const next = events[i + 1];
    if (!next) continue;
    if (event.slopeDbPerKm == null) {
      if (next.distanceM > event.distanceM) incomplete = true;
      continue;
    }
    const lengthKm = Math.max(0, next.distanceM - event.distanceM) / 1000;
    total += event.slopeDbPerKm * lengthKm;
  }
  return { db: Number(total.toFixed(6)), incomplete };
}

export function fiberComputedLossDb(model) {
  return fiberComputedLoss(model).db;
}

export function instrumentLossDb(model) {
  const value = model?.summary?.instrumentTotalLossDb;
  if (Number.isFinite(value)) return value;
  if (model?.summary?.totalLossSource === "instrument" && Number.isFinite(model.summary.totalLossDb)) {
    return model.summary.totalLossDb;
  }
  return null;
}

// Loss of the far-end reflective event. It is the connector/reflection at the
// fibre end, not fibre attenuation, so whether it belongs in the link budget is
// a site decision: the report asks for it explicitly instead of guessing.
export function endEventLossDb(model) {
  const end = fiberEndEvent(model);
  if (!end || end.spliceLossDb == null) return null;
  const value = Number(end.spliceLossDb);
  return Number.isFinite(value) ? value : null;
}

function endEventLossChoice(value) {
  if (value === true || value === "include") return "include";
  if (value === false || value === "exclude") return "exclude";
  return null;
}

// Both values with their source. "main" is what the primary report column
// shows: the instrument value when the file stores one, otherwise the computed
// one. The other value is printed next to it.
export function fiberLoss(model, opts = {}) {
  const lengthM = fiberLengthM(model);
  const computed = fiberComputedLoss(model);
  const computedDb = computed.db;
  const computedIncomplete = computed.incomplete;
  const endDb = endEventLossDb(model);
  const computedWithoutEndDb =
    computedDb == null ? null : Number((computedDb - (endDb ?? 0)).toFixed(6));
  const instrumentDb = instrumentLossDb(model);
  const choice = endEventLossChoice(opts.endEventLoss);
  const mainDb =
    instrumentDb != null
      ? instrumentDb
      : choice === "exclude"
        ? computedWithoutEndDb
        : computedDb;
  // Two bounds for the verdict: the lower one excludes the far-end event loss,
  // the upper one includes it. They differ only when the far end carries a
  // measurable loss; otherwise both equal the computed total.
  const lowerDb = computedWithoutEndDb;
  const upperDb = computedDb;
  return {
    lengthM,
    endEvent: fiberEndEvent(model),
    computedDb,
    computedIncomplete,
    computedWithoutEndDb,
    endEventLossDb: endDb,
    endEventLossChoice: choice,
    // The file has a non-zero far-end loss, but the report was not told whether
    // to include it. The table still shows both bounds, and the note asks for
    // the setting.
    endEventLossPending: instrumentDb == null && endDb != null && endDb !== 0 && choice == null,
    instrumentDb,
    mainDb,
    lowerDb,
    upperDb,
    mainSource: instrumentDb != null ? "instrument" : "computed",
  };
}

// The verdict uses the two bounds, not the selected total: if even the lower
// bound is above the norm the link fails regardless of the far-end setting; if
// the upper bound fits, it passes. Only when the norm falls between the bounds
// does the far-end loss decide, so the result needs an explicit check.
export function fiberVerdict(model, normPerKm, opts = {}) {
  const t = translator(opts.lang);
  const loss = fiberLoss(model, opts);
  const norm = Number(normPerKm) > 0 ? Number(normPerKm) : null;
  if (norm == null) return { ...loss, normDb: null, verdict: t("report.verdict.noNorm") };
  if (loss.lengthM == null) {
    return {
      ...loss,
      normDb: null,
      verdict: t("report.verdict.check"),
      reason: t("report.reason.noEnd"),
    };
  }
  const normDb = norm * (loss.lengthM / 1000);
  if (loss.lowerDb == null || loss.upperDb == null) {
    return {
      ...loss,
      normDb,
      verdict: t("report.verdict.check"),
      reason: t("report.reason.noBounds"),
    };
  }
  const fmt = (v) => v.toFixed(2);
  if (loss.lowerDb > normDb + 1e-6) {
    return {
      ...loss,
      normDb,
      verdict: t("report.verdict.fail"),
      reason: t("report.reason.lowerAbove", { lower: fmt(loss.lowerDb), norm: fmt(normDb) }),
    };
  }
  if (loss.upperDb <= normDb + 1e-6) {
    return {
      ...loss,
      normDb,
      verdict: t("report.verdict.pass"),
      reason: t("report.reason.upperBelow", { upper: fmt(loss.upperDb), norm: fmt(normDb) }),
    };
  }
  return {
    ...loss,
    normDb,
    verdict: t("report.verdict.check"),
    reason: t("report.reason.between", {
      lower: fmt(loss.lowerDb),
      upper: fmt(loss.upperDb),
      norm: fmt(normDb),
    }),
  };
}
