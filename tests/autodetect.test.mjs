// Auto-detection of events on a reflectogram: pure detector, SOR round trip and
// the HTTP action that replaces the event table.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_DETECTION, detectEvents, normalizeDetectionOptions, toSorEvents } from "../exporter/src/autodetect.mjs";
import { createSor } from "../exporter/src/generator.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { readTraceEvents, rewriteSor } from "../exporter/src/writer.mjs";
import { detectFiles } from "../exporter/src/core.mjs";
import { fiberEndEvent, fiberLengthM } from "../exporter/src/fiber.mjs";
import { startGui } from "../exporter/src/gui.mjs";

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

  const refl = events.find((e) => e.type === "reflection" && e.distanceM < 400);
  assert.ok(refl, "a reflection must be reported");
  assert.ok(Math.abs(refl.distanceM - 250) <= 2, `reflection at ${refl.distanceM}`);
  assert.ok(Math.abs(refl.reflectionLossDb + 3) <= 0.3, `reflection ${refl.reflectionLossDb}`);

  const end = events[events.length - 1];
  assert.equal(end.type, "reflection");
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

  assert.equal(events[0].type, "reflection", "the launch connector is reflective");
  assert.equal(events[0].distanceM, 0);

  const splice = events.find((e) => e.type === "loss");
  assert.ok(splice, "the splice must be reported");
  assert.ok(Math.abs(splice.distanceM - 500) <= 3, `splice at ${splice.distanceM}`);
  assert.ok(Math.abs(splice.spliceLossDb - 0.4) <= 0.06, `splice loss ${splice.spliceLossDb}`);

  const connector = events.find((e) => e.type === "reflection" && e.distanceM > 900);
  assert.ok(connector, "the reflective connector must be reported");
  assert.ok(Math.abs(connector.distanceM - 1200) <= 3, `connector at ${connector.distanceM}`);
  assert.ok(Math.abs(connector.spliceLossDb - 0.2) <= 0.06, `connector loss ${connector.spliceLossDb}`);

  const end = events[events.length - 1];
  assert.equal(end.type, "reflection");
  assert.ok(Math.abs(end.distanceM - 2000) <= 1, `end at ${end.distanceM}`);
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
  assert.ok(Math.abs(fiberLengthM(rebuilt) - 2000) <= 1);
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
  assert.ok(reread.events.length >= 3);
  const rebuilt = toModel(parseSor(readFileSync(real.planned[0].path)), "span_events.sor");
  assert.ok(Math.abs(fiberLengthM(rebuilt) - 1000) <= 1);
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
  assert.ok(body.events >= 4, `events: ${body.events}`);
  assert.equal(body.totalsPreserved, false, "the generated file has no instrument summary");

  const rebuilt = toModel(parseSor(readFileSync(body.out)), "link_events.sor");
  assert.ok(rebuilt.events.length >= 4);
  assert.equal(rebuilt.events[0].distanceM, 0);
  const end = fiberEndEvent(rebuilt);
  assert.ok(end, "the detected table must end with a reflective event");
  assert.ok(Math.abs(fiberLengthM(rebuilt) - 1500) <= 1);
});
