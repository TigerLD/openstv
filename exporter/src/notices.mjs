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

export function summaryNotRecalculated(model) {
  const line = modificationLine(model);
  return line !== null && /правка событий|правка потерь/i.test(line);
}

// The last "изменено OpenSTV ..." entry, so the report can name the operation.
export function modificationLine(model) {
  const other = String(model?.sup?.other ?? "");
  const matches = other.match(/изменено OpenSTV[^;\r\n]*/gi);
  return matches && matches.length ? matches[matches.length - 1].trim() : null;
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
  const modified = modificationLine(model);
  if (modified) {
    notices.push({ kind: "modified", text: t("report.notice.modified", { line: modified }) });
  }
  if (summaryNotRecalculated(model)) {
    notices.push({ kind: "summary", text: t("report.notice.stale") });
  }
  return notices;
}

export function noticeText(model, lang = "ru") {
  return reportNotices(model, lang).map((n) => n.text).join(" ");
}
