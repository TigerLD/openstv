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

const LOGO_RE = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/i;
const MAX_LOGO_CHARS = 4 * 1024 * 1024;
const MAX_TEXT = 2000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// A data URL is validated before it reaches ExcelJS: the base64 length must be
// a multiple of four, it must decode, and the bytes must really be the image
// type named in the header. A truncated logo then becomes a clear 400 instead
// of an exception in the middle of workbook generation.
export function parseLogoDataUrl(input) {
  if (input == null || input === "") return "";
  if (typeof input !== "string") throw new Error("logo must be a string");
  if (input.length > MAX_LOGO_CHARS) throw new Error("logo is larger than 4 MB");
  const m = LOGO_RE.exec(input);
  if (!m) throw new Error("logo must be a PNG or JPEG data URL");
  const base64 = m[2];
  if (base64.length % 4 !== 0) throw new Error("logo base64 length is not a multiple of 4");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) throw new Error("logo is empty");
  const png = m[1].toLowerCase() === "png";
  const signatureOk = png
    ? bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    : bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!signatureOk) throw new Error(`logo is not a valid ${png ? "PNG" : "JPEG"} image`);
  return input;
}

function asBool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function asText(value) {
  return typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "";
}

export function normalizeReportOptions(input) {
  const src = input && typeof input === "object" ? input : {};
  let logo = "";
  if (typeof src.logo === "string" && src.logo.trim()) {
    try {
      logo = parseLogoDataUrl(src.logo);
    } catch {
      // A bad logo is ignored here; the HTTP layer rejects it with a 400
      // before a workbook is generated.
      logo = "";
    }
  }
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
