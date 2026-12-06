// Public SOR v2 samples from JamesHarrison/otdrs (LGPL-3.0). They are not
// committed: download them into fixtures-public/ as described in its README.
// The files show two reproducible CRC-16 variants: Noyes writes CCITT-FALSE
// (init 0xFFFF), Anritsu writes XMODEM (init 0x0000). EXFO files and a
// FileReporter resave match neither: their CRC is vendor-specific and must be
// reported as "unverified", never as damage. Structural integrity is checked
// separately and is OK for every sample.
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
  {
    file: "example1-noyes-ofl280.sor",
    vendor: "Noyes",
    state: "ok-ccitt-false",
    variant: "ccitt-false",
    source: "standard",
  },
  {
    file: "example3-anritsu-accessmastermt9085.sor",
    vendor: "Anritsu",
    state: "ok-xmodem",
    variant: "xmodem",
    source: "standard",
  },
  {
    file: "example1-noyes-ofl280-fastreporter-save.sor",
    vendor: "Noyes (FileReporter resave)",
    state: "unverified",
    variant: null,
    source: "vendor",
  },
  {
    file: "example2-exfo-maxtester730c.sor",
    vendor: "EXFO",
    state: "unverified",
    variant: null,
    source: "vendor",
  },
  {
    file: "example4-exfo-ftb4ftbx730c-mfdgainer-1310nm.sor",
    vendor: "EXFO",
    state: "unverified",
    variant: null,
    source: "vendor",
  },
  {
    file: "example4-exfo-ftb4ftbx730c-mfdgainer-1550nm.sor",
    vendor: "EXFO",
    state: "unverified",
    variant: null,
    source: "vendor",
  },
  {
    file: "example5-exfo-rtu2ftbx735c-sm7r-ea-hrd.sor",
    vendor: "EXFO",
    state: "unverified",
    variant: null,
    source: "vendor",
  },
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

  test(`${item.vendor} ${item.file}: CRC state is ${item.state}`, { skip }, () => {
    const sor = parseSor(load(item.file));
    assert.equal(sor.checksumState, item.state);
    assert.equal(sor.checksum?.variant ?? null, item.variant);
    assert.equal(sor.checksum?.match, item.variant !== null);
  });

  test(`${item.vendor} ${item.file}: structure is intact`, { skip }, () => {
    const sor = parseSor(load(item.file));
    assert.equal(sor.integrity, "ok");
    assert.deepEqual(sor.integrityIssues, []);
  });

  test(`${item.vendor} ${item.file}: timestamp edit changes exactly 6 bytes`, { skip }, () => {
    const buf = load(item.file);
    const sor = parseSor(buf);
    const next = editedTimestamp(sor);
    const out = updateSor(buf, { timestamp: next });

    assert.equal(diffBytes(buf, out), 6, "4 timestamp bytes + 2 CRC bytes");

    const after = parseSor(out);
    assert.equal(after.fxd.timestamp, next);
    assert.equal(after.integrity, "ok");
    // A vendor CRC cannot be reproduced, so the writer falls back to
    // CCITT-FALSE; a standard variant is preserved.
    assert.equal(after.checksumState, item.variant ? item.state : "ok-ccitt-false");
  });

  test(`${item.vendor} ${item.file}: writer preserves or names the source CRC`, { skip }, () => {
    const buf = load(item.file);
    const out = updateSor(buf, { timestamp: editedTimestamp(parseSor(buf)) });
    assert.equal(out.checksumVariant, item.variant ?? "ccitt-false");
    assert.equal(out.crcSource, item.source);
    assert.equal(out.crcRecalculated, true, "the CRC changed with the edit");
  });

  if (item.variant) {
    test(`${item.vendor} ${item.file}: unconditional rebuild is byte-identical`, { skip }, () => {
      const buf = load(item.file);
      assert.equal(Buffer.compare(updateSor(buf, {}), buf), 0);
    });
  }
}
