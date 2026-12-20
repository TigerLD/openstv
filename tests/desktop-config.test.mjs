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
  assert.equal(associations.length, 1, "expected a single file association");
  assert.equal(associations[0].ext, "sor");
  assert.equal(associations[0].mimeType, "application/x-sor");
  assert.match(associations[0].description ?? "", /OTDR trace/);
  assert.ok(
    !associations.some((item) => item.ext === "SOR"),
    "glob matching is case-insensitive; *.SOR must not be duplicated"
  );
});

test("the desktop release ships the command line inside the same executable", () => {
  assert.ok(pkg.build.files.includes("app/cli.cjs"));

  const main = readFileSync(join(root, "desktop", "src", "main.mjs"), "utf8");
  assert.match(main, /cliInvocation/);
  assert.match(main, /ELECTRON_RUN_AS_NODE/);
  assert.match(main, /join\(here, "cli\.cjs"\)/);
  // No __dirname in ESM sources: esbuild rebinds it to the bundle directory.
  assert.doesNotMatch(main, /__dirname/);

  const build = readFileSync(join(root, "desktop", "build.mjs"), "utf8");
  assert.match(build, /exporter", "cli\.mjs"/);
  assert.match(build, /"app", "cli\.cjs"/);
});
