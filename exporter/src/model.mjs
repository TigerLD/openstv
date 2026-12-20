// Normalize a parsed SOR into a report-friendly model.
import { summarize } from "./sor.mjs";
import { fiberComputedLoss, fiberLengthM } from "./fiber.mjs";

export function toModel(sor, name = "", { trace = true } = {}) {
  const s = summarize(sor, name);
  const model = {
    file: name,
    format: s.format,
    date: sor.fxd.date,
    wavelengthNm: s.wavelengthNm,
    pulseNs: sor.fxd.pulseWidths,
    points: sor.fxd.numDataPoints,
    // rangeM is the data window (resolution × points); it is not the fibre
    // length. Reports label it "длина окна данных" and use fiberLengthM below.
    rangeM: s.rangeM,
    windowLengthM: s.rangeM,
    resolutionM: s.resolutionM,
    ior: sor.fxd.indexOfRefraction,
    unit: sor.fxd.unitCode === "km" ? "км" : sor.fxd.unitCode === "m" ? "м" : sor.fxd.unitCode,
    backscatterDb: sor.fxd.backscatterDb,
    numAverages: sor.fxd.numAverages,
    gen: {
      language: sor.gen?.language ?? "",
      cableId: sor.gen?.cableId ?? "",
      fiberId: sor.gen?.fiberId ?? "",
      locationA: sor.gen?.locationA ?? "",
      locationB: sor.gen?.locationB ?? "",
      operator: sor.gen?.operator ?? "",
      comment: sor.gen?.comment ?? "",
      fiberTypeRaw: sor.gen?.fiberTypeRaw ?? 0,
      buildCondition: sor.gen?.buildCondition ?? "",
      cableCodeFiberType: sor.gen?.cableCodeFiberType ?? "",
    },
    sup: {
      supplier: sor.sup?.supplier ?? "",
      otdr: sor.sup?.otdr ?? "",
      otdrSerial: sor.sup?.otdrSerial ?? "",
      module: sor.sup?.module ?? "",
      moduleSerial: sor.sup?.moduleSerial ?? "",
      software: sor.sup?.software ?? "",
      other: sor.sup?.other ?? "",
    },
    events: sor.events.events.map((e) => ({
      number: e.number,
      distanceM: e.distanceM,
      typeRaw: e.typeRaw,
      type: e.type,
      spliceLossDb: e.spliceLossDb,
      reflectionLossDb: e.reflectionLossDb,
      slopeDbPerKm: e.slopeDbPerKm,
      comment: e.comment.trim(),
    })),
    summary: {
      ...sor.events.summary,
      eventSpliceSumDb: s.eventSpliceSumDb,
      totalLossSource: s.totalLossSource,
      instrumentTotalLossDb: s.instrumentTotalLossDb,
      computedTotalLossDb: s.computedTotalLossDb,
    },
    checksumOk: sor.checksum?.match ?? null,
    checksumVariant: sor.checksum?.variant ?? null,
    checksumState: sor.checksumState ?? sor.checksum?.state ?? "missing",
    integrity: sor.integrity ?? "ok",
    integrityIssues: sor.integrityIssues ?? [],
    trace: trace && sor.data ? Float64Array.from(sor.data.points) : new Float64Array(0),
  };
  // A sample of 65535 is the SOR "no data" marker. Its level depends on the
  // file's reference level, so it is passed to the detector explicitly instead
  // of being guessed from the trace (a sentinel may coincide with the floor).
  if (trace && sor.data) {
    const data = sor.data;
    let count = 0;
    for (let i = 0; i < data.raw.length; i++) if (data.raw[i] === 65535) count++;
    model.traceNoDataDb = (data.ref - 65535) * data.scale;
    model.traceNoDataCount = count;
  } else {
    model.traceNoDataDb = null;
    model.traceNoDataCount = 0;
  }
  model.fiberLengthM = fiberLengthM(model);
  const computed = fiberComputedLoss(model);
  model.fiberComputedLossDb = computed.db;
  model.fiberComputedLossIncomplete = computed.incomplete;
  return model;
}
