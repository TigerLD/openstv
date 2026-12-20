// Auto-detection of events on a reflectogram: pure detector, SOR round trip and
// the HTTP action that replaces the event table.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_DETECTION, detectEvents, detectTrace, normalizeDetectionOptions, toSorEvents } from "../exporter/src/autodetect.mjs";
import { createSor } from "../exporter/src/generator.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { readTraceData, readTraceEvents, rewriteSor } from "../exporter/src/writer.mjs";
import { SorError } from "../exporter/src/errors.mjs";
import { detectFiles } from "../exporter/src/core.mjs";
import { fiberEndEvent, fiberLengthM, fiberVerdict } from "../exporter/src/fiber.mjs";
import { startGui } from "../exporter/src/gui.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";
import { buildWorkbook } from "../exporter/src/excel.mjs";
import { eventsCsv } from "../exporter/src/csv.mjs";

function synthetic(trace, resolutionM = 0.5) {
  return { trace: Float64Array.from(trace), resolutionM, rangeM: trace.length * resolutionM };
}

function traceWithEvents() {
  // 40 dB backscatter, one splice, one reflective connector, noise after 450 m.
  const trace = [];
  for (let i = 0; i < 1000; i++) {
    let v = 40 - 0.00035 * i;
    if (i >= 250) v -= 0.3;
    if (i >= 498 && i <= 502) v += 3;
    if (i > 900) v = 0;
    trace.push(v);
  }
  return trace;
}

test("the detector ignores a noise-only trace and an empty one", () => {
  assert.deepEqual(detectEvents(synthetic([])), []);
  assert.deepEqual(detectEvents({ trace: new Float64Array(0), resolutionM: 1 }), []);
  assert.deepEqual(detectEvents({ trace: new Float64Array(1000), resolutionM: 0.5 }), []);

  const noise = Array.from({ length: 1000 }, (_, i) => 0.02 * Math.sin(i * 12.9898));
  assert.deepEqual(detectEvents(synthetic(noise)), []);
});

test("a loss step, a reflection and the far end are found at their places", () => {
  const events = detectEvents(synthetic(traceWithEvents()));
  const loss = events.find((e) => e.type === "loss");
  assert.ok(loss, "a loss step must be reported");
  assert.ok(Math.abs(loss.distanceM - 125) <= 2, `loss at ${loss.distanceM}`);
  assert.ok(Math.abs(loss.spliceLossDb - 0.3) <= 0.06, `loss ${loss.spliceLossDb}`);

  const refl = events.find((e) => e.type === "reflection" && e.distanceM > 200 && !e.end);
  assert.ok(refl, "a reflection must be reported");
  assert.ok(Math.abs(refl.distanceM - 250) <= 2, `reflection at ${refl.distanceM}`);
  // The SOR reflection figure is the instrument-scale return loss, not the
  // height above the trend; that estimate is reported separately.
  assert.equal(refl.reflectionLossDb, null);
  assert.ok(Math.abs(refl.reflectionHeightDb - 3) <= 0.3, `reflection height ${refl.reflectionHeightDb}`);
  assert.equal(refl.reflectionPlaceholder, undefined);

  const end = events[events.length - 1];
  assert.equal(end.type, "reflection");
  assert.equal(end.end, true);
  assert.ok(end.reflectionLossDb < 0, "the far end must be reflective for SOR readers");
  assert.ok(Math.abs(end.distanceM - 450) <= 2, `end at ${end.distanceM}`);
});

test("a record that runs past the fibre end does not invent a loss step", () => {
  // The fibre stops at 790 m while the file continues to 1000 m with noise.
  const trace = [];
  for (let i = 0; i < 1000; i++) trace.push(i < 790 ? 40 - 0.0004 * i : 0);
  const events = detectEvents(synthetic(trace, 1));
  const end = events[events.length - 1];
  assert.equal(end.type, "reflection");
  assert.ok(Math.abs(end.distanceM - 790) <= 2, `end at ${end.distanceM}`);
  assert.ok(!events.some((e) => e.type === "loss" && e.distanceM > 700), "the drop into noise is not a splice");
});

test("thresholds are configurable and out-of-range values fall back to defaults", () => {
  const strict = detectEvents(synthetic(traceWithEvents()), { minLossDb: 0.5 });
  assert.ok(!strict.some((e) => e.type === "loss"), "0.3 dB is below a 0.5 dB threshold");

  const opts = normalizeDetectionOptions({ minLossDb: -1, stepSigma: "abc", smoothWindow: 4 });
  assert.equal(opts.minLossDb, DEFAULT_DETECTION.minLossDb);
  assert.equal(opts.stepSigma, DEFAULT_DETECTION.stepSigma);
  assert.equal(opts.smoothWindow % 2, 1, "window sizes stay odd");
});

test("a generated SOR trace yields the same events it was built with", () => {
  const buf = createSor({
    rangeM: 2000,
    points: 3000,
    events: [
      { distanceM: 500, spliceLossDb: 0.4, reflectionLossDb: 0 },
      { distanceM: 1200, spliceLossDb: 0.2, reflectionLossDb: -55 },
    ],
  });
  const model = toModel(parseSor(buf), "generated.sor");
  const events = detectEvents(model);

  const splice = events.find((e) => e.type === "loss");
  assert.ok(splice, "the splice must be reported");
  assert.ok(Math.abs(splice.distanceM - 500) <= 3, `splice at ${splice.distanceM}`);
  assert.ok(Math.abs(splice.spliceLossDb - 0.4) <= 0.06, `splice loss ${splice.spliceLossDb}`);

  const connector = events.find((e) => e.type === "reflection" && e.distanceM > 900 && !e.end);
  assert.ok(connector, "the reflective connector must be reported");
  assert.ok(Math.abs(connector.distanceM - 1200) <= 3, `connector at ${connector.distanceM}`);
  assert.ok(Math.abs(connector.spliceLossDb - 0.2) <= 0.06, `connector loss ${connector.spliceLossDb}`);
  assert.equal(connector.reflectionLossDb, null, "a reflection height is not an SOR return loss");

  const end = events[events.length - 1];
  assert.equal(end.type, "reflection");
  assert.equal(end.end, true);
  assert.ok(Math.abs(end.distanceM - 2000) <= 5, `end at ${end.distanceM}`);
  assert.ok(Math.abs(end.reflectionLossDb + 45) <= 1);
});

test("detected events survive a rewrite and keep a valid far end", () => {
  const buf = createSor({
    rangeM: 2000,
    points: 3000,
    events: [{ distanceM: 700, spliceLossDb: 0.6 }],
  });
  const sor = parseSor(buf);
  const model = toModel(sor, "generated.sor");
  const detected = detectEvents(model);

  const metersPerRaw = (1e-4 * 0.299792458) / sor.fxd.indexOfRefraction * 1000;
  const toRaw = (m) => Math.max(0, Math.round(Number(m) / metersPerRaw));
  const toDb1000 = (v) => Math.round(Number(v) * 1000);
  const rangeRaw = Math.max(1, Math.round(sor.fxd.rangeM / metersPerRaw));
  const events = toSorEvents(detected, { toRaw, toDb1000, rangeRaw });

  const out = rewriteSor(buf, { events: { events, summary: null } });
  const reread = readTraceEvents(out);
  assert.ok(reread, "the rewritten file must keep the event block");
  assert.equal(reread.events.length, events.length);
  assert.equal(reread.events[0].number, 1);
  assert.ok(reread.events.every((e, i) => e.number === i + 1));
  assert.ok(reread.events.every((e) => e.distanceRaw <= rangeRaw));

  const rebuilt = toModel(parseSor(out), "rebuilt.sor");
  const end = fiberEndEvent(rebuilt);
  assert.ok(end, "the far end must be recognisable");
  assert.ok(Math.abs(fiberLengthM(rebuilt) - 2000) <= 5, `length ${fiberLengthM(rebuilt)}`);
});

test("detectFiles writes a new trace and a dry run touches nothing", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-detect-files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "span.sor");
  writeFileSync(
    source,
    createSor({
      rangeM: 1000,
      points: 2000,
      events: [{ distanceM: 300, spliceLossDb: 0.35 }],
    })
  );

  const dry = detectFiles([source], { outDir: join(dir, "dry"), dryRun: true });
  assert.deepEqual(dry.errors, []);
  assert.equal(dry.written, 0);
  assert.equal(dry.planned.length, 1);
  assert.ok(!existsSync(join(dir, "dry", "span_events.sor")));

  const real = detectFiles([source], { outDir: join(dir, "out") });
  assert.deepEqual(real.errors, []);
  assert.equal(real.written, 1);
  assert.equal(real.planned[0].out, "span_events.sor");

  const reread = readTraceEvents(readFileSync(real.planned[0].path));
  assert.ok(reread);
  assert.ok(reread.events.length >= 2);
  const rebuilt = toModel(parseSor(readFileSync(real.planned[0].path)), "span_events.sor");
  assert.ok(Math.abs(fiberLengthM(rebuilt) - 1000) <= 5, `length ${fiberLengthM(rebuilt)}`);
});

test("P0.6: a detected trace is marked in SupParams and every report asks the operator to verify it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-detect-mark-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "span.sor");
  writeFileSync(
    source,
    createSor({
      rangeM: 2000,
      points: 3000,
      events: [
        { distanceM: 600, spliceLossDb: 0.45 },
        { distanceM: 1100, spliceLossDb: 0.2, reflectionLossDb: -45 },
      ],
    }),
  );

  const res = detectFiles([source], { outDir: join(dir, "out"), options: { minLossDb: 0.08 } });
  assert.deepEqual(res.errors, []);
  assert.equal(res.written, 1);
  const buf = readFileSync(res.planned[0].path);
  const model = toModel(parseSor(buf), "span_events.sor");

  // The remark names the tool, the version, the operation code and the settings.
  assert.match(model.sup.other, /автопоиск OpenSTV \d+\.\d+\.\d+, op=detect, /);
  assert.match(model.sup.other, /minLossAccept=0\.08/);
  assert.match(model.sup.other, /minReflection=1\.5/);
  assert.match(model.sup.other, /maxEvents=100/);
  assert.doesNotMatch(model.sup.other, /изменено OpenSTV/, "detection is not an edit of the instrument data");

  // A generous norm would normally pass, but an automatic table may not pass
  // or fail a link on its own: the verdict is always "check required".
  const verdict = fiberVerdict(model, 100);
  assert.equal(verdict.verdict, "требуется проверка");
  assert.match(verdict.reason, /автопоиском/);
  const enVerdict = fiberVerdict(model, 100, { lang: "en" });
  assert.equal(enVerdict.verdict, "check required");
  assert.match(enVerdict.reason, /auto-detection/i);

  const html = buildProtocol([model], { kind: "rd-4", normPerKm: 100 });
  assert.match(html, /События найдены автоматически, требуется проверка оператором\./);
  assert.match(html, />требуется проверка</);
  const enHtml = buildProtocol([model], { kind: "rd-4", normPerKm: 100, lang: "en" });
  assert.match(enHtml, /Events were found automatically; operator verification is required\./);
  assert.match(enHtml, />check required</);

  const wb = await buildWorkbook([model]);
  const cells = [];
  wb.worksheets.forEach((ws) => ws.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? "")))));
  assert.ok(cells.some((v) => v.includes("События найдены автоматически, требуется проверка оператором")), "Excel carries the notice");
  const enWb = await buildWorkbook([model], { lang: "en" });
  const enCells = [];
  enWb.worksheets.forEach((ws) => ws.eachRow((row) => row.eachCell((cell) => enCells.push(String(cell.value ?? "")))));
  assert.ok(enCells.some((v) => v.includes("Events were found automatically; operator verification is required")));

  const csv = eventsCsv([model]);
  assert.match(csv, /События найдены автоматически, требуется проверка оператором\./);
  const enCsv = eventsCsv([model], "en");
  assert.match(enCsv, /Events were found automatically; operator verification is required\./);
});

test("POST /api/event with action=detect replaces the table of a trace", async (t) => {
  const { url, token, close } = await startGui({
    port: 0,
    openBrowser: false,
    token: "detect-token",
    lang: "ru",
    langFile: "",
  });
  t.after(close);
  const dir = mkdtempSync(join(tmpdir(), "openstv-detect-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "link.sor");
  writeFileSync(
    source,
    createSor({
      rangeM: 1500,
      points: 3000,
      events: [
        { distanceM: 400, spliceLossDb: 0.5 },
        { distanceM: 1000, reflectionLossDb: -55 },
      ],
    })
  );

  const post = (path, body) =>
    fetch(`${new URL(url).origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });

  const scan = await post("/api/scan", { dir }).then((r) => r.json());
  assert.ok(scan.total >= 1, "the folder must be allowed for writes");

  const res = await post("/api/event", { file: source, action: "detect", outDir: dir });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.out.endsWith("link_events.sor"));
  assert.ok(body.events >= 3, `events: ${body.events}`);
  assert.equal(body.totalsPreserved, false, "the generated file has no instrument summary");
  assert.ok(Array.isArray(body.warnings));

  const rebuilt = toModel(parseSor(readFileSync(body.out)), "link_events.sor");
  assert.ok(rebuilt.events.length >= 3);
  assert.ok(Math.abs(rebuilt.events[0].distanceM - 400) <= 3, `first event at ${rebuilt.events[0].distanceM}`);
  const end = fiberEndEvent(rebuilt);
  assert.ok(end, "the detected table must end with a reflective event");
  assert.ok(Math.abs(fiberLengthM(rebuilt) - 1500) <= 5, `length ${fiberLengthM(rebuilt)}`);
});

test("out-of-range event fields give 400 with the field and range, and write no file", async (t) => {
  const { url, token, close } = await startGui({
    port: 0,
    openBrowser: false,
    token: "range-token",
    lang: "ru",
    langFile: "",
  });
  t.after(close);
  const dir = mkdtempSync(join(tmpdir(), "openstv-range-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "link.sor");
  writeFileSync(
    source,
    createSor({ rangeM: 1000, points: 2000, events: [{ distanceM: 300, spliceLossDb: 0.35 }] }),
  );
  const post = (path, body) =>
    fetch(`${new URL(url).origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });
  const scan = await post("/api/scan", { dir }).then((r) => r.json());
  assert.ok(scan.total >= 1);

  for (const [payload, field] of [
    [{ slopeDbPerKm: 40 }, "наклон"],
    [{ spliceLossDb: 40 }, "потери"],
    [{ reflectionLossDb: -3e6 }, "отражение"],
  ]) {
    const res = await post("/api/event", { file: source, action: "update", index: 1, event: payload, outDir: dir });
    assert.equal(res.status, 400, `${field}: ${res.status}`);
    const body = await res.json();
    assert.match(body.error, new RegExp(field));
    assert.match(body.error, /вне диапазона/);
  }
  assert.ok(!existsSync(join(dir, "link_events.sor")), "a rejected edit must not leave an output file");
});

test("toSorEvents clamps field ranges, drops absurd slopes and the writer names the field", () => {
  const buf = createSor({ rangeM: 1000, points: 1000, events: [{ distanceM: 200, spliceLossDb: 0.2 }] });
  const sor = parseSor(buf);
  const metersPerRaw = ((1e-4 * 0.299792458) / sor.fxd.indexOfRefraction) * 1000;
  const toRaw = (m) => Math.max(0, Math.round(Number(m) / metersPerRaw));
  const toDb1000 = (v) => Math.round(Number(v) * 1000);
  const rangeRaw = Math.max(1, Math.round(sor.fxd.rangeM / metersPerRaw));

  const detected = {
    events: [
      { distanceM: 200, spliceLossDb: 40, slopeDbPerKm: 5, reflectionLossDb: -100, type: "loss" },
      { distanceM: 400, spliceLossDb: 0.2, slopeDbPerKm: 40, reflectionLossDb: 0, type: "loss" },
      { distanceM: 600, spliceLossDb: 0.1, slopeDbPerKm: 1, reflectionLossDb: 0, type: "loss" },
      { distanceM: 800, spliceLossDb: 0.1, slopeDbPerKm: 1, reflectionLossDb: 0, type: "loss" },
    ],
    warnings: [],
  };
  const events = toSorEvents(detected, { toRaw, toDb1000, rangeRaw, maxEvents: 2 });
  assert.equal(events.length, 2, "maxEvents caps the table");
  assert.equal(events[0].spliceLossDb, 32767, "loss is clamped to the i16 range");
  assert.match(events[0].typeRaw, /1FFFFFLS/);
  assert.ok(events.warnings.some((w) => w.includes("наклон") && w.includes("отброшено")));
  assert.ok(events.warnings.some((w) => w.includes("потери ограничены")));
  assert.ok(events.warnings.some((w) => w.includes("больше 2")));

  const out = rewriteSor(buf, { events: { events, summary: null } });
  const reread = readTraceEvents(out);
  assert.equal(reread.events.length, 2);
  assert.equal(reread.events[0].spliceLossDb, 32767);

  const bad = { ...reread.events[0], slopeDbPerKm: 40000 };
  assert.throws(
    () => rewriteSor(buf, { events: { events: [bad], summary: null } }),
    (e) => {
      assert.ok(e instanceof SorError);
      assert.ok(!(e instanceof RangeError));
      assert.match(e.message, /slopeDbPerKm/);
      assert.match(e.message, /32767/);
      return true;
    },
  );

  const data = { ...readTraceData(buf), raw: Array.from(readTraceData(buf).raw) };
  data.raw[0] = 70000;
  assert.throws(
    () => rewriteSor(buf, { data }),
    (e) => {
      assert.ok(e instanceof SorError);
      assert.match(e.message, /DataPts\.sample\[0\]/);
      assert.match(e.message, /65535/);
      return true;
    },
  );
});

test("P0.4: 200k points are detected in under 2 s and 1M points in under 10 s", () => {
  // A 10 km span with a splice, a reflective connector, a strong loss and a
  // quiet tail, sampled at 200k and 1M points. The noise is deterministic so
  // the timings measure the detector and not the random generator.
  const make = (n) => {
    const resolutionM = 10000 / n;
    const trace = new Float64Array(n);
    let x = 0;
    for (let i = 0; i < n; i++) {
      const d = i * resolutionM;
      let v;
      if (d < 2500) v = 20 - 0.0004 * d;
      else if (d < 5000) v = 19 - 1.5;
      else if (d < 7500) v = 17 - 5;
      else if (d < 8500) v = 12 - 1;
      else v = 0;
      x = (x + 0.61803398875) % 1;
      trace[i] = v + (x - 0.5) * 0.06;
    }
    return { trace, resolutionM, rangeM: n * resolutionM };
  };
  const small = make(200000);
  const t0 = performance.now();
  const r1 = detectTrace(small);
  const dt1 = performance.now() - t0;
  assert.ok(dt1 < 2000, `200k points took ${dt1.toFixed(0)} ms`);
  assert.equal(r1.truncated, false);
  assert.ok(r1.events.filter((e) => e.distanceM > 100).length >= 3, "the steps are found");
  assert.ok(Math.abs(r1.endM - 8500) < 30, "the far end is found");

  const big = make(1000000);
  const t1 = performance.now();
  const r2 = detectTrace(big);
  const dt2 = performance.now() - t1;
  assert.ok(dt2 < 10000, `1M points took ${dt2.toFixed(0)} ms`);
  assert.equal(r2.truncated, false);
  assert.ok(r2.events.filter((e) => e.distanceM > 100).length >= 3);
  assert.ok(Math.abs(r2.endM - 8500) < 30);
});
