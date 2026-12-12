// Printable measurement protocols for fibre-optic links (RD 45.156-2000 style).
// Output is a self-contained HTML file that opens in Word/LibreOffice and prints
// to PDF without any external assets.
import { writeFileExclusive } from "./paths.mjs";
import { fiberVerdict } from "./fiber.mjs";
import { DASH } from "./format.mjs";
import { reportNotices } from "./notices.mjs";
import { decodeEventType } from "./sor.mjs";
import { translator } from "./i18n.mjs";

const KINDS = new Set(["rd-4", "rd-6", "pte-8"]);

function kindSpec(kind, t) {
  const id = KINDS.has(kind) ? kind : "rd-4";
  const suffix = id === "rd-4" ? "rd4" : id === "rd-6" ? "rd6" : "pte8";
  return {
    id,
    title: t(`report.protocol.${suffix}.title`),
    subtitle: t(`report.protocol.${suffix}.subtitle`),
    columns: t(`report.protocol.${suffix}.columns`).split("|"),
  };
}

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const fmtDate = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
};

// Prefer the instrument's own total loss; fall back to the computed loss
// (event splices + fibre attenuation). Both values are printed under the table
// with their source, so the reader can see where the number came from.
function minReflection(model) {
  const values = model.events.filter((e) => e.reflectionLossDb < 0).map((e) => e.reflectionLossDb);
  return values.length ? Math.min(...values) : null;
}

// Simple server-side reflectogram: downsampled polyline in a 900x260 viewBox.
function traceSvg(model, t, width = 900, height = 260) {
  const trace = model.trace || [];
  if (trace.length < 2) return "";
  const pad = { l: 46, r: 12, t: 12, b: 26 };
  // Math.min(...trace) overflows the call stack on long traces (millions of
  // points), so the bounds are scanned in a loop.
  let min = trace[0];
  let max = trace[0];
  for (let i = 1; i < trace.length; i++) {
    const v = trace[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const n = trace.length;
  const step = Math.max(1, Math.ceil(n / 1600));
  const pts = [];
  for (let i = 0; i < n; i += step) {
    const x = pad.l + (i / (n - 1)) * (width - pad.l - pad.r);
    const y = pad.t + (1 - (trace[i] - min) / span) * (height - pad.t - pad.b);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const grid = [];
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + (height - pad.t - pad.b) * i / 4;
    grid.push(`<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${width - pad.r}" y2="${y.toFixed(1)}" stroke="#e6ecf5"/>`);
  }
  const km = (model.rangeM / 1000).toFixed(3);
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg">
<rect x="0" y="0" width="${width}" height="${height}" fill="#fbfcfe"/>
${grid.join("")}
<polyline points="${pts.join(" ")}" fill="none" stroke="#1f6feb" stroke-width="1.2"/>
<text x="${pad.l}" y="${height - 8}" font-size="11" fill="#65758b">0 ${t("unit.km")}</text>
<text x="${width - pad.r}" y="${height - 8}" font-size="11" fill="#65758b" text-anchor="end">${km} ${t("unit.km")}</text>
</svg>`;
}

function header({ org, object, cable, date, instrument }, t) {
  return `<table class="head">
<tr><td class="label">${t("report.protocol.org")}</td><td>${esc(org)}</td><td class="label">${t("report.protocol.date")}</td><td>${esc(date)}</td></tr>
<tr><td class="label">${t("report.protocol.object")}</td><td>${esc(object)}</td><td class="label">${t("report.protocol.cable")}</td><td>${esc(cable)}</td></tr>
<tr><td class="label">${t("report.protocol.instrument")}</td><td colspan="3">${esc(instrument)}</td></tr>
</table>`;
}

function signatures(t) {
  return `<table class="sign">
<tr><td>${t("report.protocol.checkedBy")}</td><td class="line"></td><td class="small">${t("report.protocol.signature")}</td></tr>
<tr><td>${t("report.protocol.checked")}</td><td class="line"></td><td class="small">${t("report.protocol.signature")}</td></tr>
</table>`;
}

export function buildProtocol(models, opts = {}) {
  const lang = opts.lang ?? "ru";
  const t = translator(lang);
  const spec = kindSpec(opts.kind, t);
  const date = opts.date || fmtDate(new Date());
  const normPerKm = Number(opts.normPerKm) > 0 ? Number(opts.normPerKm) : null;
  const instrument = models.length
    ? [models[0].sup.supplier, models[0].sup.otdr]
        .map((v) => String(v ?? "").trim())
        .filter(Boolean)
        .join(" ") || "OTDR"
    : "";

  const rows = [];
  models.forEach((m, i) => {
    const result = fiberVerdict(m, normPerKm, { endEventLoss: opts.endEventLoss, lang });
    const km = result.lengthM == null ? null : result.lengthM / 1000;
    const kmText = km == null ? "—" : km.toFixed(3);
    const loss = result.mainDb;
    const lossText = loss == null ? "—" : loss.toFixed(2);
    const lowerText = result.lowerDb == null ? DASH : result.lowerDb.toFixed(2);
    const upperText = result.upperDb == null ? DASH : result.upperDb.toFixed(2);
    const norm = result.normDb;
    const verdict = result.verdict;
    if (spec.id === "rd-6") {
      const refl = minReflection(m);
      rows.push(`<tr>
<td>${i + 1}</td><td>${esc(m.gen.fiberId)}</td><td>${kmText}</td>
<td>${m.events.length}</td><td>${lossText}</td>
<td>${lowerText}</td><td>${upperText}</td>
<td>${norm == null ? "—" : norm.toFixed(2)}</td>
<td>${refl == null ? "—" : refl.toFixed(1)}</td>
<td>${verdict}</td></tr>`);
    } else {
      rows.push(`<tr>
<td>${i + 1}</td><td>${esc(m.gen.fiberId)}</td><td>${kmText}</td>
<td>${lossText}</td><td>${lowerText}</td><td>${upperText}</td>
<td>${norm == null ? "—" : norm.toFixed(2)}</td>
<td>${verdict}</td></tr>`);
    }
  });

  const details = spec.id === "rd-6"
    ? models.map((m, i) => {
        const evRows = m.events.map((e) => `<tr>
<td>${e.number}</td><td>${(e.distanceM / 1000).toFixed(3)}</td><td>${esc(decodeEventType(e.typeRaw, lang))}</td>
<td>${e.spliceLossDb == null ? DASH : e.spliceLossDb.toFixed(2)}</td><td>${e.reflectionLossDb == null ? DASH : e.reflectionLossDb.toFixed(1)}</td>
<td>${e.slopeDbPerKm == null ? DASH : e.slopeDbPerKm.toFixed(3)}</td><td>${esc(e.comment)}</td></tr>`).join("");
        const detailsHeaders = t("report.protocol.details.headers")
          .split("|")
          .map((h) => `<th>${esc(h)}</th>`)
          .join("");
        return `<section class="trace">
<h3>${i + 1}. ${esc(m.file)}</h3>
<div class="traceMeta">${t("report.protocol.measurementDate", {
  date: esc(fmtDate(m.date)),
  wave: m.wavelengthNm,
  pulse: m.pulseNs.join("/"),
  ior: m.ior.toFixed(4),
  fiber: esc(m.gen.fiberId),
})}</div>
${traceSvg(m, t)}
<table class="grid"><thead><tr>${detailsHeaders}</tr></thead><tbody>${evRows}</tbody></table>
</section>`;
      }).join("")
    : "";

  const sources = new Set(models.map((m) => fiberVerdict(m, null, { endEventLoss: opts.endEventLoss, lang }).mainSource));
  const lossNote = !models.length || !sources.has("instrument")
    ? t("report.protocol.lossNote.computed")
    : sources.has("computed")
      ? t("report.protocol.lossNote.mixed")
      : t("report.protocol.lossNote.instrument");
  const lossValues = models.map((m, i) => {
    const r = fiberVerdict(m, null, { endEventLoss: opts.endEventLoss, lang });
    const parts = [];
    if (r.instrumentDb != null) {
      parts.push(t("report.protocol.lossValue.instrument", { value: r.instrumentDb.toFixed(3) }));
    }
    if (r.computedDb != null) {
      parts.push(t(r.computedIncomplete
        ? "report.protocol.lossValue.computedIncomplete"
        : "report.protocol.lossValue.computed", { value: r.computedDb.toFixed(3) }));
    }
    if (r.endEventLossDb != null && r.endEventLossDb !== 0) {
      const choice =
        r.endEventLossChoice === "include"
          ? t("report.protocol.endLoss.included")
          : r.endEventLossChoice === "exclude"
            ? t("report.protocol.endLoss.excluded")
            : t("report.protocol.endLoss.unset");
      parts.push(
        t("report.protocol.lossValue.endLoss", {
          value: r.endEventLossDb.toFixed(3),
          choice,
        })
      );
    }
    if (parts.length === 0) parts.push(t("report.protocol.lossValue.none"));
    return `${i + 1}) ${parts.join(", ")}`;
  }).join("; ");
  const endEventPending = models.some(
    (m) => fiberVerdict(m, null, { endEventLoss: opts.endEventLoss, lang }).endEventLossPending
  );
  const endEventNote = endEventPending ? t("report.protocol.endEventNote") : "";
  const verdictNotes = models
    .map((m, i) => {
      const r = fiberVerdict(m, normPerKm, { endEventLoss: opts.endEventLoss, lang });
      return r.reason ? `${i + 1}) ${r.reason}` : null;
    })
    .filter(Boolean)
    .join("; ");

  const notices = [...new Set(models.flatMap((m) => reportNotices(m, lang).map((n) => n.text)))];
  const noticeBlocks = notices
    .map((text) => `<div class="alert">${esc(text)}</div>`)
    .join("\n");
  // The length in the table is the instrument's own value: it depends on the
  // refractive index written in the file, not on a tape measure. The protocol
  // names that index and reminds the reader that cable length includes slack.
  const iorValues = [...new Set(models.map((m) => Number(m.ior).toFixed(4)).filter((v) => v !== "NaN"))];
  const iorNote = iorValues.length
    ? `<div class="note">${t("report.protocol.iorUsed", { values: iorValues.join(", ") })}</div>`
    : "";
  const fiberLengthNote = models.length
    ? `<div class="note">${t("report.protocol.fiberLengthNote")}</div>`
    : "";

  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<title>${esc(spec.subtitle)} · ${esc(opts.object || t("report.protocol.protocolWord"))}</title>
<style>
  @page { size: A4; margin: 15mm 12mm; }
  body { margin:0; color:#000; font:11pt/1.35 "Times New Roman", serif; }
  h1 { font-size:14pt; text-align:center; margin:0 0 2px; text-transform:uppercase; }
  h2 { font-size:11.5pt; text-align:center; margin:0 0 12px; font-weight:normal; }
  h3 { font-size:11pt; margin:14px 0 4px; }
  table { border-collapse:collapse; width:100%; table-layout:fixed; }
  th, td { border:1px solid #000; padding:3px 5px; vertical-align:top; overflow-wrap:anywhere; }
  th { background:#eef2f7; font-weight:600; text-align:center; }
  table.head td { border:1px solid #000; }
  table.head .label { width:22%; background:#f4f6f9; }
  .traceMeta { font-size:9.5pt; color:#333; margin-bottom:4px; }
  .trace { page-break-inside:avoid; margin-bottom:14px; }
  .trace svg { border:1px solid #999; margin:4px 0 6px; }
  .trace table.grid { font-size:9pt; }
  table.sign { margin-top:22px; border:none; }
  table.sign td { border:none; padding:8px 4px; }
  table.sign .line { border-bottom:1px solid #000; width:38%; }
  table.sign .small { color:#555; font-size:8.5pt; }
  .note { font-size:9pt; color:#444; margin-top:10px; }
  .alert { border:2px solid #b00020; color:#b00020; background:#fff4f4; padding:6px 10px;
           margin:8px 0; font-weight:bold; text-align:center; }
  @media print { .trace { page-break-inside:avoid; } }
</style></head><body>
<h1>${esc(spec.title)}</h1>
<h2>${esc(spec.subtitle)} · ${esc(t("report.protocol.doc"))}</h2>
${header({ org: opts.org, object: opts.object, cable: opts.cable, date, instrument }, t)}
${noticeBlocks}
<table class="grid"><thead><tr>${spec.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
<tbody>${rows.join("") || `<tr><td colspan="${spec.columns.length}">${t("report.protocol.noData")}</td></tr>`}</tbody></table>
<div class="note">${normPerKm == null
  ? t("report.protocol.normNotSet")
  : t("report.protocol.normSet", { norm: normPerKm.toFixed(2) })}
${lossNote}
<div class="note">${t("report.protocol.lossPrefix", { values: lossValues })}${endEventNote}</div>
${iorNote}
${fiberLengthNote}
${verdictNotes ? `<div class="note">${t("report.protocol.bounds", { reasons: verdictNotes })}</div>` : ""}</div>
${details}
${signatures(t)}
<div class="note">${t("report.protocol.generated")}</div>
</body></html>`;
}

export function writeProtocol(path, models, opts = {}) {
  const html = buildProtocol(models, opts);
  return writeFileExclusive(path, html, "utf8");
}
