// Known-length reels: checks the distance formula against a measured length.
//
// The conversion raw -> distance is still a hypothesis (notes/05-sor-format.md),
// so the check uses a tolerance and explains a mismatch instead of pretending
// the formula is proven. Add rows to samples/lengths.csv:
//   file;length_m;tolerance_m
// "file" is looked up next to the CSV, in samples/, or in OPENSTV_SAMPLES.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createSor } from "../exporter/src/generator.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const csvPath = join(root, "samples", "lengths.csv");

function readReels() {
  if (!existsSync(csvPath)) return [];
  const lines = readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    const [file, length, tolerance] = text.split(";").map((s) => s.trim());
    if (!file || file.toLowerCase() === "file") continue;
    const expected = Number(length);
    if (!Number.isFinite(expected) || expected <= 0) continue;
    rows.push({
      file,
      expectedM: expected,
      toleranceM: Number.isFinite(Number(tolerance)) && Number(tolerance) > 0
        ? Number(tolerance)
        : Math.max(1, expected * 0.01),
    });
  }
  return rows;
}

function findTrace(name) {
  const candidates = [
    join(root, "samples", name),
    join(root, "tests", "fixtures", name),
    join(dirname(csvPath), name),
  ];
  if (isAbsolute(name)) candidates.unshift(name);
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;

  const extra = (process.env.OPENSTV_SAMPLES ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  for (const dir of extra) {
    if (!existsSync(dir)) continue;
    if (statSync(dir).isFile()) {
      if (basename(dir) === name) return dir;
      continue;
    }
    for (const entry of readdirSync(dir)) {
      if (entry === name) return join(dir, entry);
    }
  }
  return null;
}

function reelLengthM(path) {
  return toModel(parseSor(readFileSync(path)), path).fiberLengthM;
}

test("the reel test accepts a trace whose far end matches the passport within tolerance", () => {
  const sor = createSor({
    rangeM: 1000,
    points: 1000,
    noiseDb: 0,
    events: [{ distanceM: 1000, reflectionLossDb: -45 }],
  });
  const length = toModel(parseSor(sor), "reel-1000.sor").fiberLengthM;
  const expected = 1000;
  const tolerance = Math.max(1, expected * 0.01);
  assert.ok(Math.abs(length - expected) <= tolerance, `длина ${length} м, паспорт ${expected} м`);
});

test("known-length reels in samples/lengths.csv keep the distance formula honest", (t) => {
  const reels = readReels();
  if (reels.length === 0) {
    t.skip("в samples/lengths.csv нет катушек: добавьте file;length_m;tolerance_m");
    return;
  }
  let checked = 0;
  for (const reel of reels) {
    const path = findTrace(reel.file);
    if (!path) {
      t.diagnostic(`пропущено: файл ${reel.file} не найден (samples/ или OPENSTV_SAMPLES)`);
      continue;
    }
    checked++;
    const length = reelLengthM(path);
    assert.ok(length != null, `${reel.file}: конец волокна не найден — проверьте события трассы`);
    const delta = Math.abs(length - reel.expectedM);
    const percent = (delta / reel.expectedM) * 100;
    assert.ok(
      delta <= reel.toleranceM,
      `${reel.file}: длина волокна ${length.toFixed(3)} м, паспорт ${reel.expectedM} м, ` +
        `расхождение ${delta.toFixed(3)} м (${percent.toFixed(2)}%) больше допуска ${reel.toleranceM} м. ` +
        "Причины: формула dist = raw·1e-4·c/n — гипотеза; IOR в файле может отличаться от " +
        "группового показателя катушки; паспортная длина измерена с собственной погрешностью. " +
        "Сверьте IOR/длину волны и при необходимости увеличьте tolerance_m."
    );
  }
  if (checked === 0) t.skip("ни один файл из samples/lengths.csv не найден");
});
