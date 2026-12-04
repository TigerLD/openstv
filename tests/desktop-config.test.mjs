import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const pkg = JSON.parse(readFileSync(join(root, "desktop", "package.json"), "utf8"));

test("the desktop package registers SOR for Linux file managers", () => {
  const build = pkg.build;

  assert.match(build.linux.category, /Utility/);
  assert.match(build.linux.category, /Science/);
  assert.equal(build.linux.executableName, "openstv");

  const associations = build.fileAssociations ?? [];
  for (const ext of ["sor", "SOR"]) {
    assert.ok(
      associations.some((item) => item.ext === ext && item.mimeType === "application/x-sor"),
      `missing application/x-sor association for *.${ext}`
    );
  }
  assert.ok(associations.some((item) => /OTDR trace/.test(item.description ?? "")));
});

test("the desktop release ships the command line inside the same executable", () => {
  assert.ok(pkg.build.files.includes("app/cli.cjs"));

  const main = readFileSync(join(root, "desktop", "src", "main.mjs"), "utf8");
  assert.match(main, /--cli/);
  assert.match(main, /ELECTRON_RUN_AS_NODE/);
  assert.match(main, /join\(__dirname, "cli\.cjs"\)/);

  const build = readFileSync(join(root, "desktop", "build.mjs"), "utf8");
  assert.match(build, /exporter", "cli\.mjs"/);
  assert.match(build, /"app", "cli\.cjs"/);
});
