// The distance formula is checked against the ranges two vendors declare in
// their own files. These are not reels of known length: each instrument states
// both a data window and an acquisition range, and the formula must reproduce
// that range. A factor of 1/2 or a wrong unit would break the match.
//
// Public files are downloaded on CI into tests/fixtures-public/ and are not
// committed; the test skips when a file is absent.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "fixtures-public");
const realDir = join(here, "fixtures-real");
const C_KM_PER_US = 0.299792458;

function readFxd(dir, file) {
  const path = join(dir, file);
  if (!existsSync(path)) return null;
  return parseSor(readFileSync(path)).fxd;
}

test("VanGuard emulator: 50 km window and 0.25 m step", (t) => {
  const fxd = readFxd(publicDir, "A-B.1310.500nS.50Km.sor");
  if (!fxd) {
    t.skip("tests/fixtures-public/A-B.1310.500nS.50Km.sor is not downloaded");
    return;
  }
  assert.ok(Math.abs(fxd.rangeM / 1000 - 50) <= 0.001, `window ${(fxd.rangeM / 1000).toFixed(6)} km, expected 50.000`);
  assert.equal(fxd.acquisitionRangeDistance, 50000, "acquisition range distance is 50 000 m");
  assert.ok(Math.abs(fxd.resolutionM - 0.25) <= 0.001, `step ${fxd.resolutionM.toFixed(6)} m, expected 0.25`);
});

test("Noyes OFL280: declared 6000 m against a 6.129 km window", (t) => {
  const fxd = readFxd(publicDir, "example1-noyes-ofl280.sor");
  if (!fxd) {
    t.skip("tests/fixtures-public/example1-noyes-ofl280.sor is not downloaded");
    return;
  }
  assert.equal(fxd.acquisitionRangeDistance, 6000, "acquisition range distance is 6000 m");
  const km = fxd.rangeM / 1000;
  assert.ok(km >= 6 && km <= 6.2, `window ${km.toFixed(6)} km is within 6.000…6.200`);
});

test("cross-1: 5.461 km window, acquisition range 50 and rangeRaw reproduce 5 km", (t) => {
  const fxd = readFxd(realDir, "cross-1_1310_047.sor");
  if (!fxd) {
    t.skip("tests/fixtures-real/cross-1_1310_047.sor is not available");
    return;
  }
  assert.ok(Math.abs(fxd.rangeM / 1000 - 5.461) <= 0.001, `window ${(fxd.rangeM / 1000).toFixed(6)} km, expected 5.461`);
  assert.equal(fxd.acquisitionRangeDistance, 50, "acquisition range is 50 units of 100 m");
  const fromTime = (fxd.rangeRaw * 1e-4 * C_KM_PER_US) / fxd.indexOfRefraction;
  assert.ok(Math.abs(fromTime - 5) <= 0.001, `rangeRaw gives ${fromTime.toFixed(6)} km, expected 5.000000`);
});
