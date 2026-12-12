// CSV export (semicolon, UTF-8 BOM) for Russian Excel.
import { writeFileExclusive } from "./paths.mjs";
import { numberOrDash } from "./format.mjs";
import { translator } from "./i18n.mjs";
import { decodeEventType } from "./sor.mjs";
import { noticeText } from "./notices.mjs";
import { normalizeReportOptions } from "./report.mjs";

const esc = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Excel treats a leading =, +, - or @ as a formula when importing CSV.
// Text fields are prefixed with an apostrophe so they stay text.
const escText = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return esc(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
};

const two = (n) => String(n).padStart(2, "0");

// Same representation as the Excel sheet: local time by default, UTC only when
// the report explicitly asks for it (then the header says so).
function csvDate(d, local) {
  if (local) {
    return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  }
  return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
}

export function eventsCsv(models, lang = "ru", options = {}) {
  const t = translator(lang);
  const opts = normalizeReportOptions(options);
  const lines = [];
  lines.push([
    t("report.csv.file"),
    t(opts.localTime ? "report.csv.date" : "report.csv.dateUtc"),
    t("report.csv.wavelength"), t("report.csv.cable"),
    t("report.csv.fiber"), t("report.csv.operator"), t("report.csv.number"), t("report.csv.type"),
    t("report.csv.distanceKm"), t("report.csv.lossDb"), t("report.csv.reflectionDb"),
    t("report.csv.slope"), t("report.csv.comment"), t("report.csv.note"),
  ].map(esc).join(";"));
  for (const m of models) {
    // Simulated/edited traces and a stale instrument summary are invisible in
    // the event rows, so every row of such a trace carries the notice.
    const notice = noticeText(m, lang);
    for (const e of m.events) {
      lines.push([
        escText(m.file),
        csvDate(m.date, opts.localTime),
        m.wavelengthNm,
        escText(m.gen.cableId),
        escText(m.gen.fiberId),
        escText(m.gen.operator),
        e.number,
        escText(decodeEventType(e.typeRaw, lang)),
        (e.distanceM / 1000).toFixed(6),
        numberOrDash(e.spliceLossDb),
        numberOrDash(e.reflectionLossDb),
        numberOrDash(e.slopeDbPerKm),
        escText(e.comment),
        escText(notice),
      ].join(";"));
    }
  }
  return lines.join("\r\n");
}

export function writeEventsCsv(path, models, lang = "ru", options = {}) {
  return writeFileExclusive(path, "\ufeff" + eventsCsv(models, lang, options), "utf8");
}
