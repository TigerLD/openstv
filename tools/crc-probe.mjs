#!/usr/bin/env node
// Research-only CRC probe for SOR files.
//
// OpenSTV itself accepts two empirical variants: CRC-16/CCITT-FALSE
// (init 0xFFFF) and CRC-16/XMODEM (init 0x0000). Some vendors (for example,
// EXFO in tests/fixtures-public) match neither. This script searches other
// algorithms, initial values, final XORs and byte ranges and prints candidates.
//
// It deliberately does not decide anything and does not feed the parser. A
// candidate is not evidence: the same combination must be reproduced on several
// files from the same vendor and confirmed independently before it can become
// production logic.
//
//   node tools/crc-probe.mjs [files...] [--sweep-inits] [--max-matches N]
//
// Without files, every *.sor in tests/fixtures-public is probed.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { readBlockTable } from "../exporter/src/blocks.mjs";

const SMALL_INITS = [0x0000, 0xffff, 0x1d0f, 0x800d, 0xb2aa];
const XORS = [0x0000, 0xffff];

const ALGOS = [
  { name: "CCITT          poly=0x1021", poly: 0x1021, refin: false },
  { name: "KERMIT         poly=0x1021 reflected", poly: 0x1021, refin: true },
  { name: "IBM/ARC        poly=0x8005 reflected", poly: 0x8005, refin: true },
  { name: "DNP            poly=0x3d65 reflected", poly: 0x3d65, refin: true },
  { name: "DECT           poly=0x0589", poly: 0x0589, refin: false },
];

const TRANSFORMS = [
  { name: "as-is", fn: (v) => v & 0xffff },
  { name: "bytes-swapped", fn: (v) => ((v & 0xff) << 8) | ((v >>> 8) & 0xff) },
  { name: "bit-reversed", fn: bitReverse16 },
];

function bitReverse16(value) {
  let v = value & 0xffff;
  let out = 0;
  for (let i = 0; i < 16; i++) {
    out = (out << 1) | (v & 1);
    v >>>= 1;
  }
  return out & 0xffff;
}

function reflect16(value) {
  return bitReverse16(value);
}

function crcRaw(data, init, algo) {
  let crc = init & 0xffff;
  if (!algo.refin) {
    for (const byte of data) {
      crc ^= byte << 8;
      for (let i = 0; i < 8; i++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ algo.poly) & 0xffff : (crc << 1) & 0xffff;
      }
    }
  } else {
    const reflectedPoly = reflect16(algo.poly);
    for (const byte of data) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) {
        crc = crc & 1 ? (crc >>> 1) ^ reflectedPoly : crc >>> 1;
      }
    }
  }
  return crc & 0xffff;
}

function parseArgs(argv) {
  const files = [];
  const options = { sweepInits: false, maxMatches: 50 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--sweep-inits") options.sweepInits = true;
    else if (arg === "--max-matches") options.maxMatches = Number(argv[++i]) || 50;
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

// Ranges an instrument may have covered with its CRC: the whole prefix, a
// prefix starting at the block table end, each block start/body start, and
// prefixes that stop before the Cksum header or its version field.
function rangeCandidates(buf, map) {
  const cksum = map.blocks.find((b) => b.name === "Cksum");
  if (!cksum) return [];
  const crcPos = cksum.dataStart;
  const starts = new Set([0, map.mapSize]);
  for (const block of map.blocks) {
    starts.add(block.start);
    starts.add(block.dataStart);
  }
  const ends = new Set([crcPos, cksum.start, cksum.dataStart]);
  if (cksum.dataStart - 2 > 0) ends.add(cksum.dataStart - 2);

  const seen = new Set();
  const ranges = [];
  for (const start of starts) {
    for (const end of ends) {
      if (start < 0 || start >= end || end > crcPos) continue;
      const key = `${start}:${end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ranges.push({ start, end });
    }
  }
  return ranges;
}

function matchesForInit(data, stored, algo, init, limit, found, range) {
  const raw = crcRaw(data, init, algo);
  for (const transform of TRANSFORMS) {
    const value = transform.fn(raw);
    for (const xorOut of XORS) {
      if ((value ^ xorOut) === stored) {
        found.push({ algo: algo.name, init, xorOut, transform: transform.name, raw, ...range });
        if (found.length >= limit) return true;
      }
    }
  }
  return false;
}

// CRC is affine in the initial value, so 17 passes over the data give the
// contribution of every bit of `init`. This makes a full 0..0xffff sweep
// practical, but it produces many false positives (about one per 65536/8
// combinations tried); treat every hit as a research lead only.
function sweepInits(data, stored, algo, limit, found, range) {
  const base = crcRaw(data, 0, algo);
  const basis = [];
  for (let bit = 0; bit < 16; bit++) basis.push(crcRaw(data, 1 << bit, algo) ^ base);
  for (let init = 0; init <= 0xffff; init++) {
    let raw = base;
    for (let bit = 0; bit < 16; bit++) {
      if (init & (1 << bit)) raw ^= basis[bit];
    }
    for (const transform of TRANSFORMS) {
      const value = transform.fn(raw);
      for (const xorOut of XORS) {
        if ((value ^ xorOut) === stored) {
          found.push({ algo: algo.name, init, xorOut, transform: transform.name, raw, ...range });
          if (found.length >= limit) return true;
        }
      }
    }
  }
  return false;
}

function probe(file, options) {
  let buf;
  try {
    buf = readFileSync(file);
  } catch (error) {
    console.error(`skip ${file}: ${error.message}`);
    return;
  }
  let map;
  try {
    map = readBlockTable(buf);
  } catch (error) {
    console.error(`skip ${file}: ${error.message}`);
    return;
  }
  const cksum = map.blocks.find((b) => b.name === "Cksum");
  if (!cksum || cksum.dataStart + 2 > buf.length) {
    console.log(`${basename(file)}: no usable Cksum block`);
    return;
  }
  const crcPos = cksum.dataStart;
  const stored = buf.readUInt16LE(crcPos);

  console.log("=".repeat(78));
  console.log(`${basename(file)}  format v${map.format}  ${buf.length} bytes`);
  console.log(`  Cksum at ${crcPos}, stored 0x${stored.toString(16).padStart(4, "0")}`);

  const known = ALGOS[0];
  const knownFalse = crcRaw(buf.subarray(0, crcPos), 0xffff, known);
  const knownXmodem = crcRaw(buf.subarray(0, crcPos), 0x0000, known);
  if (knownFalse === stored) console.log("  matches the normal OpenSTV variant CCITT-FALSE (init 0xffff)");
  else if (knownXmodem === stored) console.log("  matches the normal OpenSTV variant XMODEM (init 0x0000)");
  else console.log("  normal OpenSTV variants do not match; searching further (research only)");

  const found = [];
  const ranges = rangeCandidates(buf, map);
  const inits = options.sweepInits ? null : SMALL_INITS;
  for (const range of ranges) {
    const data = buf.subarray(range.start, range.end);
    for (const algo of ALGOS) {
      if (inits) {
        for (const init of inits) {
          matchesForInit(data, stored, algo, init, options.maxMatches, found, range);
          if (found.length >= options.maxMatches) break;
        }
      } else {
        sweepInits(data, stored, algo, options.maxMatches, found, range);
      }
      if (found.length >= options.maxMatches) break;
    }
    if (found.length >= options.maxMatches) break;
  }

  if (!found.length) {
    console.log("  no candidate among the checked algorithms, init values and byte ranges.");
    console.log("  This is not proof that the CRC is unrelated: other polynomials, bit orders");
    console.log("  or per-block checksums were not covered.");
    return;
  }
  console.log(`  candidates (${found.length}${found.length >= options.maxMatches ? "+" : ""}):`);
  for (const hit of found) {
    console.log(
      `    ${hit.algo}  start=${hit.start} end=${hit.end}  init=0x${hit.init
        .toString(16)
        .padStart(4, "0")}  xorOut=0x${hit.xorOut.toString(16).padStart(4, "0")}  ${hit.transform}`
    );
  }
  console.log("  Research only: confirm the same combination on several files from one");
  console.log("  vendor before using it in the parser or the writer.");
}

const { files, options } = parseArgs(process.argv.slice(2));
if (options.help) {
  console.log("usage: node tools/crc-probe.mjs [files...] [--sweep-inits] [--max-matches N]");
  console.log("  files            SOR files or directories (default: tests/fixtures-public)");
  console.log("  --sweep-inits    try all 65536 initial values (many false positives)");
  console.log("  --max-matches N  stop after N candidates per file (default 50)");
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
