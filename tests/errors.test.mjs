import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseSor, SorError } from "../exporter/src/sor.mjs";
import { readTraceData, updateSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "small.sor");
const original = readFileSync(fixture);

test("truncated files throw SorError, never RangeError", () => {
  for (const cut of [0, 1, 2, 4, 8, 16, 64, 256, 1024, 2048, original.length - 1]) {
    const buf = original.subarray(0, cut);
    assert.throws(
      () => parseSor(buf),
      (e) => e instanceof SorError,
      `cut=${cut} should be reported as SorError`
    );
  }
});

test("huge point count is rejected with SorError", () => {
  const buf = Buffer.from(original);
  const sor = parseSor(buf);
  buf.writeUInt32LE(0xffffffff, sor.blocks.DataPts.dataStart);
  assert.throws(() => parseSor(buf), (e) => e instanceof SorError && /точек/.test(e.message));
});

test("huge event count is rejected with SorError", () => {
  const buf = Buffer.from(original);
  const sor = parseSor(buf);
  buf.writeUInt16LE(0xffff, sor.blocks.KeyEvents.dataStart);
  assert.throws(() => parseSor(buf), (e) => e instanceof SorError && /обрезано/.test(e.message));
});

test("random mutations never escape as non-SorError", () => {
  for (let i = 0; i < 200; i++) {
    const buf = Buffer.from(original);
    const p = 2 + Math.floor(Math.random() * 40);
    buf[p] = Math.floor(Math.random() * 256);
    try {
      parseSor(buf);
    } catch (e) {
      assert.ok(e instanceof SorError, `mutation ${i} threw ${e.name}: ${e.message}`);
    }
  }
});

test("multi-trace DataPts is rejected on write", () => {
  const buf = Buffer.from(original);
  const sor = parseSor(buf);
  buf.writeInt16LE(2, sor.blocks.DataPts.dataStart + 4);
  assert.throws(() => readTraceData(buf), (e) => e instanceof SorError && /набора точек/.test(e.message));
});

test("a file without a Map block or a v1 table is rejected with a clear message", () => {
  const junk = Buffer.concat([
    Buffer.from("GenParams\0", "latin1"),
    Buffer.alloc(16),
  ]);
  for (const fn of [() => parseSor(junk), () => updateSor(junk, {})]) {
    assert.throws(fn, (e) => e instanceof SorError && /(неизвестный формат|v1)/.test(e.message));
  }
});

test("a Map table that runs past its declared size is rejected", () => {
  const entry = Buffer.alloc(16);
  entry.write("GenParams\0", 0, "latin1");
  entry.writeUInt16LE(1, 10);
  entry.writeUInt32LE(20, 12);
  // The body looks like another valid entry, so only the mapSize bound stops it.
  const body = Buffer.alloc(20);
  body.write("GenParams\0", 0, "latin1");
  body.writeUInt16LE(1, 10);
  body.writeUInt32LE(20, 12);
  const header = Buffer.alloc(12);
  header.write("Map\0", 0, "latin1");
  header.writeUInt16LE(200, 4);
  header.writeUInt32LE(28, 6);
  header.writeUInt16LE(3, 10);
  const buf = Buffer.concat([header, entry, body]);
  assert.throws(
    () => parseSor(buf),
    (e) => e instanceof SorError && /таблица блоков/.test(e.message)
  );
});

test("M-13: the CLI warns about an unreadable folder and still inspects the trace", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-cli-warn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "locked"));
  mkdirSync(join(dir, "ok"));
  copyFileSync(fixture, join(dir, "ok", "trace.sor"));
  const preload = join(dir, "preload.mjs");
  writeFileSync(preload, `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const orig = fs.readdirSync;
    fs.readdirSync = function (p, ...args) {
      if (String(p).includes("locked")) {
        const error = new Error("access denied");
        error.code = "EACCES";
        throw error;
      }
      return orig.call(this, p, ...args);
    };
    syncBuiltinESMExports();
  `);
  const cli = join(here, "..", "exporter", "cli.mjs");
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, cli, "inspect", dir], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /trace\.sor/);
  assert.match(r.stderr, /\[warn\].*locked.*папка недоступна \(EACCES\)/);
});

test("3000 corrupted files parse inside a 64 MB heap without hanging", () => {
  const sorUrl = pathToFileURL(join(here, "..", "exporter", "src", "sor.mjs")).href;
  const script = `
    import { readFileSync } from "node:fs";
    import { parseSor, SorError } from ${JSON.stringify(sorUrl)};
    const base = readFileSync(${JSON.stringify(fixture)});
    for (let i = 0; i < 3000; i++) {
      const buf = Buffer.from(base);
      for (let k = 0; k < 6; k++) buf[(i * 7919 + k * 104729) % buf.length] ^= 0xff;
      try { parseSor(buf); } catch (e) { if (!(e instanceof SorError)) throw e; }
    }
  `;
  const r = spawnSync(
    process.execPath,
    ["--max-old-space-size=64", "--input-type=module", "-e", script],
    { encoding: "utf8", timeout: 30000 }
  );
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
