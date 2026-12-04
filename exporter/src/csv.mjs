// CSV export (semicolon, UTF-8 BOM) for Russian Excel.
import { writeFileExclusive } from "./paths.mjs";
import { numberOrDash } from "./format.mjs";
import { translator } from "./i18n.mjs";
import { decodeEventType } from "./sor.mjs";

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

export function eventsCsv(models, lang = "ru") {
  const t = translator(lang);
  const lines = [];
  lines.push([
    t("report.csv.file"), t("report.csv.date"), t("report.csv.wavelength"), t("report.csv.cable"),
    t("report.csv.fiber"), t("report.csv.operator"), t("report.csv.number"), t("report.csv.type"),
    t("report.csv.distanceKm"), t("report.csv.lossDb"), t("report.csv.reflectionDb"),
    t("report.csv.slope"), t("report.csv.comment"),
  ].map(esc).join(";"));
  for (const m of models) {
    for (const e of m.events) {
      lines.push([
        escText(m.file),
        m.date.toISOString().slice(0, 19).replace("T", " "),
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
      ].join(";"));
    }
  }
  return lines.join("\r\n");
}

export function writeEventsCsv(path, models, lang = "ru") {
  return writeFileExclusive(path, "\ufeff" + eventsCsv(models, lang), "utf8");
}
