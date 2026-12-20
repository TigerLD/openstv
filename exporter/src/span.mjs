// Event lookup for the GPON span report. A condition is either an event number
// or an object { number, type, distanceM, toleranceM, fromM, toM }. Conditions
// are matched against the events sorted by distance; the first match wins.
import { translator } from "./i18n.mjs";

export function eventKind(event) {
  const first = String(event?.typeRaw ?? "")[0];
  if (first === "0") return "loss";
  if (first === "1") return "reflection";
  if (first === "2") return "multi";
  return "unknown";
}

function asNumber(value) {
  if (value === "" || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function findEventByCondition(events, condition) {
  if (condition == null) return null;
  const sorted = events.slice().sort((a, b) => a.distanceM - b.distanceM);

  if (typeof condition === "number" || typeof condition === "string") {
    const n = asNumber(condition);
    return n == null ? null : sorted.find((e) => e.number === n) ?? null;
  }
  if (typeof condition !== "object") return null;

  const number = asNumber(condition.number);
  if (number != null) return sorted.find((e) => e.number === number) ?? null;

  let candidates = sorted;
  if (condition.type) {
    const type = String(condition.type).toLowerCase();
    candidates = candidates.filter((e) => eventKind(e) === type);
  }

  const from = asNumber(condition.fromM);
  const to = asNumber(condition.toM);
  if (from != null || to != null) {
    const lo = from ?? -Infinity;
    const hi = to ?? Infinity;
    candidates = candidates.filter((e) => e.distanceM >= lo && e.distanceM <= hi);
  }

  const distance = asNumber(condition.distanceM);
  if (distance != null) {
    const tolerance = asNumber(condition.toleranceM) ?? 10;
    let best = null;
    for (const event of candidates) {
      const delta = Math.abs(event.distanceM - distance);
      if (delta <= tolerance && (!best || delta < best.delta)) best = { event, delta };
    }
    return best?.event ?? null;
  }

  return candidates[0] ?? null;
}

export function eventConditionLabel(condition, lang = "ru") {
  const t = translator(lang);
  if (typeof condition === "number" || typeof condition === "string") {
    return t("report.condition.event", { n: condition });
  }
  if (!condition || typeof condition !== "object") return t("report.condition.any");
  const number = asNumber(condition.number);
  if (number != null) return t("report.condition.event", { n: number });
  const parts = [];
  if (condition.type) {
    // Conditions name one of the event kinds ("loss", "reflection", "multi").
    // Translate the kind and keep an unknown value as written.
    const kind = String(condition.type).toLowerCase();
    const key = `report.condition.kind.${kind}`;
    const label = t(key);
    parts.push(t("report.condition.type", { type: label === key ? condition.type : label }));
  }
  const distance = asNumber(condition.distanceM);
  if (distance != null) parts.push(t("report.condition.distance", { km: (distance / 1000).toFixed(3) }));
  const from = asNumber(condition.fromM);
  const to = asNumber(condition.toM);
  if (from != null || to != null) {
    parts.push(
      t("report.condition.range", {
        from: from == null ? "0" : (from / 1000).toFixed(3),
        to: to == null ? "…" : (to / 1000).toFixed(3),
      })
    );
  }
  return parts.length ? parts.join(", ") : t("report.condition.any");
}

// Loss between two events: splice loss of every event after A up to B plus the
// fibre attenuation of each span in between. The slope belongs to the span
// AFTER the event, so a span uses the previous event's slope; an undefined
// slope (32700 in the file) adds nothing but makes the sum incomplete.
export function spanLossDb(model, eventA, eventB) {
  const events = model.events.slice().sort((a, b) => a.distanceM - b.distanceM);
  const indexA = events.indexOf(eventA);
  const indexB = events.indexOf(eventB);
  if (indexA < 0 || indexB < 0) {
    return { db: null, incomplete: false, reasons: [{ kind: "missing" }] };
  }
  if (indexB <= indexA) {
    return { db: null, incomplete: false, reasons: [{ kind: "order" }] };
  }
  let total = 0;
  const reasons = [];
  for (let i = indexA + 1; i <= indexB; i++) {
    const event = events[i];
    const previous = events[i - 1];
    if (event.spliceLossDb == null) {
      reasons.push({ kind: "event", index: Number.isFinite(event.number) ? event.number : i + 1 });
    } else {
      total += Number(event.spliceLossDb) || 0;
    }
    if (previous.slopeDbPerKm == null) {
      reasons.push({ kind: "slope", index: Number.isFinite(previous.number) ? previous.number : i });
      continue;
    }
    const lengthKm = Math.max(0, event.distanceM - previous.distanceM) / 1000;
    total += previous.slopeDbPerKm * lengthKm;
  }
  return { db: total, incomplete: reasons.length > 0, reasons };
}
