#!/usr/bin/env node
// Research-only CRC probe for SOR files.
//
// OpenSTV itself accepts two reproducible variants: CRC-16/CCITT-FALSE
// (poly 0x1021, init 0xFFFF) and CRC-16/XMODEM (poly 0x1021, init 0x0000).
// Some vendors (for example, EXFO in tests/fixtures-public) match neither.
// This script tries a wider set of CRC-16 parameter combinations and byte
// ranges and prints every candidate.
//
// It deliberately does not decide anything and does not feed the parser. A
// candidate is not evidence: the same combination must reproduce on several
// files from the same instrument before it can become production logic.
//
//   node tools/crc-probe.mjs [files-or-dirs...] [--max-matches N]
//
// Without arguments, every *.sor in tests/fixtures-public is probed.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { readBlockTable } from "../exporter/src/blocks.mjs";

const POLYNOMIALS = [0x1021, 0x8005, 0x8bb7, 0xa097, 0x3d65];
const INITS = [0x0000, 0xffff, 0x1d0f, 0xb2aa];
const XOROUTS = [0x0000, 0xffff];
const ORDERS = [
  { name: "прямой (MSB)", refin: false },
  { name: "обратный (LSB)", refin: true },
];

function reflect16(value) {
  let v = value & 0xffff;
  let out = 0;
  for (let i = 0; i < 16; i++) {
    out = (out << 1) | (v & 1);
    v >>>= 1;
  }
  return out & 0xffff;
}

// LSB-first uses the reflected polynomial, which is how CRC-16/IBM, ARC and
// KERMIT process data. The init value is used as written; a standard
// parameter set with refin=true may reflect it instead, which this probe does
// not try, so a missing candidate is not proof.
function crc16(data, { poly, refin, init }) {
  let crc = init & 0xffff;
  if (!refin) {
    for (const byte of data) {
      crc ^= byte << 8;
      for (let i = 0; i < 8; i++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ poly) & 0xffff : (crc << 1) & 0xffff;
      }
    }
  } else {
    const reflected = reflect16(poly);
    for (const byte of data) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) {
        crc = crc & 1 ? (crc >>> 1) ^ reflected : crc >>> 1;
      }
    }
  }
  return crc & 0xffff;
}

function candidateRanges(buf, map) {
  const cksum = map.blocks.find((b) => b.name === "Cksum");
  const ranges = [];
  // "The whole file without its last 2 bytes": the usual SOR layout.
  ranges.push({ name: "весь файл без 2 байт", data: buf.subarray(0, buf.length - 2) });
  if (cksum) {
    // "Up to the Cksum block": the vendor may exclude the whole block header.
    ranges.push({ name: "до блока Cksum", data: buf.subarray(0, cksum.start) });
    // "The whole file with the CRC field zeroed": some writers include the
    // two CRC bytes in the covered range while the field itself is zero.
    if (cksum.dataStart + 2 <= buf.length) {
      const zeroed = Buffer.from(buf);
      zeroed.writeUInt16LE(0, cksum.dataStart);
      ranges.push({ name: "весь файл с нулевым полем CRC", data: zeroed });
    }
  }
  return ranges;
}

function storedValue(buf, map) {
  const cksum = map.blocks.find((b) => b.name === "Cksum");
  if (cksum && cksum.dataStart + 2 <= buf.length) return buf.readUInt16LE(cksum.dataStart);
  return buf.readUInt16LE(buf.length - 2);
}

function parseArgs(argv) {
  const files = [];
  const options = { maxMatches: 40 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--max-matches") options.maxMatches = Number(argv[++i]) || 40;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else files.push(arg);
  }
  return { files, options };
}

function collect(paths) {
  const out = [];
  for (const path of paths) {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      console.error(`skip ${path}: not found`);
      continue;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) {
        if (name.toLowerCase().endsWith(".sor")) out.push(join(path, name));
      }
    } else {
      out.push(path);
    }
  }
  return out.sort();
}

function probe(file, options) {
  let buf;
  let map;
  try {
    buf = readFileSync(file);
    map = readBlockTable(buf);
  } catch (error) {
    console.error(`skip ${file}: ${error.message}`);
    return;
  }
  if (buf.length < 2) {
    console.log(`${basename(file)}: too short`);
    return;
  }

  const stored = storedValue(buf, map);
  const hex = (v, width = 4) => `0x${v.toString(16).padStart(width, "0")}`;

  console.log("=".repeat(78));
  console.log(`${basename(file)}  format v${map.format}  ${buf.length} bytes`);
  console.log(`  stored CRC ${hex(stored)}`);

  const prefix = buf.subarray(0, buf.length - 2);
  const ccittFalse = crc16(prefix, { poly: 0x1021, refin: false, init: 0xffff });
  const xmodem = crc16(prefix, { poly: 0x1021, refin: false, init: 0x0000 });
  if (ccittFalse === stored) console.log("  matches the normal OpenSTV variant CCITT-FALSE (init 0xffff)");
  else if (xmodem === stored) console.log("  matches the normal OpenSTV variant XMODEM (init 0x0000)");
  else console.log("  normal OpenSTV variants do not match; searching further (research only)");

  const found = [];
  for (const range of candidateRanges(buf, map)) {
    for (const poly of POLYNOMIALS) {
      for (const order of ORDERS) {
        for (const init of INITS) {
          const raw = crc16(range.data, { poly, refin: order.refin, init });
          for (const xorout of XOROUTS) {
            if ((raw ^ xorout) === stored) {
              found.push({ range: range.name, poly, order: order.name, init, xorout });
            }
          }
        }
      }
    }
    if (found.length >= options.maxMatches) break;
  }

  if (!found.length) {
    console.log("  no candidate among the checked polynomials, orders, init values,");
    console.log("  xorout values and ranges. This does not prove the CRC is unrelated:");
    console.log("  other polynomials or per-block checksums were not covered.");
    return;
  }

  console.log(`  candidates (${found.length}${found.length >= options.maxMatches ? "+" : ""}):`);
  for (const hit of found.slice(0, options.maxMatches)) {
    console.log(
      `    poly ${hex(hit.poly)}  ${hit.order}  init ${hex(hit.init)}  xorout ${hex(hit.xorout)}  [${hit.range}]`
    );
  }
  console.log("  Research only: confirm the same combination on several files from one");
  console.log("  instrument before using it in the parser or the writer.");
}

const { files, options } = parseArgs(process.argv.slice(2));
if (options.help) {
  console.log("usage: node tools/crc-probe.mjs [files-or-dirs...] [--max-matches N]");
  console.log("  files-or-dirs    SOR files or directories (default: tests/fixtures-public)");
  console.log("  --max-matches N  stop listing after N candidates per file (default 40)");
  process.exit(0);
}

const targets = collect(files.length ? files : [join("tests", "fixtures-public")]);
if (!targets.length) {
  console.error("no SOR files to probe");
  process.exitCode = 1;
} else {
  for (const file of targets) probe(file, options);
  console.log("=".repeat(78));
  console.log("Nothing here changes OpenSTV. A candidate needs independent confirmation.");
}
