// Event acceptance thresholds: a splice loss or a reflection stronger than the
// configured limit is flagged. Reflection values in SOR are negative dB.
//
// The table is keyed by wavelength band. `other` covers every wavelength that
// is not close to 1310 or 1550 nm (for example 1625 nm).

export const BAND_TOLERANCE_NM = 50;

export const DEFAULT_THRESHOLDS = Object.freeze({
  "1310": Object.freeze({ spliceDb: 0.2, reflectionDb: -50 }),
  "1550": Object.freeze({ spliceDb: 0.2, reflectionDb: -50 }),
  other: Object.freeze({ spliceDb: 0.2, reflectionDb: -50 }),
});

export const THRESHOLD_BANDS = Object.freeze(["1310", "1550", "other"]);

export function wavelengthBand(wavelengthNm, tolerance = BAND_TOLERANCE_NM) {
  const nm = Number(wavelengthNm);
  if (!Number.isFinite(nm)) return "other";
  if (Math.abs(nm - 1310) <= tolerance) return "1310";
  if (Math.abs(nm - 1550) <= tolerance) return "1550";
  return "other";
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "string" ? Number(value.replace(",", ".")) : Number(value);
  return Number.isFinite(n) ? n : null;
}

// Accepts { enabled, bands: {...} } from the browser or a bare band table.
// Returns null when marking is disabled. Missing values fall back to the
// defaults; an explicitly unreadable value disables that single check.
export function normalizeThresholds(input) {
  if (!input || typeof input !== "object") return null;
  if (input.enabled === false) return null;
  const source = input.bands && typeof input.bands === "object" ? input.bands : input;
  const out = {};
  for (const band of THRESHOLD_BANDS) {
    const raw = source[band] && typeof source[band] === "object" ? source[band] : {};
    const spliceDb = numberOrNull(raw.spliceDb);
    const reflectionDb = numberOrNull(raw.reflectionDb);
    out[band] = {
      spliceDb: raw.spliceDb === undefined ? DEFAULT_THRESHOLDS[band].spliceDb : spliceDb,
      reflectionDb: raw.reflectionDb === undefined ? DEFAULT_THRESHOLDS[band].reflectionDb : reflectionDb,
    };
  }
  return out;
}

export function limitsForWavelength(wavelengthNm, thresholds) {
  if (!thresholds) return null;
  return thresholds[wavelengthBand(wavelengthNm)] ?? thresholds.other ?? null;
}

// Returns the exceeded checks for one event: "splice" and/or "reflection".
// A reflection is worse when it is less negative, so the comparison is `>`:
// -40 dB exceeds a -50 dB limit, -60 dB does not.
export function eventExceedances(event, limits) {
  if (!event || !limits) return [];
  const reasons = [];
  const loss = numberOrNull(event.spliceLossDb);
  const reflection = numberOrNull(event.reflectionLossDb);
  if (limits.spliceDb != null && loss != null && loss > limits.spliceDb) reasons.push("splice");
  if (limits.reflectionDb != null && reflection != null && reflection > limits.reflectionDb) {
    reasons.push("reflection");
  }
  return reasons;
}

export function thresholdExceedances(events, limits) {
  const out = [];
  for (const event of events ?? []) {
    const reasons = eventExceedances(event, limits);
    if (reasons.length) out.push({ event, reasons });
  }
  return out;
}
