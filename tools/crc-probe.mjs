#!/usr/bin/env node
// Research-only CRC probe for SOR files.
//
// OpenSTV itself accepts four reproducible variants:
//   ccitt-false - poly 0x1021, init 0xFFFF, the whole file up to the CRC field;
//   xmodem      - poly 0x1021, init 0x0000, the same range;
//   exfo        - poly 0x1021, init 0x2226, up to the Cksum block start;
//   not-written - the CRC field is 0x0000.
// Some vendors (for example, Optix in tests/fixtures-public) match none.
// This script tries a wider set of CRC-16 parameter combinations and byte
// ranges and prints every candidate. It can also solve for an unknown initial
// value, both per file and as one shared value for a group of files.
//
// It deliberately does not decide anything and does not feed the parser. A
// candidate is not evidence: the same combination must reproduce on several
// files from the same instrument before it can become production logic.
//
//   node tools/crc-probe.mjs [files-or-dirs...] [--max-matches N] [--solve-init] [--shared]
//
// Without arguments, every *.sor in tests/fixtures-public is probed.
// --solve-init  solve the linear equation for every candidate and print init.
// --shared      treat all targets as one vendor group and look for one init.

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
// Blocks defined by SR-4731. Anything else is treated as vendor-specific.
const STANDARD_BLOCKS = new Set([
  "Map",
  "GenParams",
  "SupParams",
  "FxdParams",
  "KeyEvents",
  "DataPts",
  "OTDRUsrParams",
  "Cksum",
]);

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

// Initial value affects the final CRC linearly: crc(init, data) is
// crc(0, data) XOR A^length(init), and A^length(init) is the CRC of `length`
// zero bytes started from init. One basis vector per init bit is enough.
const basisCache = new Map();
function initBasis(length, params) {
  const key = `${params.poly}:${params.refin}:${length}`;
  let basis = basisCache.get(key);
  if (!basis) {
    const zeros = Buffer.alloc(length);
    basis = [];
    for (let bit = 0; bit < 16; bit++) {
      basis.push(crc16(zeros, { ...params, init: 1 << bit }));
    }
    basisCache.set(key, basis);
  }
  return basis;
}

// Solve 16 equations over GF(2) with 16 unknowns. Each equation is one number:
// bits 0..15 are coefficients, bit 16 is the right-hand side. Returns every
// solution when there are at most 256 of them, otherwise the rank only.
function solveLinear(equations) {
  const rows = equations.slice();
  let rank = 0;
  const pivots = [];
  for (let col = 0; col < 16 && rank < rows.length; col++) {
    let pivot = -1;
    for (let r = rank; r < rows.length; r++) {
      if ((rows[r] >> col) & 1) {
        pivot = r;
        break;
      }
    }
    if (pivot < 0) continue;
    [rows[rank], rows[pivot]] = [rows[pivot], rows[rank]];
    for (let r = 0; r < rows.length; r++) {
      if (r !== rank && ((rows[r] >> col) & 1)) rows[r] ^= rows[rank];
    }
    pivots.push(col);
    rank++;
  }
  for (let r = rank; r < rows.length; r++) {
    if ((rows[r] & 0x1ffff) === 0x10000) return { consistent: false, rank };
  }
  const free = [];
  for (let col = 0; col < 16; col++) if (!pivots.includes(col)) free.push(col);
  if (free.length > 8) return { consistent: true, rank, many: true };
  const solutions = [];
  for (let mask = 0; mask < 1 << free.length; mask++) {
    let init = 0;
    free.forEach((col, i) => {
      if ((mask >> i) & 1) init |= 1 << col;
    });
    for (let r = 0; r < rank; r++) {
      const rhs = (rows[r] >> 16) & 1;
      let sum = 0;
      for (let col = 0; col < 16; col++) {
        if (col !== pivots[r] && ((rows[r] >> col) & 1)) sum ^= (init >> col) & 1;
      }
      if ((sum ^ rhs) === 1) init |= 1 << pivots[r];
    }
    solutions.push(init);
  }
  return { consistent: true, rank, solutions };
}

// Equations that constrain init for one file/range/parameter set.
function initEquations(data, stored, params, xorout) {
  const base = crc16(data, { ...params, init: 0 });
  const target = (stored ^ xorout ^ base) & 0xffff;
  const basis = initBasis(data.length, params);
  const equations = [];
  for (let bit = 0; bit < 16; bit++) {
    let row = (target >> bit) & 1 ? 1 << 16 : 0;
    for (let col = 0; col < 16; col++) {
      if ((basis[col] >> bit) & 1) row |= 1 << col;
    }
    equations.push(row);
  }
  return equations;
}

function candidateRanges(buf, map) {
  const cksum = map.blocks.find((b) => b.name === "Cksum");
  const ranges = [];
  // "The whole file without its last 2 bytes": the usual SOR layout.
  ranges.push({ name: "весь файл без 2 байт", data: buf.subarray(0, buf.length - 2) });
  if (cksum) {
    // "Up to the Cksum block": the vendor may exclude the whole block header.
    ranges.push({ name: "до блока Cksum", data: buf.subarray(0, cksum.start) });
    // Nothing after the proprietary block header either.
    const vendor = map.blocks.find((b) => !STANDARD_BLOCKS.has(b.name));
    if (vendor) {
      ranges.push({ name: `до проприетарного блока ${vendor.name}`, data: buf.subarray(0, vendor.start) });
    }
  }
  // "The whole file without Map and without the trailing CRC field": some
  // writers checksum only block bodies.
  if (map.format === 2 && map.mapSize < buf.length - 2) {
    ranges.push({ name: "без Map", data: buf.subarray(map.mapSize, buf.length - 2) });
    if (cksum && map.mapSize < cksum.start) {
      ranges.push({ name: "без Map до блока Cksum", data: buf.subarray(map.mapSize, cksum.start) });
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
    else if (arg === "--solve-init") options.solveInit = true;
    else if (arg === "--shared") options.shared = true;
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

function readTarget(file) {
  try {
    const buf = readFileSync(file);
    const map = readBlockTable(buf);
    return { file, buf, map, stored: storedValue(buf, map) };
  } catch (error) {
    console.error(`skip ${file}: ${error.message}`);
    return null;
  }
}

const hex = (v, width = 4) => `0x${v.toString(16).padStart(width, "0")}`;

function describeSolution(params, rangeName, result, xorout) {
  const where = `poly ${hex(params.poly)}  ${params.order}  xorout ${hex(xorout)}  [${rangeName}]`;
  if (result.many) return `${where}: solves for init, ${16 - result.rank} free bits (too many)`;
  if (result.rank === 0) return null; // init 0 already fits; not interesting.
  return `${where}: init ${result.solutions.map((v) => hex(v)).join(", ")}`;
}

function probe(file, options) {
  const target = readTarget(file);
  if (!target) return;
  const { buf, map, stored } = target;
  if (buf.length < 2) {
    console.log(`${basename(file)}: too short`);
    return;
  }

  console.log("=".repeat(78));
  console.log(`${basename(file)}  format v${map.format}  ${buf.length} bytes`);
  console.log(`  stored CRC ${hex(stored)}`);

  const prefix = buf.subarray(0, buf.length - 2);
  const ccittFalse = crc16(prefix, { poly: 0x1021, refin: false, init: 0xffff });
  const xmodem = crc16(prefix, { poly: 0x1021, refin: false, init: 0x0000 });
  const cksum = map.blocks.find((b) => b.name === "Cksum");
  if (cksum && stored === 0) console.log("  zero CRC field: the instrument never wrote one");
  else if (ccittFalse === stored) console.log("  matches the normal OpenSTV variant CCITT-FALSE (init 0xffff)");
  else if (xmodem === stored) console.log("  matches the normal OpenSTV variant XMODEM (init 0x0000)");
  else console.log("  normal OpenSTV variants do not match; searching further (research only)");

  const found = [];
  for (const range of candidateRanges(buf, map)) {
    for (const poly of POLYNOMIALS) {
      for (const order of ORDERS) {
        const params = { poly, refin: order.refin, init: 0 };
        for (const init of INITS) {
          const raw = crc16(range.data, { ...params, init });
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

  if (found.length) {
    console.log(`  candidates (${found.length}${found.length >= options.maxMatches ? "+" : ""}):`);
    for (const hit of found.slice(0, options.maxMatches)) {
      console.log(
        `    poly ${hex(hit.poly)}  ${hit.order}  init ${hex(hit.init)}  xorout ${hex(hit.xorout)}  [${hit.range}]`
      );
    }
  } else {
    console.log("  no candidate among the checked polynomials, orders, init values,");
    console.log("  xorout values and ranges. This does not prove the CRC is unrelated:");
    console.log("  other polynomials or per-block checksums were not covered.");
  }

  if (options.solveInit) {
    const solutions = [];
    for (const range of candidateRanges(buf, map)) {
      for (const poly of POLYNOMIALS) {
        for (const order of ORDERS) {
          const params = { poly, refin: order.refin, init: 0, order: order.name };
          for (const xorout of XOROUTS) {
            const equations = initEquations(range.data, stored, params, xorout);
            const result = solveLinear(equations);
            if (!result.consistent) continue;
            const text = describeSolution(params, range.name, result, xorout);
            if (text) solutions.push(text);
          }
        }
      }
    }
    if (solutions.length) {
      console.log(`  solved init (${solutions.length}):`);
      for (const line of solutions.slice(0, options.maxMatches)) console.log(`    ${line}`);
    } else {
      console.log("  no consistent init among the checked parameters");
    }
  }

  console.log("  Research only: confirm the same combination on several files from one");
  console.log("  instrument before using it in the parser or the writer.");
}

function probeShared(files, options) {
  const targets = files.map(readTarget).filter(Boolean);
  if (targets.length < 2) {
    console.error("--shared needs at least two readable files");
    return;
  }
  console.log("=".repeat(78));
  console.log(`shared init search across ${targets.length} files`);
  const hits = [];
  for (const rangeIndex of [0, 1, 2, 3, 4]) {
    for (const poly of POLYNOMIALS) {
      for (const order of ORDERS) {
        const params = { poly, refin: order.refin, init: 0, order: order.name };
        for (const xorout of XOROUTS) {
          const equations = [];
          let rangeName = null;
          for (const target of targets) {
            const ranges = candidateRanges(target.buf, target.map);
            if (rangeIndex >= ranges.length) {
              equations.length = 0;
              break;
            }
            rangeName = ranges[rangeIndex].name;
            equations.push(...initEquations(ranges[rangeIndex].data, target.stored, params, xorout));
          }
          if (!equations.length) continue;
          const result = solveLinear(equations);
          if (!result.consistent) continue;
          const text = describeSolution(params, rangeName, result, xorout);
          if (text) hits.push(text);
        }
      }
    }
  }
  if (!hits.length) {
    console.log("  no shared init found; the files may use different algorithms or ranges");
  } else {
    console.log(`  shared init candidates (${hits.length}):`);
    for (const line of hits.slice(0, options.maxMatches)) console.log(`    ${line}`);
  }
  console.log("  Research only: a shared init is still not a format guarantee.");
}

const { files, options } = parseArgs(process.argv.slice(2));
if (options.help) {
  console.log("usage: node tools/crc-probe.mjs [files-or-dirs...] [--max-matches N] [--solve-init] [--shared]");
  console.log("  files-or-dirs    SOR files or directories (default: tests/fixtures-public)");
  console.log("  --max-matches N  stop listing after N candidates per file (default 40)");
  console.log("  --solve-init     solve for an unknown init value on every candidate");
  console.log("  --shared         one init for all files (one vendor group)");
  process.exit(0);
}

const targets = collect(files.length ? files : [join("tests", "fixtures-public")]);
if (!targets.length) {
  console.error("no SOR files to probe");
  process.exitCode = 1;
} else if (options.shared) {
  probeShared(targets, options);
  console.log("=".repeat(78));
  console.log("Nothing here changes OpenSTV. A candidate needs independent confirmation.");
} else {
  for (const file of targets) probe(file, options);
  console.log("=".repeat(78));
  console.log("Nothing here changes OpenSTV. A candidate needs independent confirmation.");
}
