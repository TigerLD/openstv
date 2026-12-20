// Human-readable notices for synthetic and edited traces.
import { translator } from "./i18n.mjs";
//
// A trace made by the built-in generator is not a measurement and must never
// be presented as one. A trace edited by OpenSTV keeps the original instrument
// block but carries an "изменено OpenSTV ..." line in SupParams.other.

export function isSimulated(model) {
  const supplier = String(model?.sup?.supplier ?? "").trim();
  const otdr = String(model?.sup?.otdr ?? "").trim();
  return supplier === "OpenSTV" || otdr === "Virtual OTDR";
}

export function isModified(model) {
  return modificationLine(model) !== null;
}

// Editing event losses changes the computed total but not the instrument
// summary stored in the file. Reports must say so instead of silently showing
// the instrument value as if it matched the edited table.
export const SUMMARY_STALE_TEXT =
  "Сводка прибора не пересчитана: значения потерь относятся к событиям до правки.";

// The last "изменено OpenSTV ..." entry, so the report can name the operation.
export function modificationLine(model) {
  const other = String(model?.sup?.other ?? "");
  const matches = other.match(/изменено OpenSTV[^;\r\n]*/gi);
  return matches && matches.length ? matches[matches.length - 1].trim() : null;
}

// An event table produced by the automatic detector is an estimate. Reports
// must say so and must not present the result as an instrument measurement.
export function autoDetectionLine(model) {
  const other = String(model?.sup?.other ?? "");
  const matches = other.match(/автопоиск OpenSTV[^;\r\n]*/gi);
  return matches && matches.length ? matches[matches.length - 1].trim() : null;
}

export function isAutoDetected(model) {
  return autoDetectionLine(model) !== null || modificationCodes(model).includes("detect");
}

// Operation codes written by the current writer. Older files only carry the
// Russian operation name, so it is mapped as well.
export function modificationCodes(model) {
  const line = modificationLine(model);
  if (!line) return [];
  const match = /op=([a-z0-9+-]+)/i.exec(line);
  if (match) return match[1].toLowerCase().split("+").filter(Boolean);
  const codes = [];
  if (/правка событий|правка потерь/i.test(line)) codes.push("event-edit");
  if (/обрезка/i.test(line)) codes.push("crop");
  if (/шумоподавление/i.test(line)) codes.push("denoise");
  if (/правка графика/i.test(line)) codes.push("visual");
  if (/параметры измерения/i.test(line)) codes.push("measure");
  if (/пакетное преобразование/i.test(line)) codes.push("transform");
  if (/метаданные|свойства/i.test(line)) codes.push("metadata");
  return codes;
}

export function summaryNotRecalculated(model) {
  // Cropping changes the measured window but keeps the instrument summary
  // copied from the source file, so the stored total no longer describes the
  // new trace. Event edits change the losses themselves.
  const codes = modificationCodes(model);
  return codes.includes("event-edit") || codes.includes("crop");
}

// A trace without a usable instrument total: the file has no summary block,
// or the stored value is not marked as the instrument's own. Reports must say
// "not written" instead of calling it an instrument measurement.
export function instrumentSummaryAbsent(model) {
  if (summaryNotRecalculated(model)) return false;
  const value = model?.summary?.instrumentTotalLossDb;
  if (Number.isFinite(value)) return false;
  if (model?.summary?.totalLossSource === "instrument" && Number.isFinite(model.summary.totalLossDb)) {
    return false;
  }
  return true;
}

function localizedLine(line, t, lang = "ru") {
  // The writer stores a Russian prefix in SupParams.other; an English report
  // must not mix scripts. Only the human-readable prefix is translated here,
  // the operation code is replaced below.
  let text = String(line);
  if ((lang ?? "ru").toLowerCase().startsWith("en")) {
    text = text
      .replace(/изменено OpenSTV/gi, "modified by OpenSTV")
      .replace(/автопоиск OpenSTV/gi, "auto-detected by OpenSTV");
  }
  return text.replace(/,?\s*op=([a-z0-9+-]+)/i, (match, codes) => {
    const names = codes
      .split("+")
      .map((code) => ({ code, name: t(`report.op.${code}`) }))
      .filter(({ code, name }) => name && name !== `report.op.${code}`)
      .map(({ name }) => name);
    return names.length ? ` (${names.join(", ")})` : "";
  });
}

export function reportNotices(model, lang = "ru") {
  const t = translator(lang);
  const notices = [];
  if (isSimulated(model)) {
    notices.push({
      kind: "simulated",
      text: t("report.notice.simulated"),
    });
  }
  if (isAutoDetected(model)) {
    notices.push({
      kind: "autodetect",
      text: t("report.notice.autodetect"),
    });
  }
  const modified = modificationLine(model);
  if (modified) {
    notices.push({ kind: "modified", text: t("report.notice.modified", { line: localizedLine(modified, t, lang) }) });
  }
  if (summaryNotRecalculated(model)) {
    notices.push({ kind: "summary", text: t("report.notice.stale") });
  }
  return notices;
}

export function noticeText(model, lang = "ru") {
  return reportNotices(model, lang).map((n) => n.text).join(" ");
}
