// Regression tests for the independent review. Every API item goes through the
// real local HTTP server, so route wiring, tokens and path checks are included.
import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { startGui } from "../exporter/src/gui.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { readTraceEvents, rewriteSor } from "../exporter/src/writer.mjs";
import { parseArgs } from "../exporter/src/args.mjs";
import { crc16, CRC_VARIANTS, checksumRangeEnd, detectChecksumVariant } from "../exporter/src/blocks.mjs";
import { collect } from "../exporter/src/core.mjs";
import { createSor } from "../exporter/src/generator.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { writePrivateFile } from "../exporter/src/instance.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const cli = join(repo, "exporter", "cli.mjs");
const smallFixture = join(here, "fixtures", "small.sor");
const crossFixture = join(here, "fixtures-real", "cross-1_1310_047.sor");
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function eventCount(file) {
  return parseSor(readFileSync(file)).events.events.length;
}

async function setup(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review-"));
  const started = await startGui({
    port: 0,
    openBrowser: false,
    token: "review-token",
    lang: "ru",
    langFile: "",
    profileDir: dir,
    ...options,
  });
  t.after(() => started.close());
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = new URL(started.url).origin;
  const source = join(dir, "trace.sor");
  copyFileSync(smallFixture, source);
  const post = (path, body) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": started.token },
      body: JSON.stringify(body),
    });
  const scan = await post("/api/scan", { dir });
  assert.equal(scan.status, 200);
  assert.ok((await scan.json()).total >= 1);
  return { dir, source, post, base, token: started.token };
}

test("P0: deleting an event rebuilds the file without it and reports the new count", async (t) => {
  const { dir, source, post } = await setup(t);
  const added = await post("/api/event", { file: source, action: "add", event: { distanceM: 100, spliceLossDb: 0.1 } });
  assert.equal(added.status, 200);
  const three = (await added.json()).out;
  assert.equal(eventCount(three), 3);

  const res = await post("/api/event", { file: three, action: "delete", index: 2 });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.events, 2, "the response counts the remaining events");
  assert.equal(eventCount(payload.out), 2, "the written file really has two events");
  assert.notEqual(resolve(payload.out), resolve(three));
});

test("P0: a bidirectional average is null when one side has no loss value", async (t) => {
  const { dir, post } = await setup(t);
  const front = join(dir, "cross-front.sor");
  const back = join(dir, "cross-back.sor");
  copyFileSync(crossFixture, front);
  copyFileSync(crossFixture, back);
  const res = await post("/api/bidir", { file: front, backFile: back });
  assert.equal(res.status, 200);
  const payload = await res.json();
  const unknown = payload.pairs.filter((p) => p.forwardLossDb == null);
  assert.ok(unknown.length > 0, "the fixture has an unknown event loss");
  for (const pair of unknown) assert.equal(pair.averageLossDb, null);
  assert.ok(!payload.pairs.some((p) => p.forwardLossDb == null && p.averageLossDb === 0));
});

test("P1: screenshot and registry writes never replace a file and refuse a symlink", async (t) => {
  const { dir, post } = await setup(t);
  const out = join(dir, "chart.png");
  writeFileSync(out, "keep-me");
  const first = await post("/api/screenshot", { out, dataUrl: png });
  assert.equal(first.status, 200);
  const saved = await first.json();
  assert.notEqual(resolve(saved.out), resolve(out), "a new name is chosen");
  assert.equal(readFileSync(out, "utf8"), "keep-me", "the original bytes are untouched");
  assert.ok(existsSync(saved.out));

  const reg = join(dir, "registries.json");
  writeFileSync(reg, "original");
  const regSaved = await post("/api/registries", { out: reg, json: JSON.stringify({ otdr: [], cables: [] }) });
  assert.equal(regSaved.status, 200);
  const regOut = await regSaved.json();
  assert.notEqual(resolve(regOut.out), resolve(reg));
  assert.equal(readFileSync(reg, "utf8"), "original");

  const outsideDir = mkdtempSync(join(tmpdir(), "openstv-review-outside-"));
  t.after(() => rmSync(outsideDir, { recursive: true, force: true }));
  const outside = join(outsideDir, "outside.txt");
  writeFileSync(outside, "outside-data");
  const link = join(dir, "link.png");
  try {
    symlinkSync(outside, link, "file");
  } catch (e) {
    if (e.code === "EPERM" || e.code === "EACCES") {
      t.skip("file symlinks need Developer Mode or an elevated account on Windows");
      return;
    }
    throw e;
  }
  assert.ok(lstatSync(link).isSymbolicLink());
  const refused = await post("/api/screenshot", { out: link, dataUrl: png });
  assert.equal(refused.status, 400);
  assert.equal(readFileSync(outside, "utf8"), "outside-data", "the link target is not modified");

  const regLink = join(dir, "link.json");
  symlinkSync(outside, regLink, "file");
  const regRefused = await post("/api/registries", { out: regLink, json: JSON.stringify({ otdr: [], cables: [] }) });
  assert.equal(regRefused.status, 400);
  assert.equal(readFileSync(outside, "utf8"), "outside-data", "the registry link target is not modified");
});

test("P2: creation rejects text in a numeric event field", async (t) => {
  const { dir, post } = await setup(t);
  const res = await post("/api/create", {
    outDir: dir,
    rangeM: 1000,
    points: 300,
    events: [{ distanceM: 100, spliceLossDb: "abc" }],
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /числ/i);
});

test("P0: a null event loss makes the computed total incomplete, not zero", async () => {
  const { fiberLoss, fiberComputedLoss } = await import("../exporter/src/fiber.mjs");
  const model = {
    events: [
      { number: 1, distanceM: 0, spliceLossDb: 0, reflectionLossDb: -55, slopeDbPerKm: 0.3, typeRaw: "1FFFFFLS" },
      { number: 2, distanceM: 1000, spliceLossDb: null, reflectionLossDb: -40, slopeDbPerKm: 0.3, typeRaw: "1FFFFFLS" },
      { number: 3, distanceM: 2000, spliceLossDb: 0, reflectionLossDb: -45, slopeDbPerKm: 0, typeRaw: "1FFFFFLS" },
    ],
    summary: null,
  };
  const computed = fiberComputedLoss(model);
  assert.equal(computed.incomplete, true);
  assert.ok(computed.db > 0.5);
  const loss = fiberLoss(model);
  assert.equal(loss.computedIncomplete, true);
});

test("P1: repeated edits pick _2, _3 instead of failing or re-stripping the suffix", async (t) => {
  const { dir, source, post } = await setup(t);
  const first = await post("/api/event", { file: source, action: "add", event: { distanceM: 200, spliceLossDb: 0.2 } });
  assert.equal(first.status, 200);
  const firstOut = (await first.json()).out;
  const second = await post("/api/event", { file: source, action: "add", event: { distanceM: 300, spliceLossDb: 0.3 } });
  assert.equal(second.status, 200);
  const secondOut = (await second.json()).out;
  assert.notEqual(resolve(firstOut), resolve(secondOut));
  assert.equal(eventCount(firstOut), 3);
  assert.equal(eventCount(secondOut), 3);

  const updated = await post("/api/event", { file: firstOut, action: "update", index: 2, event: { comment: "second edit" } });
  assert.equal(updated.status, 200);
  const updatedOut = (await updated.json()).out;
  assert.notEqual(resolve(updatedOut), resolve(firstOut));
  assert.ok(existsSync(updatedOut));
  assert.ok(readdirSync(dir).filter((n) => n.endsWith(".sor")).length >= 4);
});

test("P1: CLI inspect prints dashes for sentinel values and five-digit IOR", (t) => {
  const run = spawnSync(process.execPath, [cli, "inspect", crossFixture], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /потери — дБ/);
  assert.match(run.stdout, /n=1\.\d{5}/);

  // 32767 is the i16 saturation sentinel; write it into a real trace and make
  // sure inspect does not multiply it into 32.767.
  const dir = mkdtempSync(join(tmpdir(), "openstv-review-sentinel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(smallFixture);
  const evs = readTraceEvents(source);
  evs.events[1].slopeDbPerKm = 32767;
  const file = join(dir, "sentinel.sor");
  writeFileSync(file, rewriteSor(source, { events: { events: evs.events, summary: evs.summary } }));
  const saturated = spawnSync(process.execPath, [cli, "inspect", file], { encoding: "utf8" });
  assert.equal(saturated.status, 0, saturated.stderr);
  assert.match(saturated.stdout, /наклон — дБ\/км/);
});

test("P2: non-numeric event values are rejected with 400, not written as zero", async (t) => {
  const { source, post } = await setup(t);
  for (const action of ["add", "update"]) {
    const body = action === "add"
      ? { file: source, action, event: { distanceM: 300, spliceLossDb: "abc" } }
      : { file: source, action, index: 1, event: { reflectionLossDb: "NaN" } };
    const res = await post("/api/event", body);
    assert.equal(res.status, 400, `${action} must reject text`);
    assert.match((await res.json()).error, /числ/i);
  }
});

test("P2: a dropped single file allows edits next to it without outDir", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review-drop-"));
  const deep = join(dir, "deep", "inner");
  mkdirSync(deep, { recursive: true });
  const source = join(deep, "dropped.sor");
  copyFileSync(smallFixture, source);
  const deep2 = join(dir, "other");
  mkdirSync(deep2, { recursive: true });
  const secondSource = join(deep2, "dropped2.sor");
  copyFileSync(smallFixture, secondSource);
  const started = await startGui({ port: 0, openBrowser: false, token: "review-token", lang: "ru", langFile: "", profileDir: dir });
  t.after(() => started.close());
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = new URL(started.url).origin;
  const post = (path, body) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": started.token },
      body: JSON.stringify(body),
    });
  const scan = await post("/api/scan", { files: [source] });
  assert.equal(scan.status, 200);
  const res = await post("/api/event", { file: source, action: "add", event: { distanceM: 100, spliceLossDb: 0.1 } });
  assert.equal(res.status, 200);
  assert.equal(dirname((await res.json()).out), resolve(deep));

  // Several dropped files from different folders each allow their own folder.
  const scanBoth = await post("/api/scan", { files: [source, secondSource] });
  assert.equal(scanBoth.status, 200);
  const other = await post("/api/event", { file: secondSource, action: "add", event: { distanceM: 100, spliceLossDb: 0.1 } });
  assert.equal(other.status, 200);
  assert.equal(dirname((await other.json()).out), resolve(deep2));
});

test("P2: the CRC table matches the bitwise reference and is fast enough", () => {
  const reference = (buf, init = 0xffff) => {
    let crc = init & 0xffff;
    for (const b of buf) {
      crc ^= b << 8;
      for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc;
  };
  const dirs = [join(here, "fixtures-public"), join(here, "fixtures-real")];
  let checked = 0;
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!/\.(sor|msor|csor|trc)$/i.test(name)) continue;
      const file = join(dir, name);
      const buf = readFileSync(file);
      const sor = parseSor(buf);
      if (!sor.checksum || sor.checksum.truncated) continue;
      for (const [variant, spec] of Object.entries(CRC_VARIANTS)) {
        const end = checksumRangeEnd(sor.blocks.Cksum, variant);
        assert.equal(crc16(buf.subarray(0, end), spec.init), reference(buf.subarray(0, end), spec.init), `${name} ${variant}`);
        assert.equal(sor.checksum.variants[variant], reference(buf.subarray(0, end), spec.init));
      }
      if (sor.checksum.stored !== 0) {
        assert.equal(detectChecksumVariant(buf, sor.blocks.Cksum, sor.checksum.stored, sor.checksum.variants), sor.checksum.variant);
      }
      checked++;
    }
  }
  assert.ok(checked > 0, "at least one public or real trace is available");

  const bulk = Buffer.alloc(1024 * 1024, 0x5a);
  const started = Date.now();
  for (let i = 0; i < 8; i++) crc16(bulk);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 3000, `8 MB took ${elapsed} ms`);
});

test("P2: collect handles 200k entries without a stack overflow", () => {
  const root = resolve("collect-root");
  const names = Array.from({ length: 200000 }, (_, i) => `f${i}.sor`);
  const entries = names.map((name) => ({ name, isDirectory: () => false }));
  const files = collect([root], {
    stat: (p) => ({ isDirectory: () => p === root }),
    readdir: () => entries,
    joinPath: join,
  });
  assert.equal(files.length, 200000);
  assert.equal(files[0], join(root, "f0.sor"));
  assert.equal(files.at(-1), join(root, "f99999.sor"));
});

test("P2: GUID and token files are created private", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review-mode-"));
  try {
    const file = join(dir, "state", "openstv.token");
    writePrivateFile(file, "secret");
    assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P2: --key=value and -- keep values and paths intact", () => {
  const { positional, flags } = parseArgs(["--out=--strange.sor", "--next", "--", "--cli", "drop.sor"]);
  assert.equal(flags.out, "--strange.sor");
  assert.equal(flags.next, true);
  assert.deepEqual(positional, ["--cli", "drop.sor"]);
  // A value flag must not silently become a boolean (P1.16).
  assert.throws(() => parseArgs(["--fiber-id", "--next"]), /нужно значение/);
});

test("P2: a generated trace ends with a reflective far-end event", () => {
  const model = toModel(parseSor(createSor({ rangeM: 1000, points: 400 })), "generated.sor");
  const last = model.events.at(-1);
  assert.ok(Math.abs(last.distanceM - 1000) < 0.01);
  assert.ok(last.reflectionLossDb < 0);
  assert.ok(Math.abs(model.fiberLengthM - 1000) < 0.01);
});

test("P2: the NSIS launcher compares the whole --cli argument", () => {
  const nsi = readFileSync(join(repo, "desktop", "launcher", "openstv.nsi"), "utf8");
  assert.match(nsi, /StrCmp \$Params "--cli"/);
  assert.match(nsi, /StrCmp \$R0 "--cli "/);
  assert.doesNotMatch(nsi, /StrCpy \$R0 \$Params 5/);
});

test("P2: an oversized request body answers 413 instead of 500", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-review-body-"));
  const started = await startGui({
    port: 0,
    openBrowser: false,
    token: "review-token",
    lang: "ru",
    langFile: "",
    profileDir: dir,
    maxRequestBytes: 64,
  });
  t.after(() => started.close());
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const res = await fetch(`${new URL(started.url).origin}/api/lang`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": started.token },
    body: JSON.stringify({ lang: "ru", padding: "x".repeat(128) }),
  });
  assert.equal(res.status, 413);
});
