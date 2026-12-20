// Event table editing for the GUI: keeps event boundaries meaningful and
// never silently rewrites instrument summary values.
import { SorError } from "./errors.mjs";
import { translator } from "./i18n.mjs";

const GEOMETRY_KEYS = ["endOfPreviousRaw", "startOfCurrentRaw", "endOfCurrentRaw", "startOfNextRaw", "peakRaw"];

// Boundaries are the midpoints between neighbouring event peaks; the first
// event starts at the trace origin, the last one ends at the end of the window.
// The neighbouring links are filled after every event got its own start/end,
// so endOfPreviousRaw is literally the previous event's end and startOfNextRaw
// is the next event's start.
export function relayoutEvents(events, rangeRaw) {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const peak = ev.distanceRaw;
    const prevPeak = i > 0 ? events[i - 1].distanceRaw : 0;
    const nextPeak = i < events.length - 1 ? events[i + 1].distanceRaw : Math.max(rangeRaw, peak);
    ev.startOfCurrentRaw = i === 0 ? 0 : Math.round((prevPeak + peak) / 2);
    ev.endOfCurrentRaw = i === events.length - 1 ? nextPeak : Math.round((peak + nextPeak) / 2);
    ev.peakRaw = peak;
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    ev.endOfPreviousRaw = i === 0 ? 0 : events[i - 1].endOfCurrentRaw;
    ev.startOfNextRaw = i === events.length - 1 ? ev.endOfCurrentRaw : events[i + 1].startOfCurrentRaw;
  }
  return events;
}

export function sortAndNumber(events) {
  events.sort((a, b) => a.distanceRaw - b.distanceRaw);
  events.forEach((e, i) => {
    e.number = i + 1;
  });
  return events;
}

function toRawChecked(distanceM, toRaw, rangeRaw, t) {
  const meters = Number(distanceM);
  if (!Number.isFinite(meters) || meters < 0) throw new SorError(t("api.event.distance"));
  const raw = toRaw(meters);
  if (raw > rangeRaw) throw new SorError(t("api.event.range"));
  return raw;
}

// SOR stores losses and slopes as i16 thousandths of a dB, so ±32.767 dB
// (±32.767 dB/km for a slope). Reflection is i32. A value outside the range
// used to reach the Buffer writer and surfaced as a bare Node RangeError.
export const EVENT_DB_LIMITS = Object.freeze({
  spliceLossDb: Object.freeze({ min: -32.768, max: 32.767 }),
  slopeDbPerKm: Object.freeze({ min: -32.768, max: 32.767 }),
  reflectionLossDb: Object.freeze({ min: -2147483.648, max: 2147483.647 }),
});

function checkEventDb(key, value, t) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new SorError(t("api.event.lossNumber"));
  const limit = EVENT_DB_LIMITS[key];
  if (number < limit.min || number > limit.max) {
    throw new SorError(
      t("api.event.outOfRange", {
        field: `${t(`api.event.field.${key}`)} (${key})`,
        value: number,
        min: limit.min,
        max: limit.max,
      }),
    );
  }
  return Math.round(number * 1000);
}

function applyFields(ev, payload, toDb1000, t) {
  for (const key of ["spliceLossDb", "reflectionLossDb", "slopeDbPerKm"]) {
    if (payload[key] === undefined) continue;
    ev[key] = checkEventDb(key, payload[key], t);
  }
  if (payload.comment !== undefined) ev.comment = String(payload.comment ?? "");
  if (payload.type === "reflection") ev.typeRaw = "1FFFFFLS";
  else if (payload.type === "loss") ev.typeRaw = "0FFFFFLS";
}

export function addEvent(events, payload, { toRaw, rangeRaw, lang = "ru" }) {
  const t = translator(lang);
  const raw = toRawChecked(payload.distanceM, toRaw, rangeRaw, t);
  const refl = payload.reflectionLossDb === undefined ? 0 : payload.reflectionLossDb;
  events.push({
    number: events.length + 1,
    distanceRaw: raw,
    slopeDbPerKm: checkEventDb("slopeDbPerKm", payload.slopeDbPerKm ?? 0, t),
    spliceLossDb: checkEventDb("spliceLossDb", payload.spliceLossDb ?? 0, t),
    reflectionLossDb: checkEventDb("reflectionLossDb", refl, t),
    typeRaw: payload.type === "reflection" || refl < 0 ? "1FFFFFLS" : "0FFFFFLS",
    comment: String(payload.comment ?? ""),
    endOfPreviousRaw: 0,
    startOfCurrentRaw: 0,
    endOfCurrentRaw: raw,
    startOfNextRaw: raw,
    peakRaw: raw,
  });
  return { events, geometryChanged: true };
}

export function deleteEvent(events, index, lang = "ru") {
  const next = events.filter((e) => e.number !== Number(index));
  if (next.length === events.length) throw new SorError(translator(lang)("api.event.notFound", { n: index }));
  return { events: next, geometryChanged: true };
}

export function updateEvent(events, index, payload, { toRaw, rangeRaw, toDb1000, lang = "ru" }) {
  const t = translator(lang);
  const ev = events.find((e) => e.number === Number(index));
  if (!ev) throw new SorError(t("api.event.notFound", { n: index }));
  let geometryChanged = false;
  if (payload.distanceM !== undefined) {
    ev.distanceRaw = toRawChecked(payload.distanceM, toRaw, rangeRaw, t);
    geometryChanged = true;
  }
  applyFields(ev, payload, toDb1000, t);
  return { events, geometryChanged };
}

// The instrument's total loss / ORL stay exactly as written. Only the loss
// window is clipped when it no longer covers the edited event list, and the
// returned flag tells the caller that the values still belong to the
// instrument, not to the edited events.
export function refreshSummary(summary, events) {
  if (!summary || events.length === 0) {
    return { summary, adjusted: false };
  }
  const first = events[0].distanceRaw;
  const last = events[events.length - 1].distanceRaw;
  const next = { ...summary };
  let adjusted = false;
  if (typeof next.lossStartRaw === "number" && next.lossStartRaw > first) {
    next.lossStartRaw = first;
    adjusted = true;
  }
  if (typeof next.lossEndRaw === "number" && next.lossEndRaw < last) {
    next.lossEndRaw = last;
    adjusted = true;
  }
  return { summary: next, adjusted };
}

export { GEOMETRY_KEYS };
