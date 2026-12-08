// Options of the printable/Excel trace report. The browser sends the same
// object to /api/export, /api/span and uses it for printing, so the report
// contents are identical everywhere.
//
// `logo` is an image data URL (PNG or JPEG) prepared by /api/logo. Keeping the
// bytes in the request avoids reading arbitrary paths on the server again.

export const DEFAULT_REPORT_OPTIONS = Object.freeze({
  startEnd: true,
  thresholds: true,
  workInfo: true,
  comment: true,
  fileName: true,
  operator: false,
  cursors: false,
  localTime: true,
  units: "km",
  headerText: "",
  extraInfo: "",
  footerText: "",
  logo: "",
});

const LOGO_RE = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/;
const MAX_LOGO_CHARS = 4 * 1024 * 1024;
const MAX_TEXT = 2000;

function asBool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function asText(value) {
  return typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "";
}

export function normalizeReportOptions(input) {
  const src = input && typeof input === "object" ? input : {};
  const logo = typeof src.logo === "string" && src.logo.length <= MAX_LOGO_CHARS && LOGO_RE.test(src.logo)
    ? src.logo
    : "";
  return {
    startEnd: asBool(src.startEnd, DEFAULT_REPORT_OPTIONS.startEnd),
    thresholds: asBool(src.thresholds, DEFAULT_REPORT_OPTIONS.thresholds),
    workInfo: asBool(src.workInfo, DEFAULT_REPORT_OPTIONS.workInfo),
    comment: asBool(src.comment, DEFAULT_REPORT_OPTIONS.comment),
    fileName: asBool(src.fileName, DEFAULT_REPORT_OPTIONS.fileName),
    operator: asBool(src.operator, DEFAULT_REPORT_OPTIONS.operator),
    cursors: asBool(src.cursors, DEFAULT_REPORT_OPTIONS.cursors),
    localTime: asBool(src.localTime, DEFAULT_REPORT_OPTIONS.localTime),
    units: src.units === "m" ? "m" : DEFAULT_REPORT_OPTIONS.units,
    headerText: asText(src.headerText),
    extraInfo: asText(src.extraInfo),
    footerText: asText(src.footerText),
    logo,
  };
}

// Splits a validated data URL into the parts ExcelJS expects.
export function reportImage(logo) {
  const m = LOGO_RE.exec(String(logo ?? ""));
  if (!m) return null;
  const extension = m[1].toLowerCase() === "jpg" ? "jpeg" : m[1].toLowerCase();
  return { extension, base64: m[2] };
}
