// Build-host and desktop argument rules, tested without starting a build.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SEA_NODE_MAJOR, seaBuildHost } from "../exporter/build-host.mjs";
import { desktopBuildMode } from "../desktop/build-args.mjs";
import { cliInvocation, sorArgument } from "../desktop/src/args.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const node = (...rest) => ["node", "build.mjs", ...rest];
const run = (script, args) => spawnSync(process.execPath, [join(root, script), ...args], {
  cwd: root,
  encoding: "utf8",
});

test("desktop packaging is explicit and never implied by the host OS", () => {
  // Bundle only is the default on every platform, including Linux.
  for (const platform of ["linux", "win32", "darwin"]) {
    const mode = desktopBuildMode(node(), platform);
    assert.deepEqual(mode, { bundle: true, package: false, linux: false, win: false }, platform);
  }
});

test("desktop flags are checked against the platform", () => {
  assert.deepEqual(desktopBuildMode(node("--linux"), "linux"), {
    bundle: true,
    package: true,
    linux: true,
    win: false,
  });
  assert.deepEqual(desktopBuildMode(node("--package"), "win32"), {
    bundle: true,
    package: true,
    linux: false,
    win: true,
  });
  assert.deepEqual(desktopBuildMode(node("--win"), "win32"), {
    bundle: true,
    package: true,
    linux: false,
    win: true,
  });
  assert.throws(() => desktopBuildMode(node("--linux"), "win32"), /only runs on Linux/);
  assert.throws(() => desktopBuildMode(node("--linux"), "darwin"), /only runs on Linux/);
  assert.throws(() => desktopBuildMode(node("--package"), "linux"), /only runs on Windows/);
  assert.throws(() => desktopBuildMode(node("--win"), "linux"), /only runs on Windows/);
  assert.throws(() => desktopBuildMode(node("--linux", "--package"), "linux"), /cannot be combined/);
  assert.throws(() => desktopBuildMode(node("--linux", "--win"), "win32"), /cannot be combined/);
});

test("the desktop build script refuses contradictory or foreign-platform flags", () => {
  // The guard runs before bundling, so nothing is built or written.
  const conflict = run("desktop/build.mjs", ["--linux", "--package"]);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /cannot be combined/);

  const foreign = process.platform === "linux" ? ["--package"] : ["--linux"];
  const refused = run("desktop/build.mjs", foreign);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /only runs on (Windows|Linux)/);
});

test("the desktop bundle resolves app files next to itself", {
  skip: existsSync(join(root, "desktop", "node_modules", "esbuild"))
    ? false
    : "desktop dependencies are not installed",
}, () => {
  // Run the real build options, then the bundle itself: `--cli` resolves
  // cli.cjs relative to the bundle, so a wrong app folder fails here instead
  // of only in a packaged Windows build.
  const built = run("desktop/build.mjs", []);
  assert.equal(built.status, 0, built.stderr);
  const helped = spawnSync(process.execPath, [join(root, "desktop", "app", "main.cjs"), "--cli", "--help"], {
    encoding: "utf8",
  });
  assert.equal(helped.status, 0, helped.stderr);
  assert.match(helped.stdout, /--help/);
});

test("the SEA build refuses a non-Windows host before touching the PE file", () => {
  assert.equal(SEA_NODE_MAJOR, 24);
  assert.deepEqual(seaBuildHost({ platform: "win32", nodeVersion: "24.22.3" }), {
    platform: "win32",
    nodeVersion: "24.22.3",
  });
  assert.throws(() => seaBuildHost({ platform: "linux", nodeVersion: "24.22.3" }), /win32/);
  assert.throws(() => seaBuildHost({ platform: "darwin", nodeVersion: "24.22.3" }), /win32/);
  assert.throws(() => seaBuildHost({ platform: "win32", nodeVersion: "22.14.0" }), /pinned to Node 24/);
  assert.throws(() => seaBuildHost({ platform: "win32", nodeVersion: "25.0.0" }), /pinned to Node 24/);

  if (process.platform !== "win32") {
    const refused = run("exporter/build.mjs", []);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /OpenSTV SEA build: .*win32/);
  }
});

test("OpenSTV.exe accepts both --cli and the launcher's cli alias", () => {
  assert.deepEqual(cliInvocation(["OpenSTV.exe", "--cli", "inspect", "a.sor"]), ["inspect", "a.sor"]);
  // The NSIS launcher rewrites `cli ...` to `--cli ...`; direct runs of the
  // inner exe and the Linux build pass `cli` through unchanged.
  assert.deepEqual(cliInvocation(["OpenSTV.exe", "cli", "inspect", "a.sor"]), ["inspect", "a.sor"]);
  assert.deepEqual(cliInvocation(["OpenSTV.exe", "--cli"]), ["--help"]);
  assert.deepEqual(cliInvocation(["OpenSTV.exe", "cli"]), ["--help"]);
  assert.equal(cliInvocation(["OpenSTV.exe"]), null);
  assert.equal(cliInvocation(["OpenSTV.exe", "a.sor"]), null);
  // `cli` is only an alias in the first position; elsewhere it is a file name.
  assert.equal(cliInvocation(["OpenSTV.exe", "--out-dir", "cli"]), null);
});

test("a .sor argument opens the trace in the window", () => {
  assert.equal(sorArgument(["OpenSTV.exe", "C:\\traces\\line.sor"]), "C:\\traces\\line.sor");
  assert.equal(sorArgument(["OpenSTV.exe", "/home/u/LINE.SOR"]), "/home/u/LINE.SOR");
  assert.equal(sorArgument(["OpenSTV.exe", "--flag", "a.sor"]), "a.sor");
  assert.equal(sorArgument(["OpenSTV.exe", "notes.txt"]), null);
});
