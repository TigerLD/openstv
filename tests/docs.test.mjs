import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../exporter/src/version.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(join(here, "..", "README.md"), "utf8");
const readmeEn = readFileSync(join(here, "..", "README.en.md"), "utf8");
const changelog = readFileSync(join(here, "..", "CHANGELOG.md"), "utf8");
const changelogEn = readFileSync(join(here, "..", "CHANGELOG.en.md"), "utf8");

test("README does not hard-code machine-specific paths", () => {
  assert.doesNotMatch(readme, /C:\\OpenSTV\b/);
  assert.doesNotMatch(readme, /C:\\node\b/);
});

test("README examples do not point at the repository samples folder", () => {
  assert.doesNotMatch(readme, /\.\.\\samples/i);
});

test("both READMEs point to the changelog instead of carrying the release history", () => {
  assert.match(readme, /\[CHANGELOG\.md\]\(CHANGELOG\.md\)/);
  assert.match(readmeEn, /\[CHANGELOG\.en\.md\]\(CHANGELOG\.en\.md\)/);
  assert.doesNotMatch(readme, /^## Что нового в /m);
  assert.doesNotMatch(readmeEn, /^## What's new in /m);
});

test("both changelogs list the same versions, newest first", () => {
  const versions = (text) => [...text.matchAll(/^## (\d+\.\d+\.\d+)$/gm)].map((m) => m[1]);
  const ru = versions(changelog);
  const en = versions(changelogEn);
  assert.ok(ru.length >= 9, `only ${ru.length} versions in the changelog`);
  assert.deepEqual(en, ru, "the Russian and English changelogs cover the same versions");
  const newestFirst = (a, b) => {
    const pa = a.split(".").map(Number);
    const pb = b.split(".").map(Number);
    for (let i = 0; i < 3; i += 1) {
      if (pa[i] !== pb[i]) return pb[i] - pa[i];
    }
    return 0;
  };
  assert.deepEqual(ru, [...ru].sort(newestFirst), "versions run newest to oldest");
  assert.equal(ru[0], VERSION, "the changelog starts with the current version");
});
