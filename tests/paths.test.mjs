import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sanitizeFileName, transformFiles } from "../exporter/src/core.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "fixtures", "small.sor");

test("sanitizeFileName strips separators and reserved characters", () => {
  assert.equal(sanitizeFileName("../../evil.sor").includes("/"), false);
  assert.equal(sanitizeFileName("../../evil.sor").includes("\\"), false);
  assert.equal(sanitizeFileName("a<b>c|d?.sor"), "a_b_c_d_.sor");
  assert.equal(sanitizeFileName("CON"), "_CON");
  assert.equal(sanitizeFileName("nul.sor"), "_nul.sor");
  assert.equal(sanitizeFileName("   "), "trace");
  assert.equal(sanitizeFileName("..."), "trace");
});

test("sanitizeFileName keeps the extension when shortening", () => {
  const long = `${"a".repeat(300)}.sor`;
  const out = sanitizeFileName(long);
  assert.ok(out.length <= 200);
  assert.ok(out.endsWith(".sor"));
});

test("batch output stays inside the target folder and never overwrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-batch-"));
  const target = join(dir, "out");
  try {
    const first = transformFiles([source], { outDir: target, cable: "C1", template: "../../{cable}.sor" });
    assert.equal(first.errors.length, 0);
    assert.equal(first.written, 1);
    assert.equal(readdirSync(target).length, 1);
    const produced = readdirSync(target)[0];
    assert.equal(produced.includes("/"), false);
    assert.equal(produced.includes("\\"), false);

    const again = transformFiles([source], { outDir: target, cable: "C1", template: "../../{cable}.sor" });
    assert.equal(again.written, 0);
    assert.match(again.errors[0].error, /уже существует/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dry run plans names without writing anything", () => {
  const dir = mkdtempSync(join(tmpdir(), "openstv-dry-"));
  try {
    const result = transformFiles([source], { outDir: dir, dryRun: true, template: "x_{index}.sor" });
    assert.equal(result.written, 0);
    assert.equal(result.planned.length, 1);
    assert.equal(readdirSync(dir).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
