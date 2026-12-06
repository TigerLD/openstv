// Public SOR v2 samples. They are not committed: download them into
// fixtures-public/ as described in its README. The files show four CRC
// behaviours of real instruments:
//   otdrs (LGPL-3.0):  Noyes - CCITT-FALSE, Anritsu - XMODEM,
//                      EXFO and a FileReporter resave - EXFO variant;
//   otdrparser (MIT):  FC3200 writes 0x0000, Optix writes an unknown CRC.
// A CRC that matches no known variant is reported as "unverified", never as
// damage; structural integrity is checked separately.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSor } from "../exporter/src/sor.mjs";
import { updateSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "fixtures-public");
const realDir = join(here, "fixtures-real");
const load = (item) => readFileSync(join(item.dir ?? publicDir, item.file));

const cases = [
  {
    file: "example1-noyes-ofl280.sor",
    vendor: "Noyes",
    state: "ok-ccitt-false",
    variant: "ccitt-false",
  },
  {
    file: "example3-anritsu-accessmastermt9085.sor",
    vendor: "Anritsu",
    state: "ok-xmodem",
    variant: "xmodem",
  },
  ...["1310_0001.sor", "1310_0002.sor", "1310_0045.sor", "1310_0046.sor"].map((file) => ({
    file,
    vendor: "Anritsu",
    state: "ok-xmodem",
    variant: "xmodem",
  })),
  ...["issue14.sor", "issue15a.sor", "issue15b.sor"].map((file) => ({
    file,
    vendor: "Anritsu",
    state: "ok-xmodem",
    variant: "xmodem",
    integrity: "warnings",
  })),
  ...[
    "example2-exfo-maxtester730c.sor",
    "example4-exfo-ftb4ftbx730c-mfdgainer-1310nm.sor",
    "example4-exfo-ftb4ftbx730c-mfdgainer-1550nm.sor",
    "example5-exfo-rtu2ftbx735c-sm7r-ea-hrd.sor",
    "example1-noyes-ofl280-fastreporter-save.sor",
    "example.sor",
  ].map((file) => ({
    file,
    vendor: "EXFO",
    state: "ok-exfo",
    variant: "exfo",
  })),
  ...["cross-1_1310_047.sor", "cross-1_1310_049.sor", "cross-1_1550_046.sor", "cross-1_1550_047.sor"].map(
    (file) => ({
      file,
      dir: realDir,
      vendor: "real trace",
      state: "ok-ccitt-false",
      variant: "ccitt-false",
    })
  ),
  ...["otdr1.sor", "otdr2.sor", "otdr3.sor", "otdr4.sor", "otdr5.sor", "otdr6.sor", "otdr7.sor"].map(
    (file) => ({
      file,
      vendor: "FiberCloud FC3200",
      state: "not-written",
      variant: "not-written",
      // otdr1 has 103 bytes appended after Cksum, outside the Map.
      integrity: file === "otdr1.sor" ? "warnings" : "ok",
    })
  ),
  {
    file: "sample1310_lowDR.sor",
    vendor: "Optix OPXOTDR",
    state: "unverified",
    variant: null,
  },
];

function diffBytes(a, b) {
  let changed = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) changed++;
  }
  return changed;
}

// Invert the timestamp: all four bytes are guaranteed to differ, so the edit
// must touch exactly 4 timestamp bytes + 2 CRC bytes.
function editedTimestamp(sor) {
  return (~sor.fxd.timestamp) >>> 0;
}

for (const item of cases) {
  const samplePath = join(item.dir ?? publicDir, item.file);
  const skip = existsSync(samplePath)
    ? false
    : `нет ${item.file}: скачайте публичные образцы в tests/fixtures-public`;

  test(`${item.vendor} ${item.file}: CRC state is ${item.state}`, { skip }, () => {
    const sor = parseSor(load(item));
    assert.equal(sor.checksumState, item.state);
    assert.equal(sor.checksum?.variant ?? null, item.variant);
    // A zero field is "not written", not a matching CRC.
    assert.equal(sor.checksum?.match, item.variant !== null && item.variant !== "not-written");
  });

  test(`${item.vendor} ${item.file}: integrity is ${item.integrity ?? "ok"}`, { skip }, () => {
    const sor = parseSor(load(item));
    assert.equal(sor.integrity, item.integrity ?? "ok");
    if ((item.integrity ?? "ok") === "ok") assert.deepEqual(sor.integrityIssues, []);
  });

  // The writer keeps the source variant. Only the two verified families and
  // EXFO are reproduced byte for byte; an unknown CRC falls back to CCITT-FALSE.
  const verified = item.variant === "ccitt-false" || item.variant === "xmodem" || item.variant === "exfo";
  const expectedBytes = item.variant === "not-written" ? 4 : 6;

  test(`${item.vendor} ${item.file}: timestamp edit changes ${expectedBytes} bytes`, { skip }, () => {
    const buf = load(item);
    const sor = parseSor(buf);
    const next = editedTimestamp(sor);
    const out = updateSor(buf, { timestamp: next });

    assert.equal(
      diffBytes(buf, out),
      expectedBytes,
      item.variant === "not-written" ? "4 timestamp bytes, CRC stays 0x0000" : "4 timestamp bytes + 2 CRC bytes"
    );

    const after = parseSor(out);
    assert.equal(after.fxd.timestamp, next);
    assert.equal(after.integrity, item.integrity ?? "ok");
    if (item.variant === "not-written") {
      assert.equal(after.checksum.stored, 0, "the writer must not invent a CRC");
      assert.equal(after.checksumState, "not-written");
    } else if (verified) {
      assert.equal(after.checksumState, item.state);
    } else {
      assert.equal(after.checksumState, "ok-ccitt-false");
    }
  });

  test(`${item.vendor} ${item.file}: writer names the source CRC`, { skip }, () => {
    const buf = load(item);
    const out = updateSor(buf, { timestamp: editedTimestamp(parseSor(buf)) });
    if (item.variant === "not-written") {
      assert.equal(out.checksumVariant, "not-written");
      assert.equal(out.crcSource, "not-written");
      assert.equal(out.crcRecalculated, false);
    } else {
      assert.equal(out.checksumVariant, verified ? item.variant : "ccitt-false");
      assert.equal(out.crcSource, item.variant === "exfo" ? "exfo" : verified ? "standard" : "vendor");
      assert.equal(out.crcRecalculated, true);
    }
  });

  if (item.variant === "not-written") {
    test(`${item.vendor} ${item.file}: explicit recalc fills the zero field`, { skip }, () => {
      const buf = load(item);
      const out = updateSor(buf, {
        timestamp: editedTimestamp(parseSor(buf)),
        recalcCrc: true,
      });

      // Only this explicit user choice may replace 0x0000 with a real CRC.
      const after = parseSor(out);
      assert.equal(after.checksumState, "ok-ccitt-false");
      assert.notEqual(after.checksum.stored, 0);
      assert.equal(out.crcSource, "not-written");
      assert.equal(out.crcRecalculated, true);
    });
  }

  if (verified) {
    test(`${item.vendor} ${item.file}: unconditional rebuild is byte-identical`, { skip }, () => {
      const buf = load(item);
      assert.equal(Buffer.compare(updateSor(buf, {}), buf), 0);
    });
  }
}
