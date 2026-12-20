// Automatic event detection for a reflectogram.
//
// The trace is the array the viewer draws: a level in dB that is high where the
// backscatter is strong and drops to the noise floor after the far end. The
// detector reads the trace the way an operator does:
//
//   1. estimate the noise floor and the part of the record that carries signal;
//   2. find the far end: the last event after which the level never comes back;
//   3. inside the signal, compare the level before and after every point to find
//      loss steps and look for narrow peaks that rise above the wide trend.
//
// A record that still carries signal at its last sample is truncated: the fibre
// continues past the data window, so no far-end event is invented and the length
// stays unknown.
//
// Thresholds follow an open OTDR analyser (pon-otdr-analyzer): a loss step is
// reported from 0.05 dB once it is 6 sigma significant, a reflection from 1.5 dB
// above the surrounding trend, and the signal must clear the noise floor by
// 6 dB. An apparent gain (a level rise) is never reported as a loss. The FOA
// OTDR guide describes the same reading order. Only the ideas are reused; the
// implementation and the code below are local.
//
// Reflection loss: an OTDR trace only gives the height of a reflection peak over
// the backscatter, not the instrument's reflection loss (ORL). The height depends
// on the pulse, the receiver and often saturates on strong Fresnel peaks, so the
// detector stores `reflectionHeightDb` and leaves `reflectionLossDb` empty
// (null): it must not be compared with instrument thresholds. The one exception
// is the far-end marker, written as -45 dB, the usual SOR convention for
// "reflective end, loss not measured"; `reflectionPlaceholder` says so.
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
  // The level must not come back after the far end: an event is the end when it
  // is reflective or drops the level by this much.
  terminalDropDb: 1,
  // A peak/step shorter than this many samples is a noise spike, not an event.
  minEventSamples: 2,
  // Physically meaningless spans are dropped instead of producing a SOR field
  // that cannot be written (the SOR slope is an i16 in 0.001 dB/km).
  maxSlopeDbPerKm: 10,
  // A SOR file cannot reasonably hold more; the GUI and the CLI can raise it.
  maxEvents: 100,
  // Weak steps below this are measurement noise on a real trace and are not
  // reported as events; the review's own figures show ±0.1 dB of jitter.
  reportLossDb: 0.15,
  // The launch pulse at the very start of the trace is not a splice. A peak or
  // step within this distance of the instrument is ignored.
  launchGuardM: 40,
});

// Short, stable description of the detection settings stored in the trace
// remark, so a reader can reproduce how the event table was produced.
export function detectionSummary(input = {}) {
  const o = normalizeDetectionOptions(input);
  return [
    `minLossAccept=${o.minLossDb}`,
    `minReflection=${o.minReflectionDb}`,
    `noiseMargin=${o.noiseMarginDb}`,
    `stepSigma=${o.stepSigma}`,
    `reportLoss=${o.reportLossDb}`,
    `maxEvents=${o.maxEvents}`,
  ].join(", ");
}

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
    terminalDropDb: option(o.terminalDropDb, DEFAULT_DETECTION.terminalDropDb, 0.1, 40),
    minEventSamples: Math.round(
      option(o.minEventSamples, DEFAULT_DETECTION.minEventSamples, 1, 101)
    ),
    maxSlopeDbPerKm: option(o.maxSlopeDbPerKm, DEFAULT_DETECTION.maxSlopeDbPerKm, 0.1, 32767),
    maxEvents: Math.round(option(o.maxEvents, DEFAULT_DETECTION.maxEvents, 1, 100000)),
    reportLossDb: option(o.reportLossDb, DEFAULT_DETECTION.reportLossDb, 0.001, 10),
    launchGuardM: option(o.launchGuardM, DEFAULT_DETECTION.launchGuardM, 0, 5000),
  };
}

// Small median: insertion sort on a window of at most a few dozen values.
function medianSmall(values, count) {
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

// Large median/MAD: the native numeric sort of a typed array, not an insertion
// sort. The review measured an insertion sort over a whole trace at seconds.
function medianLarge(values) {
  if (values.length === 0) return NaN;
  values.sort();
  return values.length & 1
    ? values[(values.length - 1) >> 1]
    : (values[values.length / 2 - 1] + values[values.length / 2]) / 2;
}

function medianRange(src, from, to, buffer) {
  const count = to - from;
  if (count <= 0) return NaN;
  if (count === 1) return src[from];
  const values = buffer ?? new Float64Array(count);
  for (let i = 0; i < count; i++) values[i] = src[from + i];
  return medianSmall(values, count);
}

// Level of the quiet tail. A coarse histogram mode is stable against the
// occasional noise spike, unlike the minimum or a plain median. A "no data"
// sentinel is often the lowest value: it is used as the floor only when it is
// the majority (the file stores the floor itself as no data, as some cross-*
// fixtures do); a sentinel far below the noise is skipped instead.
function robustLevel(src, from, to, masked) {
  const count = to - from;
  if (count <= 0) return NaN;
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = from; i < to; i++) {
    if (masked && masked[i]) continue;
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    total++;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (total === 0) return NaN;
  if (!(max > min)) return min;
  const width = 0.2;
  const bins = Math.max(1, Math.ceil((max - min) / width) + 1);
  const counts = new Uint32Array(bins);
  for (let i = from; i < to; i++) {
    if (masked && masked[i]) continue;
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    counts[Math.min(bins - 1, Math.floor((v - min) / width))]++;
  }
  const score = (b) =>
    (counts[b] ?? 0) + (counts[Math.max(0, b - 1)] ?? 0) + (counts[Math.min(bins - 1, b + 1)] ?? 0);
  let best = 0;
  let bestCount = -1;
  for (let b = 0; b < bins; b++) {
    const c = score(b);
    if (c > bestCount) {
      bestCount = c;
      best = b;
    }
  }
  const lowCount = (counts[0] ?? 0) + (counts[1] ?? 0);
  if (best <= 1 && lowCount < total * 0.5) {
    bestCount = -1;
    for (let b = 2; b < bins; b++) {
      const c = score(b);
      if (c > bestCount) {
        bestCount = c;
        best = b;
      }
    }
  }
  const level = min + (best + 0.5) * width;
  let sum = 0;
  let hits = 0;
  for (let i = from; i < to; i++) {
    if (masked && masked[i]) continue;
    if (Math.abs(src[i] - level) <= 1) {
      sum += src[i];
      hits++;
    }
  }
  return hits > 0 ? sum / hits : level;
}

// Median of up to `limit` valid samples from a range, spread evenly so a long
// range does not need a full copy. No-data samples are skipped, and the native
// numeric sort of a typed array is used instead of an insertion sort.
function medianValidSamples(src, from, to, masked, limit = 512) {
  const count = to - from;
  if (count <= 0) return NaN;
  const stride = Math.max(1, Math.ceil(count / limit));
  const values = new Float64Array(Math.min(count, Math.ceil(count / stride) + 1));
  let m = 0;
  for (let i = from; i < to; i += stride) {
    if (masked && masked[i]) continue;
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    values[m++] = v;
  }
  if (m === 0) return NaN;
  const view = values.subarray(0, m);
  view.sort();
  return m & 1 ? view[(m - 1) >> 1] : (view[m / 2 - 1] + view[m / 2]) / 2;
}

function medianFilter(src, window) {
  const n = src.length;
  const half = (window - 1) >> 1;
  const out = new Float64Array(n);
  const buffer = new Float64Array(Math.min(window, n));
  for (let i = 0; i < n; i++) {
    out[i] = medianRange(src, Math.max(0, i - half), Math.min(n, i + half + 1), buffer);
  }
  return out;
}

// Trend of the trace on a coarse grid: median of each block, then a median of
// neighbouring blocks. A reflection is narrower than the neighbourhood, a splice
// step is wider, so neither lifts the trend much.
function blockTrend(base, blockSize, radius) {
  const n = base.length;
  const count = Math.ceil(n / blockSize);
  const blocks = new Float64Array(count);
  const buffer = new Float64Array(blockSize);
  for (let k = 0; k < count; k++) {
    const from = k * blockSize;
    blocks[k] = medianRange(base, from, Math.min(n, from + blockSize), buffer);
  }
  const trendBlocks = new Float64Array(count);
  const window = new Float64Array(radius * 2 + 1);
  for (let k = 0; k < count; k++) {
    const from = Math.max(0, k - radius);
    const to = Math.min(count, k + radius + 1);
    for (let j = from; j < to; j++) window[j - from] = blocks[j];
    trendBlocks[k] = medianSmall(window, to - from);
  }
  const trend = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const position = i / blockSize;
    const k = Math.min(count - 1, Math.floor(position));
    const next = Math.min(count - 1, k + 1);
    const t = Math.min(1, position - k);
    trend[i] = trendBlocks[k] + (trendBlocks[next] - trendBlocks[k]) * t;
  }
  return trend;
}

// Robust sigma of the point-to-point differences: the end-of-fibre drop and the
// events are too short to move the median absolute deviation.
function stepNoise(base, from, to, floorSigma) {
  const end = Math.min(to, base.length - 2);
  const count = Math.max(0, end - from + 1);
  if (count < 4) return floorSigma;
  const values = new Float64Array(count);
  for (let i = 0; i < count; i++) values[i] = Math.abs(base[from + i] - base[from + i + 1]);
  const median = medianLarge(values);
  for (let i = 0; i < count; i++) {
    values[i] = Math.abs(Math.abs(base[from + i] - base[from + i + 1]) - median);
  }
  return Math.max(floorSigma, 1.4826 * medianLarge(values));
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

// Largest sample in [from, to). Used to prove the level never recovers after a
// candidate far-end event.
function maxRange(src, from, to) {
  let max = -Infinity;
  for (let i = from; i < to; i++) if (src[i] > max) max = src[i];
  return max;
}

function minRange(src, from, to) {
  let min = Infinity;
  for (let i = from; i < to; i++) if (src[i] < min) min = src[i];
  return min;
}

/**
 * Detect events and the far end on a reflectogram.
 *
 * @param {{trace: Float64Array|number[], resolutionM: number, rangeM?: number}} model
 * @param {object} [options] thresholds, see DEFAULT_DETECTION
 * @returns {{events: Array, truncated: boolean, warnings: Array<string>,
 *   noiseFloorDb: number|null, signalStartM: number|null, signalEndM: number|null,
 *   endM: number|null}}
 */
export function detectTrace(model, options = {}) {
  const opts = normalizeDetectionOptions(options);
  const source = model?.trace;
  const resolutionM = Number(model?.resolutionM);
  const empty = {
    events: [],
    truncated: true,
    warnings: [],
    noiseFloorDb: null,
    signalStartM: null,
    signalEndM: null,
    endM: null,
  };
  if (!source || source.length < 32 || !(resolutionM > 0)) return empty;
  const n = source.length;
  const rangeM = Number(model?.rangeM) > 0 ? Number(model.rangeM) : n * resolutionM;

  // A trace normally falls towards the noise floor. If a vendor stores it the
  // other way round, flip it once so the rest of the detector has one convention.
  // The test must ignore "no data" samples: a long sentinel prefix would
  // otherwise look like the low end of the trace.
  const edge = Math.max(8, Math.floor(n * 0.05));

  // No-data samples (raw 65535) are not measurements. Their level can coincide
  // with the floor or sit far below it; either way the jump between a value and
  // the sentinel is not an event. Hide them before any statistic.
  const noDataValue = Number(model?.traceNoDataDb);
  const noDataCount = Number(model?.traceNoDataCount) || 0;
  const hasNoData = noDataCount > Math.max(8, n * 0.005) && Number.isFinite(noDataValue);
  const masked = hasNoData ? new Uint8Array(n) : null;
  if (masked) {
    for (let i = 0; i < n; i++) if (Math.abs(source[i] - noDataValue) <= 0.01) masked[i] = 1;
  }

  const headRaw = medianValidSamples(source, 0, Math.min(edge, n), masked);
  const tailRaw = medianValidSamples(source, Math.max(0, n - edge), n, masked);
  const flipped = Number.isFinite(headRaw) && Number.isFinite(tailRaw) && headRaw < tailRaw;
  let y = source;
  if (flipped) {
    y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = -source[i];
  }
  const sentinelLevel = hasNoData ? (flipped ? -noDataValue : noDataValue) : null;

  // Quiet tail: the last part of the record, no-data samples excluded. Its
  // median is the noise floor. Before smoothing, no-data gaps are filled with
  // this provisional level so they do not become spikes and do not enter the
  // median filter as false events.
  const tailFrom = Math.max(0, n - Math.max(64, Math.floor(n * 0.12)));
  let floorLevel = robustLevel(y, tailFrom, n, masked);
  if (!Number.isFinite(floorLevel)) floorLevel = sentinelLevel != null ? sentinelLevel : 0;
  const filled = new Float64Array(n);
  for (let i = 0; i < n; i++) filled[i] = masked && masked[i] ? floorLevel : y[i];
  const base = medianFilter(filled, opts.smoothWindow);
  // The head level is the backscatter at the launch. A sentinel prefix is not a
  // measurement, so the first valid samples are used instead.
  const headLevel = medianValidSamples(base, 0, Math.min(n, edge * 3), masked, edge) ;
  const effEnd = n;

  // Noise floor: the level of the quiet tail. If the head is not far above it,
  // there is no visible noise floor and the record is truncated (the fibre
  // continues past the data window).
  floorLevel = robustLevel(base, tailFrom, n, null);
  let drop = headLevel - floorLevel;
  let hasNoiseFloor = Number.isFinite(floorLevel) && drop >= Math.max(opts.noiseFloorDropDb, 6);
  // A record can also stop right at the fibre end: the trace falls steeply into
  // the low point and there is no room left for a noise floor afterwards. That is
  // a fibre end, not a truncated record, so the low point of the last few percent
  // is used as the floor.
  if (!hasNoiseFloor) {
    const lowSpan = Math.max(8, Math.floor(n * 0.03));
    const lowFrom = Math.max(0, n - lowSpan);
    const low = minRange(base, lowFrom, n);
    const above = medianRange(base, Math.max(0, lowFrom - lowSpan), lowFrom);
    if (Number.isFinite(low) && above - low >= Math.max(opts.noiseFloorDropDb, 6)) {
      floorLevel = low;
      drop = headLevel - floorLevel;
      hasNoiseFloor = true;
    }
  }
  const floor = hasNoiseFloor ? floorLevel : null;
  const margin = hasNoiseFloor
    ? opts.noiseMarginDb
    : Math.min(opts.noiseMarginDb, Math.max(0.05, drop / 2));
  const limit = hasNoiseFloor ? floor + margin : floorLevel + margin;

  // A flat trace at the zero level is noise, not a fibre without events.
  if (!hasNoiseFloor && drop < opts.noiseMarginDb) return empty;

  // Signal run: the contiguous stretch above the threshold with the most
  // samples. The backscatter is continuous from the launch to the far end, so
  // the longest run is the fibre; a later noise excursion above the threshold is
  // short and must not extend the signal (that was the N-1 failure).
  const minRun = Math.max(3, opts.peakWindow);
  let first = -1;
  let signalEnd = -1;
  if (hasNoiseFloor) {
    let runStart = -1;
    let bestLen = 0;
    for (let i = 0; i <= effEnd; i++) {
      const above = i < effEnd && base[i] > limit;
      if (above) {
        if (runStart < 0) runStart = i;
      } else if (runStart >= 0) {
        const len = i - runStart;
        if (len >= minRun && len > bestLen) {
          bestLen = len;
          first = runStart;
          signalEnd = i - 1;
        }
        runStart = -1;
      }
    }
  } else {
    // No visible floor: the signal is the whole record. Start at the first
    // sample that is clearly above the quiet tail.
    first = 0;
    for (let i = 0; i < effEnd; i++) {
      if (base[i] > limit) {
        first = i;
        break;
      }
    }
    signalEnd = effEnd - 1;
  }
  if (first < 0 || signalEnd - first < 8) return empty;
  const truncated = !hasNoiseFloor || signalEnd >= effEnd - 1;

  // Local step noise over the signal region, measured once: the native sort
  // keeps this linear-ish instead of quadratic.
  const noiseSigma = stepNoise(base, first, signalEnd, opts.noiseSigmaFloorDb);
  // The step window is a distance, not a sample count: a splice is a smooth
  // transition over tens of metres, and a fixed 17 samples under-reads it on a
  // fine grid. Clamp to keep the window usable on very coarse traces.
  const half = Math.max(4, Math.min(60, Math.round(30 / resolutionM)));
  const stepError = (noiseSigma * Math.SQRT2) / Math.sqrt(half);

  // Reflections: a peak over the coarse trend. The rising edge is the event
  // position: the instrument stores the front face of the connector, not the
  // top of its Fresnel peak.
  const trendRadius = 6;
  const trend = blockTrend(base, Math.max(8, Math.round(n / 4000)), trendRadius);
  const peakWindow = opts.peakWindow;
  const peakNoise = Math.max(opts.noiseSigmaFloorDb, noiseSigma / Math.SQRT2);
  const reflections = [];
  const rising = new Float64Array(n);
  for (let i = first + 1; i < signalEnd; i++) {
    rising[i] = base[i] - base[i - 1];
  }
  for (let i = Math.max(first + 1, 1); i < signalEnd; i++) {
    if (!(base[i] >= base[i - 1] && base[i] >= base[i + 1])) continue;
    const height = base[i] - trend[i];
    if (height < Math.max(opts.minReflectionDb, 4 * peakNoise)) continue;
    // The signal must be present on both sides of the peak; a spike at the very
    // edge of the noise belongs to the noise.
    if (i + peakWindow < n && base[i + peakWindow] <= limit) continue;
    if (i - peakWindow >= 0 && base[i - peakWindow] <= limit) continue;
    // A one-sample spike is not a connector.
    if (height > 0 && rising[i] > 0) {
      let run = 0;
      for (let k = i; k > first && base[k] > base[k - 1]; k--) run++;
      let fall = 0;
      for (let k = i; k < signalEnd && base[k] >= base[k + 1]; k++) fall++;
      if (run + fall < opts.minEventSamples + 1) continue;
    }
    reflections.push({ index: i, height });
  }
  // Group the samples of one peak and keep its top; the event position is the
  // first sample of its rising edge.
  reflections.sort((a, b) => a.index - b.index);
  const peaks = [];
  for (const peak of reflections) {
    const previous = peaks[peaks.length - 1];
    if (previous && peak.index - previous.index <= peakWindow) {
      previous.end = peak.index;
      if (peak.height > previous.height) {
        previous.height = peak.height;
        previous.top = peak.index;
      }
    } else {
      peaks.push({ index: peak.index, top: peak.index, end: peak.index, height: peak.height });
    }
  }
  // Mask the peaks: a connector is often both reflective and lossy, so its loss
  // is the level difference across the whole peak, not a step on its slope. The
  // mask reaches the point where the reflection tail settles: a Fresnel peak
  // decays back to the backscatter over tens of metres, and every sample of that
  // decay looks like a loss step.
  const blocked = new Uint8Array(n);
  const reflectionsAt = [];
  for (const peak of peaks) {
    const top = peak.top ?? peak.index;
    // The event position is the foot of the rising edge: the instrument stores
    // the front face of a connector, not the top of its Fresnel peak.
    let start = peak.index;
    while (
      start > first &&
      peak.index - start < peakWindow * 2 &&
      base[start - 1] < base[start] - 0.02
    ) {
      start--;
    }
    const from = Math.max(0, start - half);
    const before = medianRange(base, from, start);
    // The reflection tail decays back to the backscatter over a distance that
    // grows with the peak height. Nothing on that decay is a separate event.
    const tailM = Math.max(30, peak.height * 4);
    const blockTo = Math.min(signalEnd, top + Math.round(tailM / resolutionM));
    for (let i = Math.max(0, start - peakWindow - half); i <= blockTo; i++) blocked[i] = 1;
    // Where the tail settles: the level must be below the pre-event level and no
    // longer falling. That settled level is the level of the span.
    let settle = top;
    const settleLimit = Math.min(signalEnd, top + Math.round(Math.max(400, peak.height * 30) / resolutionM));
    const flatWindow = Math.max(3, half);
    while (settle < settleLimit) {
      const here = base[settle];
      const next = base[Math.min(n - 1, settle + flatWindow)];
      if (here <= before - 0.3 && next > here - 1) break;
      // A connector without loss settles back to the pre-event level, so the
      // stop condition cannot require a drop below it. Stop when the decay has
      // descended and is flat over the window.
      if (here < top - 0.5 && next > here - 0.05) break;
      settle++;
    }
    const afterFrom = Math.min(n - 1, settle);
    const after = medianRange(base, afterFrom, Math.min(n, afterFrom + half));
    const lossDb = Math.max(0, before - after);
    reflectionsAt.push({
      index: start,
      height: peak.height,
      lossDb,
      reflection: true,
    });
  }

  // Loss steps: compare a window on each side and subtract the part of the drop
  // that is just the backscatter slope, so a smooth tail is not a chain of
  // splices.
  const stepBuffer = new Float64Array(half);
  const candidates = [];
  for (let i = first + half; i <= signalEnd - half; i++) {
    if (blocked[i]) continue;
    const before = medianRange(base, i - half, i, stepBuffer);
    const after = medianRange(base, i, i + half, stepBuffer);
    if (before <= limit || after <= limit) continue;
    const loss = before - after;
    if (loss < opts.minLossDb) continue;
    const slopeFrom = Math.max(first, i - half * 5);
    const slopeTo = Math.min(signalEnd, i + half * 5);
    const slope = spanSlopeLoss(base, slopeFrom, slopeTo, resolutionM);
    const natural = (slope * half * resolutionM) / 1000;
    if (loss - natural < Math.max(opts.minLossDb, opts.stepSigma * stepError)) continue;
    // A true splice is a step: the level before and after is flat (or falls
    // with the span slope). On the long decay after a strong reflection the
    // trace keeps falling at the same rate, so the next window drops about as
    // much as the one before the candidate. Subtract that continuation; a
    // residual step is what has to clear the threshold.
    const after2From = Math.min(signalEnd + 1, i + half);
    const after2To = Math.min(signalEnd + 1, i + 2 * half);
    const after2 = medianRange(base, after2From, after2To, stepBuffer);
    const continued = Number.isFinite(after2) ? Math.max(0, after - after2) : 0;
    if (loss - continued < Math.max(opts.minLossDb, opts.stepSigma * stepError)) continue;
    candidates.push({ index: i, lossDb: loss });
  }
  candidates.sort((a, b) => a.index - b.index);
  const steps = [];
  for (const candidate of candidates) {
    const previous = steps[steps.length - 1];
    if (previous && candidate.index - previous.index <= half) {
      if (candidate.lossDb > previous.lossDb) steps[steps.length - 1] = candidate;
    } else {
      steps.push(candidate);
    }
  }
  // Move each step to the steepest sample and measure the loss across it.
  const diffs = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) diffs[i] = base[i] - base[i + 1];
  const measured = [];
  for (const step of steps) {
    const from = Math.max(first, step.index - half);
    const to = Math.min(signalEnd - half, step.index + half);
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
    measured.push({ index: best, lossDb, reflection: false });
  }

  // One list, strongest of a group wins.
  const events = [...reflectionsAt, ...measured].sort((a, b) => a.index - b.index);
  const spacing = Math.max(1, Math.round(opts.minSpacingM / resolutionM));
  const merged = [];
  for (const event of events) {
    const previous = merged[merged.length - 1];
    if (previous && event.index - previous.index <= Math.max(spacing, half)) {
      previous.lossDb = Math.max(previous.lossDb, event.lossDb);
      if (event.reflection) {
        previous.reflection = true;
        previous.height = Math.max(previous.height ?? 0, event.height);
        previous.index = event.index;
      }
    } else {
      merged.push({ ...event });
    }
  }

  // The far end: the last top after which the level never rises back. That is
  // the start of the sustained descent into the noise, which is what an operator
  // marks as the end of the fibre (not the last noise sample above the floor).
  // The check runs on a smoothed copy so a single noise spike does not count as
  // a recovery.
  const steady = medianFilter(base, Math.max(peakWindow | 1, 5));
  let endIndex = null;
  if (!truncated) {
    const lookAhead = Math.max(peakWindow * 2 + 1, 3);
    for (let k = merged.length - 1; k >= 0; k--) {
      const event = merged[k];
      const topTo = Math.min(n, event.index + lookAhead);
      const top = maxRange(base, event.index, topTo);
      if (!(top > limit)) continue;
      const afterMax = maxRange(steady, Math.min(n - 1, topTo), n);
      if (afterMax > top - opts.terminalDropDb) continue;
      // A drop alone is not the far end: after a connector or a strong
      // reflection the level falls back to the span but stays well above the
      // noise floor, and the fibre continues. The far end is where the level
      // settles into the noise, i.e. below the signal threshold. The exception
      // is a strong lossy reflection (high peak and several dB of loss): that
      // is the end of the fibre even when the decaying tail is still above the
      // threshold at the far edge of the record (its after-max keeps falling
      // and never recovers).
      const strongLossyEnd =
        !!event.reflection &&
        (event.height ?? 0) >= opts.minReflectionDb &&
        event.lossDb >= 3;
      if (afterMax > limit && !strongLossyEnd) continue;
      endIndex = event.index;
      event.end = true;
      break;
    }
    // No event at the end (an APC connector with no reflection and no step):
    // mark the sample where the trace leaves the signal.
    if (endIndex == null) {
      const sharp = Math.max(peakWindow, Math.round(n * 0.005));
      const before = medianRange(base, Math.max(first, signalEnd - sharp), signalEnd + 1);
      const after = medianRange(
        base,
        Math.min(n - 1, signalEnd + 1),
        Math.min(n, signalEnd + 1 + sharp)
      );
      if (before - after >= opts.terminalDropDb) {
        endIndex = signalEnd;
        merged.push({ index: signalEnd, lossDb: 0, reflection: false, end: true });
      }
    }
  }
  // Anything past the far end was a noise excursion, not an event.
  const kept = endIndex == null ? merged : merged.filter((event) => event.index <= endIndex);

  let warnings = [];
  if (truncated) warnings.push("конец записи, не конец волокна");
  if (kept.length > opts.maxEvents) {
    kept.length = opts.maxEvents;
    warnings.push(`найдено больше ${opts.maxEvents} событий, лишние отброшены`);
  }

  // Slope of the span that follows an event, up to the next event (or the end).
  for (let i = 0; i < kept.length; i++) {
    const event = kept[i];
    const next = kept[i + 1];
    const from = Math.min(n - 1, event.index + half);
    const to = next
      ? Math.max(from, next.index - half)
      : Math.max(from, Math.min(signalEnd, event.end ? endIndex ?? signalEnd : signalEnd));
    let slope = spanSlopeLoss(base, from, to, resolutionM);
    if (!(Number.isFinite(slope)) || slope > opts.maxSlopeDbPerKm) {
      warnings.push(
        `наклон участка после ${Math.round(event.index * resolutionM)} м вне диапазона, не записан`
      );
      slope = null;
    }
    event.slopeDbPerKm = slope;
  }

  const resultEvents = [];
  for (const event of kept) {
    const isEnd = !!event.end;
    const distanceM = Math.min(rangeM, Math.max(0, event.index * resolutionM));
    // The launch pulse at the start of the record and its near-by ringing is
    // not a splice and must not be reported as an event.
    if (!isEnd && distanceM < opts.launchGuardM) continue;
    const strongReflection = !!event.reflection && (event.height ?? 0) >= opts.minReflectionDb;
    const strongStep = event.lossDb >= opts.reportLossDb;
    // Weak steps are measurement noise: report only reflections and steps that
    // are strong enough to act on, plus the far end itself.
    if (!isEnd && !strongReflection && !strongStep) continue;
    const spliceLossDb = event.lossDb >= opts.minLossDb ? round3(event.lossDb) : 0;
    resultEvents.push({
      distanceM,
      spliceLossDb,
      // The instrument's ORL is not derivable from the peak height; see the
      // module comment. Only the far end gets the SOR placeholder.
      reflectionLossDb: isEnd ? -45 : null,
      reflectionHeightDb: event.reflection ? round3(event.height ?? 0) : null,
      reflectionPlaceholder: isEnd ? true : undefined,
      slopeDbPerKm: event.slopeDbPerKm,
      type: event.reflection || isEnd ? "reflection" : "loss",
      end: isEnd,
    });
  }

  return {
    events: resultEvents,
    truncated,
    warnings,
    noiseFloorDb: hasNoiseFloor ? round3(floor) : null,
    signalStartM: round3(first * resolutionM),
    signalEndM: round3(signalEnd * resolutionM),
    endM: endIndex == null ? null : round3(endIndex * resolutionM),
  };
}

/**
 * Detect splices, reflections and the far end on a reflectogram.
 *
 * @param {{trace: Float64Array|number[], resolutionM: number, rangeM?: number}} model
 * @param {object} [options] thresholds, see DEFAULT_DETECTION
 * @returns {Array<{distanceM: number, spliceLossDb: number, reflectionLossDb: number|null,
 *   reflectionHeightDb: number|null, slopeDbPerKm: number|null, type: "loss"|"reflection",
 *   end: boolean}>}
 */
export function detectEvents(model, options = {}) {
  return detectTrace(model, options).events;
}

// Convert detected events into the KeyEvents shape used by writer.mjs. Values
// are clamped to the SOR field ranges here as well: the writer validates too,
// but an auto-detected slope of 800 dB/km must never reach it.
export function toSorEvents(detected, { toRaw, toDb1000, rangeRaw, maxEvents = 100 } = {}) {
  const list = Array.isArray(detected) ? detected : (detected?.events ?? []);
  const warnings = [...(detected?.warnings ?? [])];
  const events = [];
  const dbLimit = 32767;
  const int32Limit = 2147483647;
  const limit = Number.isFinite(Number(maxEvents)) ? Math.max(1, Math.round(Number(maxEvents))) : 100;
  const maxRaw = Math.min(4294967295, Math.max(1, Math.round(Number(rangeRaw) || 0)));
  const clamp = (value, min, max) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0;
  };
  for (const event of list) {
    const distance = clamp(toRaw(event.distanceM), 0, maxRaw);
    const slope = Number(event.slopeDbPerKm);
    if (Number.isFinite(slope) && Math.abs(slope) > 10) {
      warnings.push(
        `событие ${Math.round(event.distanceM)} м: наклон ${slope.toFixed(3)} дБ/км вне диапазона, отброшено`
      );
      continue;
    }
    const end = !!event.end;
    const reflection = end ? -45 : Number(event.reflectionLossDb ?? 0);
    const lossValue = Math.round(Number(toDb1000(event.spliceLossDb ?? 0)));
    const lossRaw = clamp(lossValue, -dbLimit - 1, dbLimit);
    if (Number.isFinite(lossValue) && (lossValue < -dbLimit || lossValue > dbLimit)) {
      warnings.push(`событие ${Math.round(event.distanceM)} м: потери ограничены диапазоном поля SOR`);
    }
    events.push({
      number: events.length + 1,
      distanceRaw: distance,
      slopeDbPerKm: clamp(toDb1000(Number.isFinite(slope) ? slope : 0), -dbLimit - 1, dbLimit),
      spliceLossDb: lossRaw,
      reflectionLossDb: clamp(toDb1000(reflection || 0), -int32Limit - 1, int32Limit),
      typeRaw: reflection < 0 ? "1FFFFFLS" : "0FFFFFLS",
      comment: "",
      endOfPreviousRaw: 0,
      startOfCurrentRaw: 0,
      endOfCurrentRaw: 0,
      startOfNextRaw: 0,
      peakRaw: 0,
    });
    if (events.length >= limit) {
      if (list.length > limit) warnings.push(`событий больше ${limit}, лишние отброшены`);
      break;
    }
  }
  const relaid = relayoutEvents(events, rangeRaw);
  relaid.warnings = warnings;
  return relaid;
}
