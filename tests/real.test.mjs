// Real traces from a customer site, anonymised by tests/anonymize.mjs.
// They pin down what the parser must deliver on actual instrument output:
// CRC, point count, sample spacing and event positions.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "fixtures-real");

const cases = [
  { file: "cross-1_1310_047.sor", resolution: 1.4485, events: [509.9, 712.7] },
  { file: "cross-1_1310_049.sor", resolution: 1.4485, events: [509.9, 712.7] },
  { file: "cross-1_1550_046.sor", resolution: 1.4475, events: [509.5] },
  { file: "cross-1_1550_047.sor", resolution: 1.4475, events: [509.5] },
];

for (const item of cases) {
  test(`real trace ${item.file}: CRC, 3770 points, spacing and events`, () => {
    const sor = parseSor(readFileSync(join(dir, item.file)));
    assert.equal(sor.checksum.match, true, "CRC");
    assert.equal(sor.fxd.numDataPoints, 3770);
    assert.ok(
      Math.abs(sor.fxd.resolutionM - item.resolution) < 1e-3,
      `шаг ${sor.fxd.resolutionM} м, ожидался ${item.resolution} м`
    );
    const distances = sor.events.events
      .map((e) => e.distanceM)
      .filter((d) => d > 1)
      .map((d) => Number(d.toFixed(1)));
    assert.equal(distances.length, item.events.length, `события: ${distances.join(", ")}`);
    for (const expected of item.events) {
      assert.ok(
        distances.some((d) => Math.abs(d - expected) <= 0.1),
        `нет события на ${expected} м (есть ${distances.join(", ")})`
      );
    }
  });

  test(`real trace ${item.file}: personal fields are anonymised`, () => {
    const sor = parseSor(readFileSync(join(dir, item.file)));
    assert.equal(sor.gen.operator, "Test Operator");
    assert.equal(sor.gen.comment, "");
    assert.equal(sor.sup.otdrSerial, "0000000000");
    assert.equal(sor.sup.supplier, "Test");
  });
}
