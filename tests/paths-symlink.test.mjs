// Path allowlisting must fail closed around symbolic links, and report writers
// must never follow a link or replace an existing file.
import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isAllowed, normPath, realPath, writeFileExclusive } from "../exporter/src/paths.mjs";
import { writeNewFile } from "../exporter/src/core.mjs";
import { writeEventsCsv } from "../exporter/src/csv.mjs";
import { writeWorkbook } from "../exporter/src/excel.mjs";
import { writeProtocol } from "../exporter/src/protocol.mjs";
import { parseSor } from "../exporter/src/sor.mjs";
import { toModel } from "../exporter/src/model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const small = join(here, "fixtures", "small.sor");
const model = toModel(parseSor(readFileSync(small)), "small.sor");

function makeTree() {
  const root = mkdtempSync(join(tmpdir(), "openstv-symlink-"));
  const allowed = join(root, "allowed");
  const outside = join(root, "outside");
  mkdirSync(allowed);
  mkdirSync(outside);
  writeFileSync(join(allowed, "trace.sor"), "x");
  writeFileSync(join(outside, "secret.sor"), "x");
  return { root, allowed, outside };
}

// Creating symlinks needs Developer Mode or admin rights on Windows; the test
// reports a skip instead of failing when the host forbids them.
function link(target, path, type = "file") {
  try {
    symlinkSync(target, path, type);
    return true;
  } catch {
    return false;
  }
}

test("realPath refuses dangling links, loops and paths through a file", (t) => {
  const { root, allowed, outside } = makeTree();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const set = new Set([normPath(allowed)]);
  assert.equal(set.size, 1, "the allowed folder itself resolves");

  // (г) a regular missing file inside the allowed folder is still writable.
  assert.equal(isAllowed(set, join(allowed, "new.sor")), true);

  // (в) "file/child" is not a directory: no exception, just false.
  const throughFile = join(allowed, "trace.sor", "inner.sor");
  assert.doesNotThrow(() => realPath(throughFile));
  assert.equal(realPath(throughFile), null);
  assert.equal(isAllowed(set, throughFile), false);

  // (а) a dangling link, even one pointing outside, is refused.
  const dangling = join(allowed, "dangling.csv");
  if (!link(join(outside, "missing.csv"), dangling)) {
    t.diagnostic("symlinks are not available on this host");
  } else {
    assert.equal(isAllowed(set, dangling), false);
    assert.equal(isAllowed(set, join(dangling, "child.csv")), false);
  }

  // (б) a link loop (ELOOP) is refused without throwing.
  const loop = join(allowed, "loop");
  if (!link(loop, loop)) {
    t.diagnostic("symlink loops are not available on this host");
  } else {
    assert.doesNotThrow(() => realPath(loop));
    assert.equal(realPath(loop), null);
    assert.equal(isAllowed(set, loop), false);
    assert.equal(isAllowed(set, join(loop, "child.sor")), false);
  }
});

test("writers never follow a dangling link and report EEXIST", async (t) => {
  const { root, allowed, outside } = makeTree();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // One probe first: if the host cannot create a dangling file link, skip the
  // whole test instead of pretending the writers were checked.
  const probe = join(allowed, "probe.tmp");
  if (!link(join(outside, "probe.tmp"), probe)) {
    t.skip("symlinks are not available on this host");
    return;
  }
  rmSync(probe, { force: true });

  const cases = [
    ["SOR", "out.sor", (path) => writeNewFile(path, readFileSync(small))],
    ["CSV", "out.csv", (path) => writeEventsCsv(path, [model])],
    ["XLSX", "out.xlsx", (path) => writeWorkbook(path, [model], { summary: false })],
    ["HTML", "out.html", (path) => writeProtocol(path, [model], { kind: "rd-4" })],
  ];

  for (const [name, file, write] of cases) {
    const target = join(allowed, file);
    const outsideTarget = join(outside, `evil-${file}`);
    assert.ok(link(outsideTarget, target), `${name}: link created`);

    let error = null;
    try {
      await write(target);
    } catch (e) {
      error = e;
    }
    assert.equal(error?.code, "EEXIST", `${name}: EEXIST, got ${error?.message ?? "success"}`);
    assert.equal(existsSync(outsideTarget), false, `${name}: nothing written outside`);
    assert.equal(lstatSync(target).isSymbolicLink(), true, `${name}: link is left alone`);
  }
});

test("writeFileExclusive adds _2, _3 instead of overwriting", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-exclusive-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = join(dir, "report.csv");
  assert.equal(writeFileExclusive(first, "one", "utf8"), first);
  assert.equal(writeFileExclusive(first, "two", "utf8"), join(dir, "report_2.csv"));
  assert.equal(writeFileExclusive(first, "three", "utf8"), join(dir, "report_3.csv"));
  assert.equal(readFileSync(first, "utf8"), "one");
  assert.equal(readFileSync(join(dir, "report_2.csv"), "utf8"), "two");
});
