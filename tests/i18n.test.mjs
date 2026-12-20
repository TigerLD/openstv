import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectLang, normalizeLang, translator } from "../exporter/src/i18n.mjs";
import { renderPage, translatePage } from "../exporter/src/page.mjs";
import { parseSor, decodeEventType } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { eventsCsv } from "../exporter/src/csv.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";
import { rankBackCandidates } from "../exporter/src/bidir.mjs";
import { parseDateArg } from "../exporter/src/core.mjs";
import { fiberVerdict } from "../exporter/src/fiber.mjs";
import { reportNotices } from "../exporter/src/notices.mjs";
import { startGui } from "../exporter/src/gui.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "small.sor");

function model() {
  return toModel(parseSor(readFileSync(fixture)), "small.sor");
}

function request(port, { path = "/", method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test("language tags normalize and the first run follows the system locale", () => {
  assert.equal(normalizeLang("ru-RU"), "ru");
  assert.equal(normalizeLang("en_US"), "en");
  assert.equal(normalizeLang("de-DE"), null);
  assert.equal(normalizeLang(""), null);
  assert.equal(detectLang({ env: { OPENSTV_LANG: "en" }, locale: "ru-RU" }), "en");
  assert.equal(detectLang({ env: { LANG: "en_GB.UTF-8" }, locale: "ru-RU" }), "en");
  assert.equal(detectLang({ env: {}, locale: "de-DE" }), "ru");
  assert.equal(detectLang({ env: {}, locale: "en-US" }), "en");
});

test("the translator falls back to Russian and then to the key", () => {
  assert.equal(translator("en")("ui.menu.file"), "File");
  assert.equal(translator("ru")("ui.menu.file"), "Файл");
  assert.equal(translator("en")("missing.key"), "missing.key");
  assert.equal(translator("en")("log.eventsSaved", { file: "a.sor", n: 3, extra: "" }), "Events saved: a.sor · total 3");
});

test("the page switches to English without leaking Russian into the interface", () => {
  const ru = renderPage("ru");
  const en = renderPage("en");
  assert.match(ru, /<html lang="ru">/);
  assert.match(ru, /Файл/);
  assert.match(en, /<html lang="en">/);
  assert.match(en, /<div class="menu" data-menu><button>File<\/button>/);
  assert.match(en, /Open files/);
  assert.match(en, /Language<\/label>/);
  assert.doesNotMatch(en, /Открыть файлы/);
  // Visible markup (everything outside the script) must be fully translated.
  const markup = en.replace(/<script[\s\S]*?<\/script>/g, "");
  assert.doesNotMatch(markup, /[\u0400-\u04FF]/);
  // The client script may keep the internal `_испр` suffix and developer
  // comments (code, not UI text), but no visible interface string.
  const script = en.slice(en.indexOf("<script"), en.lastIndexOf("</script>"));
  const code = script
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  const cyrillic = [...new Set(code.match(/[\u0400-\u04FF]+/g) ?? [])].filter((s) => s !== "испр");
  assert.deepEqual(cyrillic, []);
});

test("page translation works on segments, never over the raw HTML", () => {
  const pairs = [
    ["Файл", "File"],
    ["Открыть файлы…", "Open files…"],
    ["Открыть", "Open"],
    ["дБ", "dB"],
  ];
  const html = [
    '<html lang="ru"><body>',
    '<button id="Файл" data-ru="Файл" title="Открыть файлы…">Открыть файлы…</button>',
    '<input placeholder="Файл" value="Файл" aria-label="Файл" alt="Файл" name="Файл">',
    '<p>Открыть <b>Файл</b> дБ</p>',
    '<!-- Файл -->',
    "<style>.Файл::before { content: 'Файл'; }</style>",
    '<script>const Файл = "Файл"; // Файл',
    'const re = /Файл|"Файл"/g; /* Файл */ const t = `Файл ${Файл} Открыть`;',
    "const x = a / b; // 1 / 2 Файл</script>",
    "</body></html>",
  ].join("\n");
  const en = translatePage(html, pairs);
  assert.match(en, /^<html lang="en">/);
  // Shown text and whitelisted attributes, longest phrase first.
  assert.match(en, /title="Open files…">Open files…<\/button>/);
  assert.match(en, /placeholder="File" value="File" aria-label="File" alt="File"/);
  assert.match(en, /<p>Open <b>File<\/b> dB<\/p>/);
  // Markup, ids, data attributes, comments and CSS are not interface text.
  assert.match(en, /id="Файл" data-ru="Файл"/);
  assert.match(en, /name="Файл"/);
  assert.match(en, /<!-- Файл -->/);
  assert.match(en, /<style>\.Файл::before \{ content: 'Файл'; \}<\/style>/);
  // Script: literals are translated, identifiers, comments and regexes are not.
  assert.match(en, /const Файл = "File"; \/\/ Файл/);
  assert.match(en, /const re = \/Файл\|"Файл"\/g; \/\* Файл \*\/ const t = `File \$\{Файл\} Open`;/);
  assert.match(en, /const x = a \/ b; \/\/ 1 \/ 2 Файл/);
});

test("CSV, Excel and the protocol are generated in English on request", async () => {
  const m = model();
  const csv = eventsCsv([m], "en");
  assert.match(csv, /^File;Date;Wavelength, nm;/);
  assert.doesNotMatch(csv, /Файл/);
  assert.match(csv, /Loss/);

  const wb = await buildWorkbook([m, m], { summary: true, lang: "en" });
  const names = wb.worksheets.map((ws) => ws.name);
  assert.ok(names.includes("Summary"));
  assert.ok(names.includes("Events"));
  assert.equal(wb.getWorksheet("Summary").getCell("A1").value, "File");

  const html = buildProtocol([m], { kind: "rd-6", lang: "en", normPerKm: 0.35 });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /PROTOCOL for reflectometric measurements/);
  assert.match(html, /Reflection, dB/);
  assert.doesNotMatch(html, /ПРОТОКОЛ|Отражение, дБ/);
});

test("Russian reports keep their original headings", () => {
  const m = model();
  const csv = eventsCsv([m], "ru");
  assert.match(csv, /^Файл;Дата;Длина волны, нм;/);
  const html = buildProtocol([m], { kind: "rd-6" });
  assert.match(html, /ПРОТОКОЛ рефлектометрических измерений/);
  assert.match(html, /Отражение, дБ/);
});

test("event types, pairing reasons and verdicts follow the chosen language", () => {
  assert.equal(decodeEventType("0FFFFFLS", "ru"), "Потери");
  assert.match(decodeEventType("0FFFFFLS", "en"), /^Loss/);
  assert.match(decodeEventType("17C350LE", "en"), /Reflection.*end/);

  const front = { path: "f.sor", cableId: "C1", fiberId: "2", mechanism: "x" };
  const back = {
    path: "b.sor",
    cableId: "C1",
    fiberId: "2",
    wavelengthNm: undefined,
    rangeM: undefined,
    pulseNs: undefined,
    timestamp: undefined,
  };
  const en = rankBackCandidates(front, [back], { lang: "en" });
  assert.ok(en[0].reasons.includes("the same cable"));
  assert.ok(en[0].reasons.includes("the same fibre"));
  const ru = rankBackCandidates(front, [back], { lang: "ru" });
  assert.ok(ru[0].reasons.includes("тот же кабель"));

  const m = model();
  assert.match(fiberVerdict(m, 0.35, { lang: "en" }).reason ?? "", /dB/);
  assert.match(reportNotices(m, "en")[0]?.text ?? "", /SIMULATED/);
  assert.throws(() => parseDateArg("nonsense", "en"), /cannot parse the date/);
  assert.throws(() => parseDateArg("nonsense"), /не понимаю дату/);
});

test("the GUI switches language, persists it and localizes API errors", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-lang-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const langFile = join(dir, "openstv.lang");
  const { url, token, lang, close } = await startGui({
    port: 0,
    openBrowser: false,
    token: "test-token",
    lang: "ru",
    langFile,
  });
  t.after(close);
  assert.equal(lang, "ru");
  const port = Number(new URL(url).port);
  const base = `http://127.0.0.1:${port}`;
  const post = (path, body) =>
    request(port, {
      path,
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });

  const pageRu = await request(port, { path: `/?token=${token}` });
  assert.match(pageRu.body, /<html lang="ru">/);
  assert.match(pageRu.body, /<div class="menu" data-menu><button>Файл<\/button>/);

  const switched = await post("/api/lang", { lang: "en" });
  assert.equal(switched.status, 200);
  assert.equal(JSON.parse(switched.body).lang, "en");
  assert.equal(readFileSync(langFile, "utf8").trim(), "en");

  const pageEn = await request(port, { path: `/?token=${token}` });
  assert.match(pageEn.body, /<html lang="en">/);
  assert.match(pageEn.body, /<div class="menu" data-menu><button>File<\/button>/);

  const ping = await request(port, { path: "/api/ping", headers: { "x-openstv-token": token } });
  assert.equal(JSON.parse(ping.body).lang, "en");

  const bad = await post("/api/lang", { lang: "de" });
  assert.equal(bad.status, 400);
  assert.match(JSON.parse(bad.body).error, /unsupported language/);

  const noFolder = await post("/api/scan", {});
  assert.equal(noFolder.status, 400);
  assert.match(JSON.parse(noFolder.body).error, /no folder or files/);
});

test("a saved language wins over the first-run detection", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-lang-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const langFile = join(dir, "openstv.lang");
  writeFileSync(langFile, "en\n", "utf8");
  const previous = process.env.OPENSTV_LANG;
  process.env.OPENSTV_LANG = "ru";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENSTV_LANG;
    else process.env.OPENSTV_LANG = previous;
  });
  const { token, lang, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", langFile });
  t.after(close);
  assert.equal(lang, "en");
});
