import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SorError } from "../exporter/src/errors.mjs";
import { crc16ccitt, verifyRebuild } from "../exporter/src/blocks.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { updateSor } from "../exporter/src/writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const original = readFileSync(join(here, "fixtures", "small.sor"));

function reCrc(buf) {
  const out = Buffer.from(buf);
  const last = out.length - 2;
  out.writeUInt16LE(crc16ccitt(out.subarray(0, last)), last);
  return out;
}

test("post-write check accepts a valid rebuild", () => {
  const edited = updateSor(original, { comment: "check" });
  assert.equal(verifyRebuild(original, edited, new Set(["GenParams", "Cksum"])), true);
});

test("post-write check rejects an unexpected block change", () => {
  const edited = Buffer.from(updateSor(original, {}));
  const sor = parseSor(original);
  edited[sor.blocks.DataPts.dataStart + 20] ^= 0xff;
  const fixed = reCrc(edited);
  assert.throws(
    () => verifyRebuild(original, fixed, new Set(["GenParams", "Cksum"])),
    (e) => e instanceof SorError && /DataPts/.test(e.message)
  );
});

test("post-write check rejects a broken CRC", () => {
  const edited = Buffer.from(updateSor(original, {}));
  edited[edited.length - 1] ^= 0xff;
  assert.throws(
    () => verifyRebuild(original, edited, new Set(["Cksum"])),
    (e) => e instanceof SorError && /CRC/.test(e.message)
  );
});

test("updateSor never returns a file with a broken CRC", () => {
  const corrupted = Buffer.from(original);
  corrupted[corrupted.length - 1] ^= 0xff;
  assert.equal(parseSor(corrupted).checksum.match, false);
  assert.equal(parseSor(updateSor(corrupted, {})).checksum.match, true);
});
