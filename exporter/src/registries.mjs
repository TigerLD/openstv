// Reference data for OTDR instruments and fibre cables.
//
// The built-in entries are deliberately small: they cover common instruments
// and generic single-mode fibres. User entries are kept separately (the browser
// stores them in the application profile) and are merged with these presets at
// runtime, so a preset can never be edited or removed by accident.
//
// Wavelength and IOR are stored per entry: an instrument that supports both
// 1310 and 1550 nm appears twice, which keeps a single IOR value per row.

export const OTDR_PRESETS = [
  { id: "builtin:exfo-ftb-200-1310", maker: "EXFO", model: "FTB-200", wavelengthNm: 1310, ior: 1.4677, builtin: true },
  { id: "builtin:exfo-ftb-200-1550", maker: "EXFO", model: "FTB-200", wavelengthNm: 1550, ior: 1.4682, builtin: true },
  { id: "builtin:exfo-ftb-1-1310", maker: "EXFO", model: "FTB-1 Pro", wavelengthNm: 1310, ior: 1.4677, builtin: true },
  { id: "builtin:exfo-ftb-1-1550", maker: "EXFO", model: "FTB-1 Pro", wavelengthNm: 1550, ior: 1.4682, builtin: true },
  { id: "builtin:yokogawa-aq7280-1310", maker: "Yokogawa", model: "AQ7280", wavelengthNm: 1310, ior: 1.4677, builtin: true },
  { id: "builtin:yokogawa-aq7280-1550", maker: "Yokogawa", model: "AQ7280", wavelengthNm: 1550, ior: 1.4682, builtin: true },
  { id: "builtin:anritsu-mt9085-1310", maker: "Anritsu", model: "MT9085", wavelengthNm: 1310, ior: 1.4677, builtin: true },
  { id: "builtin:anritsu-mt9085-1550", maker: "Anritsu", model: "MT9085", wavelengthNm: 1550, ior: 1.4682, builtin: true },
  { id: "builtin:noyes-ofl280-1310", maker: "Noyes", model: "OFL-280", wavelengthNm: 1310, ior: 1.4677, builtin: true },
  { id: "builtin:noyes-ofl280-1550", maker: "Noyes", model: "OFL-280", wavelengthNm: 1550, ior: 1.4682, builtin: true },
];

export const CABLE_PRESETS = [
  { id: "builtin:cable-g652d", brand: "Generic G.652D", maker: "", fiberType: "G.652D", att1310: 0.35, att1550: 0.21, ior: 1.4682, builtin: true },
  { id: "builtin:cable-g655", brand: "Generic G.655", maker: "", fiberType: "G.655", att1310: 0.25, att1550: 0.22, ior: 1.469, builtin: true },
  { id: "builtin:cable-g657a1", brand: "Generic G.657A1", maker: "", fiberType: "G.657A1", att1310: 0.35, att1550: 0.21, ior: 1.4682, builtin: true },
];

export const REGISTRIES_VERSION = 1;

function text(value, max = 80) {
  return String(value ?? "").trim().slice(0, max);
}

function numberIn(value, min, max) {
  const n = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function normalizeOtdr(raw) {
  if (!raw || typeof raw !== "object") return null;
  const maker = text(raw.maker);
  const model = text(raw.model);
  const wavelengthNm = numberIn(raw.wavelengthNm, 800, 1700);
  const ior = numberIn(raw.ior, 1, 2);
  if (!maker || !model || wavelengthNm === null || ior === null) return null;
  return {
    id: text(raw.id, 120),
    maker,
    model,
    wavelengthNm: Math.round(wavelengthNm),
    ior: round(ior, 4),
    builtin: raw.builtin === true,
  };
}

export function normalizeCable(raw) {
  if (!raw || typeof raw !== "object") return null;
  const brand = text(raw.brand);
  const maker = text(raw.maker);
  const fiberType = text(raw.fiberType);
  const att1310 = numberIn(raw.att1310, 0, 10);
  const att1550 = numberIn(raw.att1550, 0, 10);
  const ior = numberIn(raw.ior, 1, 2);
  if ((!brand && !fiberType) || att1310 === null || att1550 === null || ior === null) return null;
  return {
    id: text(raw.id, 120),
    brand,
    maker,
    fiberType,
    att1310: round(att1310, 3),
    att1550: round(att1550, 3),
    ior: round(ior, 4),
    builtin: raw.builtin === true,
  };
}

// Keeps only user entries: presets are shipped with the app and are re-added by
// mergeRegistries(). Ids are assigned here, so a hand-edited JSON file without
// ids still produces a usable registry.
export function normalizeRegistries(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const otdr = [];
  const cables = [];
  const seenOtdr = new Set();
  const seenCables = new Set();

  for (const item of Array.isArray(source.otdr) ? source.otdr : []) {
    const entry = normalizeOtdr(item);
    if (!entry || entry.builtin) continue;
    const key = [entry.maker, entry.model, entry.wavelengthNm, entry.ior].join("|").toLowerCase();
    if (seenOtdr.has(key)) continue;
    seenOtdr.add(key);
    entry.id = `user:otdr:${otdr.length + 1}`;
    otdr.push(entry);
  }

  for (const item of Array.isArray(source.cables) ? source.cables : []) {
    const entry = normalizeCable(item);
    if (!entry || entry.builtin) continue;
    const key = [entry.brand, entry.maker, entry.fiberType, entry.att1310, entry.att1550, entry.ior].join("|").toLowerCase();
    if (seenCables.has(key)) continue;
    seenCables.add(key);
    entry.id = `user:cable:${cables.length + 1}`;
    cables.push(entry);
  }

  return { otdr, cables };
}

export function mergeRegistries(custom, presets = {}) {
  const own = normalizeRegistries(custom);
  return {
    otdr: [...(presets.otdr || OTDR_PRESETS), ...own.otdr],
    cables: [...(presets.cables || CABLE_PRESETS), ...own.cables],
  };
}

export function serializeRegistries(custom) {
  const own = normalizeRegistries(custom);
  const data = { version: REGISTRIES_VERSION, otdr: [], cables: [] };
  for (const entry of own.otdr) {
    data.otdr.push({
      maker: entry.maker,
      model: entry.model,
      wavelengthNm: entry.wavelengthNm,
      ior: entry.ior,
    });
  }
  for (const entry of own.cables) {
    data.cables.push({
      brand: entry.brand,
      maker: entry.maker,
      fiberType: entry.fiberType,
      att1310: entry.att1310,
      att1550: entry.att1550,
      ior: entry.ior,
    });
  }
  return JSON.stringify(data, null, 2);
}

// Accepts the exported envelope { version, otdr, cables } or an explicit
// { kind: "otdr" | "cables", entries: [...] } list. A bare JSON array is
// rejected: the same shape describes both kinds, so guessing "OTDR" would
// silently drop a cable list.
export function parseRegistries(textValue) {
  let data;
  try {
    data = JSON.parse(String(textValue ?? ""));
  } catch {
    throw new Error("invalid JSON");
  }
  if (Array.isArray(data)) {
    throw new Error("invalid registry: expected { otdr, cables } or { kind, entries }");
  }
  if (!data || typeof data !== "object") throw new Error("invalid JSON");
  if (data.kind !== undefined) {
    const kind = String(data.kind).toLowerCase();
    if ((kind !== "otdr" && kind !== "cables") || !Array.isArray(data.entries)) {
      throw new Error('invalid registry: kind must be "otdr" or "cables" with an entries array');
    }
    return normalizeRegistries(kind === "otdr" ? { otdr: data.entries } : { cables: data.entries });
  }
  if (!Array.isArray(data.otdr) && !Array.isArray(data.cables)) {
    throw new Error("invalid registry: expected otdr and/or cables arrays");
  }
  return normalizeRegistries(data);
}

export function findRegistryEntry(entries, id) {
  return (entries || []).find((entry) => entry.id === id) || null;
}

export function cableAttenuation(cable, wavelengthNm) {
  if (!cable) return null;
  const nm = Number(wavelengthNm);
  if (nm === 1310) return cable.att1310 ?? null;
  if (nm === 1550) return cable.att1550 ?? null;
  // A cable registry stores attenuation for 1310 and 1550 nm only. Returning
  // the 1550 value for 1625 nm would silently use the wrong wavelength.
  return null;
}
