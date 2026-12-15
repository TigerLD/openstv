// Automatic event detection for a reflectogram.
//
// The trace is the array the viewer draws: a level in dB that is high where the
// backscatter is strong and drops to the noise floor after the far end. The
// detector works in three passes, the same way an operator reads a trace:
//
//   1. find the noise floor and the part of the trace that carries signal;
//   2. compare the level before and after every point to find loss steps;
//   3. look for narrow peaks that rise above the wide trend of the trace.
//
// Thresholds are the ones used by an open OTDR analyser (pon-otdr-analyzer):
// a loss step is reported from 0.05 dB once it is 6 sigma significant, a
// reflection from 1.5 dB above the surrounding trend, and the signal must clear
// the noise floor by 6 dB. An apparent gain (a level rise) is never reported as
// a loss. The FOA OTDR guide describes the same reading order. Only the ideas
// are reused; the implementation and the code below are local.
import { relayoutEvents } from "./events.mjs";

export const DEFAULT_DETECTION = Object.freeze({
  minLossDb: 0.05,
  minReflectionDb: 1.5,
  noiseMarginDb: 6,
  stepSigma: 6,
  smoothWindow: 5,
  stepWindow: 17,
  peakWindow: 7,
  minSpacingM: 1,
  noiseSigmaFloorDb: 0.003,
  noiseFloorSigmaDb: 0.3,
  noiseFloorDropDb: 3,
});

function option(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

// Unknown or out-of-range values fall back to the defaults; the GUI and the CLI
// can pass a partial object. Window sizes are forced to an odd number so the
// median has a centre point.
export function normalizeDetectionOptions(input) {
  const o = input && typeof input === "object" ? input : {};
  return {
    minLossDb: option(o.minLossDb, DEFAULT_DETECTION.minLossDb, 0.001, 10),
    minReflectionDb: option(o.minReflectionDb, DEFAULT_DETECTION.minReflectionDb, 0.1, 40),
    noiseMarginDb: option(o.noiseMarginDb, DEFAULT_DETECTION.noiseMarginDb, 0.5, 40),
    stepSigma: option(o.stepSigma, DEFAULT_DETECTION.stepSigma, 1, 50),
    smoothWindow: Math.round(option(o.smoothWindow, DEFAULT_DETECTION.smoothWindow, 3, 31)) | 1,
    stepWindow: Math.round(option(o.stepWindow, DEFAULT_DETECTION.stepWindow, 5, 101)) | 1,
    peakWindow: Math.round(option(o.peakWindow, DEFAULT_DETECTION.peakWindow, 1, 31)),
    minSpacingM: option(o.minSpacingM, DEFAULT_DETECTION.minSpacingM, 0, 1e6),
    noiseSigmaFloorDb: option(o.noiseSigmaFloorDb, DEFAULT_DETECTION.noiseSigmaFloorDb, 0.0001, 1),
    noiseFloorSigmaDb: option(o.noiseFloorSigmaDb, DEFAULT_DETECTION.noiseFloorSigmaDb, 0.01, 10),
    noiseFloorDropDb: option(o.noiseFloorDropDb, DEFAULT_DETECTION.noiseFloorDropDb, 0.5, 40),
  };
}

// Insertion sort is faster than Array#sort for the tiny windows used here and
// leaves the caller's array untouched.
function medianInPlace(values, count) {
  for (let i = 1; i < count; i++) {
    const v = values[i];
    let j = i - 1;
    while (j >= 0 && values[j] > v) {
      values[j + 1] = values[j];
      j--;
    }
    values[j + 1] = v;
  }
  if (count === 0) return NaN;
  return count & 1 ? values[(count - 1) >> 1] : (values[count / 2 - 1] + values[count / 2]) / 2;
}

function medianRange(src, from, to, buffer) {
  const count = to - from;
  if (count <= 0) return NaN;
  if (count === 1) return src[from];
  const values = buffer ?? new Float64Array(count);
  for (let i = 0; i < count; i++) values[i] = src[from + i];
  return medianInPlace(values, count);
}

function medianFilter(src, window) {
  const n = src.length;
  const half = (window - 1) >> 1;
  const out = new Float64Array(n);
  const buffer = new Float64Array(window);
  for (let i = 0; i < n; i++) {
    out[i] = medianRange(src, Math.max(0, i - half), Math.min(n, i + half + 1), buffer);
  }
  return out;
}

function minRange(src, from, to) {
  let min = Infinity;
  for (let i = from; i < to; i++) if (src[i] < min) min = src[i];
  return min;
}

// Median absolute deviation: robust against a few events and the steep end of
// the trace, unlike a plain standard deviation.
function robustSigma(src, from, to) {
  const count = to - from;
  const values = new Float64Array(count);
  for (let i = 0; i < count; i++) values[i] = src[from + i];
  const median = medianInPlace(values, count);
  for (let i = 0; i < count; i++) values[i] = Math.abs(src[from + i] - median);
  return 1.4826 * medianInPlace(values, count);
}

// Least-squares slope of a span in dB/km, reported as a positive loss.
function spanSlopeLoss(y, from, to, resolutionM) {
  const count = to - from + 1;
  if (count < 4) return 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = from; i <= to; i++) {
    const x = (i * resolutionM) / 1000;
    const v = y[i];
    sx += x;
    sy += v;
    sxx += x * x;
    sxy += x * v;
  }
  const den = count * sxx - sx * sx;
  if (!(Math.abs(den) > 1e-12)) return 0;
  const slope = (count * sxy - sx * sy) / den;
  return slope < 0 ? -slope : 0;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Detect splices, reflections and the far end on a reflectogram.
 *
 * @param {{trace: Float64Array|number[], resolutionM: number, rangeM?: number}} model
 * @param {object} [options] thresholds, see DEFAULT_DETECTION
 * @returns {Array<{distanceM: number, spliceLossDb: number, reflectionLossDb: number,
 *   slopeDbPerKm: number, type: "loss"|"reflection"}>}
 */
export function detectEvents(model, options = {}) {
  const opts = normalizeDetectionOptions(options);
  const source = model?.trace;
  const resolutionM = Number(model?.resolutionM);
  if (!source || source.length < 8 || !(resolutionM > 0)) return [];
  const n = source.length;
  const rangeM = Number(model?.rangeM) > 0 ? Number(model.rangeM) : n * resolutionM;

  // A trace normally falls towards the noise floor. If a vendor stores it the
  // other way round, flip it once so the rest of the detector has one convention.
  const edge = Math.max(4, Math.floor(n * 0.05));
  const head = medianRange(source, 0, Math.min(edge, n), new Float64Array(edge));
  const tail = medianRange(source, Math.max(0, n - edge), n, new Float64Array(edge));
  let y = source;
  if (head < tail) {
    y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = -source[i];
  }

  const base = medianFilter(y, opts.smoothWindow);
  const headLevel = medianRange(y, 0, Math.min(edge, n), new Float64Array(edge));
  // The far end is only a noise floor when the trace really settles on a quiet
  // level for a run of samples. The lowest samples are used rather than the
  // tail alone: a record can end well after the fibre does, and its tail then
  // still carries backscatter. A single downward spike is ignored because the
  // floor is the median of the samples near the minimum.
  const low = minRange(base, 0, n);
  const noiseBand = low + opts.noiseFloorSigmaDb;
  const quiet = [];
  for (let i = 0; i < n; i++) if (base[i] <= noiseBand) quiet.push(base[i]);
  const quietEnough = quiet.length >= Math.max(10, Math.floor(n * 0.001));
  const floor = quietEnough ? medianInPlace(Float64Array.from(quiet), quiet.length) : low;
  const hasNoiseFloor = quietEnough && headLevel - floor > opts.noiseFloorDropDb;
  // A trace that still carries signal at the last point has no visible noise
  // floor. The margin then has to stay below the signal itself, otherwise every
  // point would be mistaken for noise.
  const margin = hasNoiseFloor
    ? opts.noiseMarginDb
    : Math.min(opts.noiseMarginDb, Math.max(0.05, (headLevel - floor) / 2));

  // A trace without a visible noise floor is signal up to the last recorded
  // sample: the fibre continues past the range, so the last point is the end of
  // the record. With a noise floor the end is the last sample above it. A flat
  // trace that sits at the zero level is noise, not a fibre without events.
  const flatTrace = !hasNoiseFloor && headLevel - floor < opts.noiseFloorDropDb;
  if (flatTrace && headLevel < opts.noiseMarginDb) return [];
  const limit = floor + margin;
  let first = -1;
  let last = -1;
  if (flatTrace) {
    first = 0;
    last = n - 1;
  } else {
    for (let i = 0; i < n; i++) {
      if (base[i] > limit) {
        if (first < 0) first = i;
        last = i;
      }
    }
    if (first < 0) return [];
    if (!hasNoiseFloor) last = n - 1;
  }
  const half = (opts.stepWindow - 1) >> 1;
  if (last - first < half * 2) return [];

  // Noise of a median difference. The end-of-fibre drop is a short feature, so
  // the median absolute deviation stays a noise estimate.
  const diffs = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) diffs[i] = base[i] - base[i + 1];
  const stepNoise = Math.max(opts.noiseSigmaFloorDb, robustSigma(diffs, 0, n - 1));
  const stepError = (stepNoise * Math.SQRT2) / Math.sqrt(half);

  // A reflection is a narrow local maximum above the slow trend of the trace.
  // The trend is a wide median filter: it follows the slope and the splice steps
  // but ignores a peak a few samples wide. A peak next to the noise floor is the
  // end-of-fibre drop, not a reflection, unless it is the last signal sample.
  const peakHalf = opts.peakWindow;
  const peakBase = medianFilter(y, Math.max(15, (peakHalf * 2 + 1) | 1));
  const peaks = [];
  const rightBuffer = new Float64Array(peakHalf);
  for (let i = 0; i <= last; i++) {
    if (i > first && y[i] < y[i - 1]) continue;
    if (i < last && y[i] < y[i + 1]) continue;
    if (i + peakHalf <= last) {
      const right = medianRange(y, i + 1, i + peakHalf + 1, rightBuffer);
      if (right <= limit) continue;
    }
    const height = y[i] - peakBase[i];
    if (height < opts.minReflectionDb) continue;
    peaks.push({ index: i, reflectionDb: height });
  }
  peaks.sort((a, b) => a.index - b.index);
  const reflections = [];
  for (const peak of peaks) {
    const previous = reflections[reflections.length - 1];
    if (previous && peak.index - previous.index <= peakHalf) {
      if (peak.reflectionDb > previous.reflectionDb) reflections[reflections.length - 1] = peak;
    } else {
      reflections.push(peak);
    }
  }

  // A step detector compares a window on each side of a point. A reflection is
  // much taller than the spans around it, so it would look like a huge loss just
  // after the peak. Mask the peak and handle its loss separately: connectors are
  // often both reflective and lossy, and their loss is the level difference
  // between the spans outside the peak.
  const blocked = new Uint8Array(n);
  for (const peak of reflections) {
    const from = Math.max(0, peak.index - peakHalf - half);
    const to = Math.min(n, peak.index + peakHalf + half + 1);
    for (let i = from; i < to; i++) blocked[i] = 1;
  }

  const stepBuffer = new Float64Array(half);
  const stepCandidates = [];
  // Stop well before the end: the steep drop into the noise floor is the far
  // end, not a splice.
  const stepLimit = last - half * 4;
  for (let i = first + half; i <= stepLimit; i++) {
    if (blocked[i]) continue;
    const before = medianRange(base, i - half, i, stepBuffer);
    const after = medianRange(base, i, i + half, stepBuffer);
    const loss = before - after;
    if (loss < opts.minLossDb) continue;
    if (loss / stepError < opts.stepSigma) continue;
    stepCandidates.push({ index: i, lossDb: loss });
  }

  // Every point of a step is a candidate because the window overlaps it. Keep
  // the strongest one in a run, then move it to the steepest sample and measure
  // the loss again at that exact boundary.
  stepCandidates.sort((a, b) => a.index - b.index);
  const steps = [];
  for (const candidate of stepCandidates) {
    const previous = steps[steps.length - 1];
    if (previous && candidate.index - previous.index <= half) {
      if (candidate.lossDb > previous.lossDb) steps[steps.length - 1] = candidate;
    } else {
      steps.push(candidate);
    }
  }
  const measuredSteps = [];
  for (const step of steps) {
    const from = Math.max(0, step.index - half);
    const to = Math.min(n - 2, last - half * 4, step.index + half);
    let best = step.index;
    let bestDiff = -Infinity;
    for (let i = from; i <= to; i++) {
      if (diffs[i] > bestDiff) {
        bestDiff = diffs[i];
        best = i;
      }
    }
    const before = medianRange(base, Math.max(0, best - half), best, stepBuffer);
    const after = medianRange(base, best + 1, Math.min(n, best + half + 1), stepBuffer);
    const lossDb = before - after;
    if (lossDb < opts.minLossDb) continue;
    measuredSteps.push({ index: best, lossDb });
  }
  steps.length = 0;
  steps.push(...measuredSteps);

  const reflectionLoss = (peak) => {
    // The far-end reflection marks the edge of the fibre, not a connector: the
    // "loss" after it would be the noise floor.
    if (peak.index <= peakHalf || peak.index >= last - peakHalf) return 0;
    const beforeTo = peak.index - peakHalf;
    const beforeFrom = Math.max(0, beforeTo - half);
    const afterFrom = peak.index + peakHalf + 1;
    const afterTo = Math.min(n, afterFrom + half);
    if (beforeTo - beforeFrom < 2 || afterTo - afterFrom < 2) return 0;
    return (
      medianRange(base, beforeFrom, beforeTo, stepBuffer) -
      medianRange(base, afterFrom, afterTo, stepBuffer)
    );
  };

  const events = reflections.map((peak) => ({
    index: peak.index,
    lossDb: reflectionLoss(peak),
    reflectionDb: peak.reflectionDb,
    end: false,
  }));
  for (const step of steps) {
    events.push({ index: step.index, lossDb: step.lossDb, reflectionDb: 0, end: false });
  }

  events.sort((a, b) => a.index - b.index);
  const spacing = Math.max(1, Math.round(opts.minSpacingM / resolutionM));
  const merged = [];
  for (const event of events) {
    const previous = merged[merged.length - 1];
    if (previous && event.index - previous.index < spacing) {
      if (event.reflectionDb > previous.reflectionDb) {
        event.lossDb = Math.max(event.lossDb, previous.lossDb);
        merged[merged.length - 1] = event;
      } else {
        previous.lossDb = Math.max(previous.lossDb, event.lossDb);
      }
    } else {
      merged.push(event);
    }
  }

  // The far end is the last sample that still carries signal. When a reflection
  // sits there it becomes the end event; otherwise a plain marker marks the edge.
  // A reflection at the very end is what the SOR consumers expect: the fibre
  // length is only known when the end event has a negative reflection loss.
  const atEnd = merged.find((event) => Math.abs(event.index - last) <= peakHalf);
  if (atEnd) atEnd.end = true;
  else merged.push({ index: last, lossDb: 0, reflectionDb: 0, end: true });

  for (let i = 0; i < merged.length; i++) {
    const event = merged[i];
    const next = merged[i + 1];
    const from = Math.min(n - 1, event.index + half);
    const to = next ? Math.max(from, next.index - half) : Math.max(from, last);
    event.slopeDbPerKm = next ? spanSlopeLoss(base, from, to, resolutionM) : 0;
  }

  return merged.map((event) => {
    const spliceLossDb = event.lossDb >= opts.minLossDb ? round3(event.lossDb) : 0;
    // SOR stores a reflection as a negative dB value. The peak height is an
    // estimate of the reflection, not the instrument's ORL, so it is recorded
    // as a negative value of the same magnitude. An end without a measurable
    // peak gets the common -45 dB marker, otherwise SOR readers treat it as a
    // loss and the fibre length stays undefined.
    let reflectionLossDb =
      event.reflectionDb >= opts.minReflectionDb ? -round3(event.reflectionDb) : 0;
    if (event.end && reflectionLossDb === 0) reflectionLossDb = -45;
    return {
      distanceM: Math.min(rangeM, Math.max(0, event.index * resolutionM)),
      spliceLossDb,
      reflectionLossDb,
      slopeDbPerKm: round3(event.slopeDbPerKm),
      type: reflectionLossDb < 0 ? "reflection" : "loss",
    };
  });
}

// Convert detected events into the KeyEvents shape used by writer.mjs.
export function toSorEvents(detected, { toRaw, toDb1000, rangeRaw }) {
  const events = detected.map((event, index) => ({
    number: index + 1,
    distanceRaw: Math.min(rangeRaw, Math.max(0, toRaw(event.distanceM))),
    slopeDbPerKm: toDb1000(event.slopeDbPerKm ?? 0),
    spliceLossDb: toDb1000(event.spliceLossDb ?? 0),
    reflectionLossDb: toDb1000(event.reflectionLossDb ?? 0),
    typeRaw: (event.reflectionLossDb ?? 0) < 0 ? "1FFFFFLS" : "0FFFFFLS",
    comment: "",
    endOfPreviousRaw: 0,
    startOfCurrentRaw: 0,
    endOfCurrentRaw: 0,
    startOfNextRaw: 0,
    peakRaw: 0,
  }));
  return relayoutEvents(events, rangeRaw);
}
