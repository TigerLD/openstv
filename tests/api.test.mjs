// API-level checks for the operations that write new traces and reports.
// They go through the real HTTP server so route wiring and path checks are
// exercised together with the writers.
import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { startGui } from "../exporter/src/gui.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { readTraceData } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));

async function setup(t) {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const dir = mkdtempSync(join(tmpdir(), "openstv-api-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "trace.sor");
  copyFileSync(join(here, "fixtures", "small.sor"), source);
  const post = (path, body) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });
  const scan = await post("/api/scan", { dir }).then((r) => r.json());
  assert.ok(scan.total >= 1, "the working folder must be allowed for writes");
  return { base, token, dir, source, post };
}

test("a registry JSON file is validated and written inside allowed folders", async (t) => {
  const { dir, post } = await setup(t);
  const out = join(dir, "registries.json");
  const data = { version: 1, otdr: [{ maker: "EXFO", model: "FTB-200", wavelengthNm: 1550, ior: 1.4682 }], cables: [] };
  const ok = await post("/api/registries", { out, json: JSON.stringify(data) });
  assert.equal(ok.status, 200);
  assert.ok(existsSync(out));
  assert.equal(JSON.parse(readFileSync(out, "utf8")).otdr[0].model, "FTB-200");

  const bad = await post("/api/registries", { out, json: "{not json" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /JSON/);

  const outside = await post("/api/registries", { out: join(dir, "..", "escape.json"), json: JSON.stringify(data) });
  assert.equal(outside.status, 403);
  assert.match((await outside.json()).error, /вне/);
});

test("a PNG screenshot is validated and written inside allowed folders", async (t) => {
  const { dir, post } = await setup(t);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const out = join(dir, "chart.png");
  const ok = await post("/api/screenshot", { out, dataUrl: png });
  assert.equal(ok.status, 200);
  assert.ok(existsSync(out));
  assert.ok(readFileSync(out).length > 0);

  const bad = await post("/api/screenshot", { out, dataUrl: "data:text/plain;base64,AAAA" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /PNG/);

  const outside = await post("/api/screenshot", { out: join(dir, "..", "escape.png"), dataUrl: png });
  assert.equal(outside.status, 403);
  assert.match((await outside.json()).error, /вне/);
});

test("measurement parameters are written into the trace", async (t) => {
  const { dir, source, post } = await setup(t);
  const outDir = join(dir, "measured");
  const res = await post("/api/measure", {
    files: [source],
    outDir,
    ior: 1.5,
    pulseNs: 20,
    averagingTimeS: 5,
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.written, 1);
  assert.deepEqual(payload.errors, []);

  const parsed = parseSor(readFileSync(join(outDir, "trace.sor")));
  assert.equal(parsed.fxd.indexOfRefraction.toFixed(5), "1.50000");
  assert.equal(parsed.fxd.pulseWidths[0], 20);
  assert.equal(parsed.fxd.averagingTimeS, 5);
  assert.equal(parsed.checksum.match, true);

  // The same output name must not be overwritten on a second run.
  const again = await post("/api/measure", { files: [source], outDir, ior: 1.5 });
  assert.equal(again.status, 200);
  const second = await again.json();
  assert.equal(second.written, 0);
  assert.match(second.errors[0].error, /уже существует/);
});

test("a dropped folder is expanded like a folder scan", async (t) => {
  const { dir, post } = await setup(t);
  copyFileSync(join(dir, "trace.sor"), join(dir, "trace-reverse.sor"));
  const res = await post("/api/scan", { files: [dir] });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.total, 2);
  assert.equal(payload.foundTotal, 2);
});

test("the reverse trace is found automatically by cable, fibre and length", async (t) => {
  const { dir, source, post } = await setup(t);
  const reverse = join(dir, "trace-reverse.sor");
  copyFileSync(source, reverse);
  const res = await post("/api/bidir", { file: source });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.pickedBy, "auto");
  assert.equal(payload.back.path, reverse);
  assert.ok(payload.candidate.reasons.includes("то же волокно"));

  const manual = await post("/api/bidir", { file: source, backFile: reverse });
  assert.equal(manual.status, 200);
  assert.equal((await manual.json()).pickedBy, "manual");
});

test("denoise changes only the selected span and keeps the CRC", async (t) => {
  const { dir, source, post } = await setup(t);
  const before = parseSor(readFileSync(source));
  const res = await post("/api/denoise", { file: source, aM: 100, bM: 300, width: 31, outDir: dir });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.width, 31);

  const after = parseSor(readFileSync(payload.out));
  assert.equal(after.checksum.match, true);
  assert.equal(after.data.raw[0], before.data.raw[0], "points before the span stay untouched");
  const last = after.data.raw.length - 1;
  assert.equal(after.data.raw[last], before.data.raw[last], "points after the span stay untouched");
  const span = after.data.raw.slice(10, 200);
  assert.notDeepEqual(span, before.data.raw.slice(10, 200));
});

test("visual editing only moves the requested points", async (t) => {
  const { dir, source, post } = await setup(t);
  const data = readTraceData(readFileSync(source));
  const resolution = parseSor(readFileSync(source)).fxd.resolutionM;
  const index = Math.min(50, data.n - 1);
  const distanceM = index * resolution;

  const res = await post("/api/setpoint", {
    file: source,
    points: [{ distanceM, levelDb: 10 }],
    outDir: dir,
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.changed, 1);

  const edited = readTraceData(readFileSync(payload.out));
  assert.notEqual(edited.raw[index], data.raw[index]);
  assert.equal(edited.raw[index + 1], data.raw[index + 1]);
  assert.equal(parseSor(readFileSync(payload.out)).checksum.match, true);
});

test("batch transform applies fields, numbering and the name template", async (t) => {
  const { dir, source, post } = await setup(t);
  const outDir = join(dir, "transformed");
  const res = await post("/api/transform", {
    files: [source],
    outDir,
    fiberStart: 7,
    cable: "NEW-CABLE",
    pulseNs: 20,
    averagingTimeS: 5,
    template: "{fiber}_{name}.{ext}",
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.written, 1);
  assert.deepEqual(payload.errors, []);

  const parsed = parseSor(readFileSync(join(outDir, "7_trace.sor")));
  assert.equal(parsed.gen.fiberId, "7");
  assert.equal(parsed.gen.cableId, "NEW-CABLE");
  assert.equal(parsed.fxd.pulseWidths[0], 20);
  assert.equal(parsed.fxd.averagingTimeS, 5);
  assert.equal(parsed.checksum.match, true);

  // {EXT} keeps the extension upper-case, as some tools expect .SOR.
  const upperDir = join(dir, "upper");
  const upper = await post("/api/transform", {
    files: [source],
    outDir: upperDir,
    template: "{fiber}{EXT}",
  });
  assert.equal(upper.status, 200);
  assert.ok(existsSync(join(upperDir, "1.SOR")));
});

test("bidirectional comparison pairs the loss of both directions", async (t) => {
  const { source, post } = await setup(t);
  // The same trace serves as both directions: every event must pair with itself.
  const res = await post("/api/bidir", { file: source, backFile: source });
  assert.equal(res.status, 200);
  const payload = await res.json();
  const events = parseSor(readFileSync(source)).events.events;
  assert.equal(payload.pairs.length, events.length);
  for (const pair of payload.pairs) {
    assert.equal(pair.backwardLossDb, pair.forwardLossDb);
    assert.equal(pair.averageLossDb, Number(pair.forwardLossDb.toFixed(3)));
  }
});

test("editing operations record a modification line in SupParams.other", async (t) => {
  const { dir, source, post } = await setup(t);
  const calls = [
    ["/api/setpoint", { file: source, points: [{ distanceM: 100, levelDb: 10 }], outDir: dir }, "op=visual"],
    ["/api/denoise", { file: source, aM: 100, bM: 300, width: 31, outDir: dir }, "op=denoise"],
    ["/api/crop", { file: source, aM: 100, bM: 400, outDir: dir }, "op=crop"],
    ["/api/event", { file: source, action: "update", index: 2, event: { spliceLossDb: 0.25 }, outDir: dir }, "op=event-edit"],
  ];
  for (const [path, body, operation] of calls) {
    const res = await post(path, body);
    assert.equal(res.status, 200, path);
    const { out } = await res.json();
    const other = parseSor(readFileSync(out)).sup.other;
    assert.match(other, new RegExp(`изменено OpenSTV [^,]+, [^,]+, ${operation}`), path);
  }
});

test("protocol, span report and exports are produced through the API", async (t) => {
  const { dir, source, post } = await setup(t);

  const protocolPath = join(dir, "protocol.html");
  const protocol = await post("/api/protocol", { files: [source], out: protocolPath, kind: "rd-4" });
  assert.equal(protocol.status, 200);
  const html = readFileSync(protocolPath, "utf8");
  assert.match(html, /ПРОТОКОЛ/);
  assert.match(html, /норма не задана/i);

  const spanPath = join(dir, "span.xlsx");
  const span = await post("/api/span", { files: [source], out: spanPath, eventA: 1, eventB: 2 });
  assert.equal(span.status, 200);
  const xlsx = readFileSync(spanPath);
  assert.equal(xlsx.subarray(0, 2).toString("latin1"), "PK");
  assert.ok(xlsx.length > 1000);

  // The same span can be selected by distance instead of event number.
  const spanByDistancePath = join(dir, "span-by-distance.xlsx");
  const spanByDistance = await post("/api/span", {
    files: [source],
    out: spanByDistancePath,
    eventA: { distanceM: 0, toleranceM: 5 },
    eventB: { distanceM: 500.008, toleranceM: 5 },
  });
  assert.equal(spanByDistance.status, 200);
  const byDistance = await spanByDistance.json();
  assert.equal(byDistance.eventA.distanceM, 0);
  assert.equal(byDistance.eventB.distanceM, 500.008);
  assert.ok(readFileSync(spanByDistancePath).length > 1000);

  const csvPath = join(dir, "events.csv");
  const csv = await post("/api/export", { files: [source], type: "csv", out: csvPath });
  assert.equal(csv.status, 200);
  const text = readFileSync(csvPath, "utf8");
  assert.match(text, /Файл;Дата;/);
  assert.match(text, /trace\.sor/);
});

test("M-13: an unreadable subfolder is returned as a scan warning", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-scan-warn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ok = join(dir, "ok");
  const locked = join(dir, "locked");
  mkdirSync(ok);
  mkdirSync(locked);
  copyFileSync(join(here, "fixtures", "small.sor"), join(ok, "trace.sor"));
  const readdir = (p, ...args) => {
    if (String(p) === locked) {
      const error = new Error("access denied");
      error.code = "EACCES";
      throw error;
    }
    return readdirSync(p, ...args);
  };
  const { url, token, close } = await startGui({
    port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "", collectOptions: { readdir },
  });
  t.after(close);
  const res = await fetch(`${new URL(url).origin}/api/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ dir }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.rows.length, 1);
  assert.equal(body.rows[0].file, "trace.sor");
  assert.equal(body.warnings.length, 1);
  assert.equal(body.warnings[0].file, locked);
  assert.match(body.warnings[0].warning, /папка недоступна \(EACCES\)/);
});

test("P0.8: a picked file in a drive root and a drive-root scan need explicit confirmation", async (t) => {
  const { post } = await setup(t);
  const root = parse(resolve(tmpdir())).root;
  const picked = join(root, "openstv-no-such-file.sor");
  const refused = await post("/api/scan", { files: [picked] });
  assert.equal(refused.status, 400);
  const body = await refused.json();
  assert.equal(body.code, "confirmRoot");
  assert.match(body.error, /требует явного подтверждения/);

  // The directory form returns the same machine-readable code for the UI.
  const dirRefused = await post("/api/scan", { dir: root });
  assert.equal(dirRefused.status, 400);
  assert.equal((await dirRefused.json()).code, "confirmRoot");

  // With the explicit confirmation the same picked path is accepted (there is
  // nothing to read there, so the result is an empty list, not an error).
  const confirmed = await post("/api/scan", { files: [picked], confirmRoot: true });
  assert.equal(confirmed.status, 200);
  assert.deepEqual((await confirmed.json()).rows, []);
});
