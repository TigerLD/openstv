// The Windows launcher build step: dist/ exists before makensis runs and the
// produced launcher gets the console subsystem.
import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { buildLauncherExe, useConsoleSubsystem } from "../desktop/launcher.mjs";

// A minimal buffer that looks like a PE image to useConsoleSubsystem: the
// e_lfanew pointer at 0x3c points to a header whose subsystem word at +0x5c
// is 2 (Windows GUI).
function fakePe(subsystem = 2) {
  const buf = Buffer.alloc(0x100);
  buf.writeUInt32LE(0x40, 0x3c);
  buf.writeUInt16LE(subsystem, 0x40 + 0x5c);
  return buf;
}

test("the NSIS launcher is built after dist/ is created", () => {
  const root = mkdtempSync(join(tmpdir(), "openstv-launcher-build-"));
  try {
    const distDir = join(root, "dist");
    const exePath = join(distDir, "OpenSTV.exe");
    assert.equal(existsSync(distDir), false, "fresh checkout has no dist");

    const calls = [];
    const run = (command, args) => {
      calls.push({ command, args, distExisted: existsSync(distDir) });
      // makensis writes the output file into dist/ itself.
      writeFileSync(exePath, fakePe(2));
    };
    const options = {
      distDir,
      exePath,
      appOutDir: join(root, "win-unpacked"),
      icon: join(root, "icon.ico"),
      nsiPath: join(root, "openstv.nsi"),
      version: "1.8.1",
      makensis: "C:\\NSIS\\makensis.exe",
      run,
    };

    const size = buildLauncherExe(options);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "C:\\NSIS\\makensis.exe");
    assert.equal(calls[0].distExisted, true, "dist/ existed when makensis ran");
    assert.deepEqual(calls[0].args, [
      "/V2",
      `/DOUTFILE=${exePath}`,
      `/DSOURCEDIR=${options.appOutDir}`,
      `/DICON=${options.icon}`,
      "/DAPPVERSION=1.8.1",
      options.nsiPath,
    ]);
    assert.equal(size, 0x100);
    // The launcher is switched to the console subsystem for --cli output.
    assert.equal(readFileSync(exePath).readUInt16LE(0x40 + 0x5c), 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a launcher build that produces no exe fails instead of reporting success", () => {
  const root = mkdtempSync(join(tmpdir(), "openstv-launcher-build-"));
  try {
    const distDir = join(root, "dist");
    const exePath = join(distDir, "OpenSTV.exe");
    assert.throws(
      () =>
        buildLauncherExe({
          distDir,
          exePath,
          appOutDir: join(root, "win-unpacked"),
          icon: "icon.ico",
          nsiPath: "openstv.nsi",
          version: "1.8.1",
          makensis: "makensis",
          run: () => {},
        }),
      /launcher build failed/
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("useConsoleSubsystem refuses a file that is not a PE image", () => {
  const root = mkdtempSync(join(tmpdir(), "openstv-pe-"));
  try {
    const file = join(root, "broken.exe");
    writeFileSync(file, Buffer.alloc(8));
    assert.throws(() => useConsoleSubsystem(file), RangeError);
    const odd = join(root, "odd.exe");
    writeFileSync(odd, fakePe(7));
    assert.throws(() => useConsoleSubsystem(odd), /unexpected PE subsystem 7/);
    const consolePe = join(root, "console.exe");
    writeFileSync(consolePe, fakePe(3));
    assert.equal(useConsoleSubsystem(consolePe), 3);
    assert.equal(readFileSync(consolePe).readUInt16LE(0x40 + 0x5c), 3);
    assert.ok(existsSync(dirname(consolePe)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
