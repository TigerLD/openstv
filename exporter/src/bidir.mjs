// Automatic pairing of forward and reverse traces.
//
// A reverse trace is the same fibre measured from the other end: the same
// cable and fibre identifiers, the same wavelength and about the same length.
// Only those facts are used; no norms or guessed limits are introduced.
import { translator } from "./i18n.mjs";

export const BACK_MIN_SCORE = 40;

function text(value) {
  return String(value ?? "").trim();
}

function sameText(a, b) {
  const left = text(a).toLowerCase();
  const right = text(b).toLowerCase();
  return left !== "" && left === right;
}

function pulseSet(list) {
  return new Set((Array.isArray(list) ? list : []).map((v) => Math.round(Number(v))).filter((v) => v > 0));
}

/**
 * Compare one candidate with the forward trace.
 * @returns {{score:number, reasons:string[]}}
 */
export function scoreBackCandidate(front, back, lang = "ru") {
  const t = translator(lang);
  const reasons = [];
  let score = 0;

  if (sameText(front?.cableId, back?.cableId)) {
    score += 40;
    reasons.push(t("ui.bidir.sameCable"));
  } else if (text(front?.cableId) && text(back?.cableId)) {
    // Two known but different cable identifiers are a strong mismatch.
    score -= 60;
  }
  if (sameText(front?.fiberId, back?.fiberId)) {
    score += 40;
    reasons.push(t("ui.bidir.sameFiber"));
  } else if (text(front?.fiberId) && text(back?.fiberId)) {
    score -= 60;
  }

  const waveA = Number(front?.wavelengthNm);
  const waveB = Number(back?.wavelengthNm);
  if (isFinite(waveA) && isFinite(waveB) && waveA > 0 && waveB > 0 && Math.abs(waveA - waveB) <= 2) {
    score += 15;
    reasons.push(t("ui.bidir.sameWavelength"));
  }

  const rangeA = Number(front?.rangeM);
  const rangeB = Number(back?.rangeM);
  if (isFinite(rangeA) && isFinite(rangeB) && rangeA > 0 && rangeB > 0) {
    const rel = Math.abs(rangeA - rangeB) / Math.max(rangeA, rangeB);
    if (rel <= 0.005) {
      score += 25;
      reasons.push(t("ui.bidir.sameLength"));
    } else if (rel <= 0.02) {
      score += 15;
      reasons.push(t("ui.bidir.closeLength"));
    } else if (rel > 0.1) {
      score -= 20;
    }
  }

  const pulsesA = pulseSet(front?.pulseNs);
  const pulsesB = pulseSet(back?.pulseNs);
  if ([...pulsesA].some((p) => pulsesB.has(p))) {
    score += 5;
    reasons.push(t("ui.bidir.samePulse"));
  }

  const tsA = Number(front?.timestamp);
  const tsB = Number(back?.timestamp);
  if (isFinite(tsA) && isFinite(tsB) && tsA > 0 && tsB > 0 && Math.abs(tsA - tsB) <= 7 * 86400) {
    score += 5;
    reasons.push(t("ui.bidir.closeDate"));
  }

  return { score, reasons };
}

/**
 * Rank candidates highest score first; the forward trace itself is skipped.
 * @returns {Array<object & {score:number, reasons:string[]}>}
 */
export function rankBackCandidates(front, candidates, { minScore = BACK_MIN_SCORE, limit = 5, lang = "ru" } = {}) {
  const frontPath = text(front?.path);
  const ranked = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const path = text(candidate?.path);
    if (!path || path === frontPath) continue;
    // Auto-pairing never relies on length alone: at least the cable or the
    // fibre identifier must match, otherwise the user chooses the file.
    if (!sameText(front?.cableId, candidate?.cableId) && !sameText(front?.fiberId, candidate?.fiberId)) {
      continue;
    }
    const { score, reasons } = scoreBackCandidate(front, candidate, lang);
    if (score < minScore) continue;
    ranked.push({ ...candidate, score, reasons });
  }
  ranked.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return ranked.slice(0, limit);
}
