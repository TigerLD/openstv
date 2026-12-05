// Public SOR v2 samples from JamesHarrison/otdrs (LGPL-3.0). They are not
// committed: download them into fixtures-public/ as described in its README.
// The files show two empirical CRC-16 variants: Noyes writes CCITT-FALSE
// (init 0xFFFF), Anritsu writes XMODEM (init 0x0000). EXFO files match neither
// and must be reported as "not confirmed", not as damaged.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { updateSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "fixtures-public");
const load = (name) => readFileSync(join(dir, name));

const cases = [
  { file: "example1-noyes-ofl280.sor", vendor: "Noyes", variant: "ccitt-false" },
  { file: "example3-anritsu-accessmastermt9085.sor", vendor: "Anritsu", variant: "xmodem" },
  { file: "example2-exfo-maxtester730c.sor", vendor: "EXFO", variant: null },
  { file: "example4-exfo-ftb4ftbx730c-mfdgainer-1310nm.sor", vendor: "EXFO", variant: null },
  { file: "example4-exfo-ftb4ftbx730c-mfdgainer-1550nm.sor", vendor: "EXFO", variant: null },
  { file: "example5-exfo-rtu2ftbx735c-sm7r-ea-hrd.sor", vendor: "EXFO", variant: null },
];

function diffBytes(a, b) {
  let changed = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) changed++;
  }
  return changed;
}

// Flip the low bit of every timestamp byte: all four bytes are guaranteed to
// differ, so the edit must touch exactly 4 timestamp bytes + 2 CRC bytes.
function editedTimestamp(sor) {
  return (sor.fxd.timestamp ^ 0x01010101) >>> 0;
}

for (const item of cases) {
  const samplePath = join(dir, item.file);
  const skip = existsSync(samplePath)
    ? false
    : `нет ${item.file}: скачайте образец otdrs в tests/fixtures-public (LGPL-3.0)`;

  test(`${item.vendor} ${item.file}: CRC variant is ${item.variant ?? "not confirmed"}`, { skip }, () => {
    const sor = parseSor(load(item.file));
    if (item.variant) {
      assert.equal(sor.checksum.variant, item.variant);
      assert.equal(sor.checksum.status, "ok");
      assert.equal(sor.checksum.match, true);
    } else {
      assert.equal(sor.checksum.variant, null);
      assert.equal(sor.checksum.status, "unconfirmed");
      assert.equal(sor.checksum.match, false);
      // Neither known algorithm explains the stored value.
      for (const calculated of Object.values(sor.checksum.variants)) {
        assert.notEqual(calculated, sor.checksum.stored);
      }
    }
  });

  test(`${item.vendor} ${item.file}: timestamp edit changes exactly 6 bytes`, { skip }, () => {
    const buf = load(item.file);
    const sor = parseSor(buf);
    const next = editedTimestamp(sor);
    const out = updateSor(buf, { timestamp: next });

    assert.equal(diffBytes(buf, out), 6, "4 timestamp bytes + 2 CRC bytes");

    const after = parseSor(out);
    assert.equal(after.fxd.timestamp, next);
    assert.equal(after.checksum.status, "ok");
    assert.equal(after.checksum.match, true);
    assert.equal(after.checksum.variant, item.variant ?? "ccitt-false");
  });

  test(`${item.vendor} ${item.file}: writer keeps or reports the CRC variant`, { skip }, () => {
    const buf = load(item.file);
    const out = updateSor(buf, { timestamp: editedTimestamp(parseSor(buf)) });
    if (item.variant) {
      assert.equal(out.checksumVariant, item.variant);
      assert.equal(out.crcRecalculated, false);
    } else {
      // An unconfirmed source cannot be reproduced; CCITT-FALSE is written and
      // the caller is told that the CRC was recalculated.
      assert.equal(out.checksumVariant, "ccitt-false");
      assert.equal(out.crcRecalculated, true);
    }
  });

  if (item.variant) {
    test(`${item.vendor} ${item.file}: unconditional rebuild is byte-identical`, { skip }, () => {
      const buf = load(item.file);
      assert.equal(Buffer.compare(updateSor(buf, {}), buf), 0);
    });
  }
}
