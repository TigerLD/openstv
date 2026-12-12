// Anonymise real traces before they are committed as test fixtures.
//
// Removes operator name, instrument/module serials, comments and any free-form
// location text, and pins the timestamp so the fixture is reproducible. Trace
// data, events and block layout stay untouched, so distance/loss checks still
// describe the original measurement.
//
// Usage:
//   node tests/anonymize.mjs --out tests/fixtures-real <file.sor> [...]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

import { updateSor } from "../exporter/src/writer.mjs";

export const ANON_EDITS = {
  operator: "Test Operator",
  comment: "",
  locationA: "A",
  locationB: "B",
  cableId: "CABLE",
  // fibre number and the free-form cable/fibre type often carry the real
  // installation names, and SupParams.other may keep an operator comment.
  fiberId: "1",
  cableCodeFiberType: "",
  timestamp: 1577836800, // 2020-01-01T00:00:00Z
  sup: {
    supplier: "Test",
    otdr: "Test OTDR",
    otdrSerial: "0000000000",
    module: "",
    moduleSerial: "",
    software: "0.0",
    other: "",
  },
};

export function anonymise(buf) {
  return updateSor(buf, ANON_EDITS);
}

function main(argv) {
  const outIndex = argv.indexOf("--out");
  const outDir = outIndex >= 0 ? argv[outIndex + 1] : "tests/fixtures-real";
  const files = argv.filter((a, i) => !a.startsWith("--") && i !== outIndex + 1);
  if (files.length === 0) {
    console.error("укажите файлы: node tests/anonymize.mjs --out tests/fixtures-real <file.sor> ...");
    process.exitCode = 2;
    return;
  }
  mkdirSync(outDir, { recursive: true });
  for (const file of files) {
    const target = join(outDir, basename(file));
    writeFileSync(target, anonymise(readFileSync(file)));
    console.log(`${file} -> ${target}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
