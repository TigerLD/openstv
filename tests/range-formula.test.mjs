// The distance formula has no factor of 1/2. It is hard to prove without a
// reel of known length, but FxdParams carries an independent range field:
// acquisitionRangeDistance, in 0.1 km. On real files the round-trip formula
// (rangeRaw × 1e-4 µs × c/n) matches that field, while a formula with a factor
// of 1/2 would be twice too short.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const C_KM_PER_US = 0.299792458;
const files = [
  "cross-1_1310_047.sor",
  "cross-1_1310_049.sor",
  "cross-1_1550_046.sor",
  "cross-1_1550_047.sor",
];

for (const file of files) {
  test(`${file}: range formula matches the instrument range without a factor of 1/2`, () => {
    const { fxd } = parseSor(readFileSync(join(here, "fixtures-real", file)));
    const fromTime = (fxd.rangeRaw * 1e-4 * C_KM_PER_US) / fxd.indexOfRefraction;
    const declared = fxd.acquisitionRangeDistance * 0.1;
    assert.ok(
      Math.abs(fromTime - declared) < 1e-3,
      `формула даёт ${fromTime.toFixed(6)} км, приборное поле — ${declared.toFixed(6)} км`
    );
    assert.ok(
      Math.abs(fromTime / 2 - declared) > 1,
      "формула с делением на 2 не совпадает с приборным полем"
    );
  });
}
