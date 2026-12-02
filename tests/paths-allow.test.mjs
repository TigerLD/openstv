import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { allowPath, isAllowed, isInside, normPath, realPath } from "../exporter/src/paths.mjs";

function makeTree() {
  const root = mkdtempSync(join(tmpdir(), "openstv-paths-"));
  const allowed = join(root, "allowed");
  const outside = join(root, "outside");
  mkdirSync(allowed);
  mkdirSync(outside);
  writeFileSync(join(allowed, "trace.sor"), "x");
  writeFileSync(join(outside, "secret.sor"), "x");
  return { root, allowed, outside };
}

test("allowed folder accepts its files and rejects siblings", () => {
  const { root, allowed, outside } = makeTree();
  try {
    const set = new Set([normPath(allowed)]);
    assert.equal(isAllowed(set, join(allowed, "trace.sor")), true);
    assert.equal(isAllowed(set, join(allowed, "new.sor")), true, "outputs may not exist yet");
    assert.equal(isAllowed(set, join(outside, "secret.sor")), false);
    assert.equal(isAllowed(set, join(allowed, "..", "outside", "secret.sor")), false);
    assert.equal(isAllowed(set, root), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a link inside the allowed folder cannot reach another tree", (t) => {
  const { root, allowed, outside } = makeTree();
  const link = join(allowed, "link");
  try {
    try {
      symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
    } catch (e) {
      t.skip(`links are not available: ${e.code || e.message}`);
      return;
    }
    const set = new Set([normPath(allowed)]);
    assert.equal(isAllowed(set, join(link, "secret.sor")), false);
    assert.equal(realPath(join(link, "secret.sor")).toLowerCase().startsWith(realPath(outside).toLowerCase()), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("allowPath normalizes and extends the set", () => {
  const { root, allowed } = makeTree();
  try {
    const set = new Set();
    allowPath(set, join(allowed, "trace.sor"));
    assert.equal(set.size, 1);
    assert.equal(isAllowed(set, join(allowed, "trace.sor")), true);
    assert.equal(isAllowed(set, join(allowed, "other.sor")), false, "a single file does not open its folder");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("isInside treats the filesystem root as a prefix", () => {
  const root = process.platform === "win32" ? "c:\\" : "/";
  const inner = process.platform === "win32" ? "c:\\Work\\x.sor" : "/tmp/x.sor";
  assert.equal(isInside(root, inner), true);
  assert.equal(isInside(root, root), true);
  if (process.platform === "win32") {
    assert.equal(isInside("c:\\work", "c:\\work2\\x.sor"), false);
  }
});

test("realPath resolves the longest existing parent", () => {
  const { root, allowed } = makeTree();
  try {
    const target = join(allowed, "deep", "nested", "file.sor");
    assert.equal(realPath(target).toLowerCase().endsWith(join("deep", "nested", "file.sor").toLowerCase()), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
