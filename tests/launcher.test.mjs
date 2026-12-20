// The NSIS launcher unpacks the current release into
// %LOCALAPPDATA%\OpenSTV\<version> and, after a successful unpack, removes the
// folders of other versions. "Keep the previous version" (a marker written by
// the interface) turns that off, and a folder of a running release must stay.
//
// The test builds a tiny launcher with a stand-in executable, so it does not
// need Electron or the packaged app. makensis ships with electron-builder's
// cache; on hosts without it (Linux CI) the test is skipped.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const nsi = join(repo, "desktop", "launcher", "openstv.nsi");
const icon = join(repo, "desktop", "app", "icon.ico");

function findMakensis(root, depth = 0) {
  if (depth > 5 || !existsSync(root)) return null;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase() === "makensis.exe") {
      return join(root, entry.name);
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findMakensis(join(root, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}

function makensis() {
  if (process.env.NSIS && existsSync(process.env.NSIS)) return process.env.NSIS;
  const fromCache = findMakensis(join(repo, "desktop", ".cache", "builder"));
  if (fromCache) return fromCache;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const full = join(dir, "makensis.exe");
    if (existsSync(full)) return full;
  }
  // NSIS from `choco install nsis` lands in Program Files (x86) even on a
  // 64-bit runner, so every Program Files flavour has to be checked.
  for (const base of [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.ProgramW6432,
    "C:\\Program Files",
    "C:\\Program Files (x86)",
  ]) {
    if (!base) continue;
    const full = join(base, "NSIS", "makensis.exe");
    if (existsSync(full)) return full;
  }
  return null;
}

const build = process.platform === "win32" ? makensis() : null;
const skip = build ? false : "makensis is not available on this host";

// One launcher, one install root for every case: the current release is
// "1.7.1" and the launcher stays the same, only the folders change.
const root = build ? mkdtempSync(join(tmpdir(), "openstv-launcher-")) : null;
const installRoot = root ? join(root, "OpenSTV") : null;
const launcher = root ? join(root, "OpenSTV-launcher.exe") : null;

function prepare() {
  // The launcher starts a stand-in process; on Windows its image can still be
  // mapped for a moment, so removal gets a few retries instead of failing.
  rmSync(installRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  mkdirSync(installRoot, { recursive: true });
}

function buildLauncher() {
  const src = join(root, "src");
  mkdirSync(src, { recursive: true });
  // Any program that exits at once: the launcher only needs a file named
  // OpenSTV.exe to start after unpacking.
  copyFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe"), join(src, "OpenSTV.exe"));
  const result = spawnSync(
    build,
    [
      "/V1",
      `/DOUTFILE=${launcher}`,
      `/DSOURCEDIR=${src}`,
      `/DICON=${icon}`,
      "/DAPPVERSION=1.7.1",
      `/DINSTALLROOT=${installRoot}`,
      "/DSILENTTEST",
      nsi,
    ],
    { encoding: "utf8", timeout: 120000 },
  );
  assert.equal(result.status, 0, `makensis failed: ${result.stdout ?? ""}${result.stderr ?? ""}`);
  assert.ok(existsSync(launcher), "launcher was built");
  // build.mjs turns the console launcher on with the same PE edit; without it
  // the test would exercise a GUI-subsystem binary that Windows starts
  // differently from the shipped one.
  useConsoleSubsystem(launcher);
}

// The launcher must reach a console (see the CLI output test), and build.mjs
// flips the PE subsystem from 2 to 3 after makensis. Keep the test binary in
// the same shape.
function useConsoleSubsystem(file) {
  const buf = readFileSync(file);
  const peOffset = buf.readUInt32LE(0x3c);
  const subsystemOffset = peOffset + 0x5c;
  if (buf.readUInt16LE(subsystemOffset) === 2) {
    buf.writeUInt16LE(3, subsystemOffset);
    writeFileSync(file, buf);
  }
}

function runLauncher() {
  // spawnSync waits for the launcher process itself; the app it starts is a
  // stand-in that exits immediately.
  const result = spawnSync(launcher, [], { encoding: "utf8", timeout: 120000 });
  assert.equal(result.status, 0, `launcher failed: ${result.stdout ?? ""}${result.stderr ?? ""}`);
}

function makeVersion(version) {
  const dir = join(installRoot, version);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "OpenSTV.exe"), "", "utf8");
  writeFileSync(join(dir, ".complete"), "", "utf8");
  return dir;
}

test("the launcher removes folders of other versions", { skip }, () => {
  buildLauncher();
  prepare();
  const old = makeVersion("1.6.0");
  runLauncher();
  assert.ok(!existsSync(old), "1.6.0 is deleted after 1.7.1 unpacks");
  assert.ok(existsSync(join(installRoot, "1.7.1", ".complete")), "the current version is unpacked");
});

test("service folders next to version folders are not touched", { skip }, () => {
  prepare();
  const old = makeVersion("1.6.0");
  // Names without two dots are not versions: a cache folder and a profile
  // folder must survive an update even though they sit in INSTALLROOT.
  const data = join(installRoot, "data");
  const profile = join(installRoot, "profile");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "cache.bin"), "x", "utf8");
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "settings.json"), "{}", "utf8");
  runLauncher();
  assert.ok(!existsSync(old), "1.6.0 is deleted");
  assert.ok(existsSync(join(installRoot, "1.7.1", ".complete")), "1.7.1 is unpacked");
  assert.ok(existsSync(join(data, "cache.bin")), "data is not a version folder and stays");
  assert.ok(existsSync(join(profile, "settings.json")), "profile is not a version folder and stays");
});

test("the current version folder and a running one are kept", { skip }, () => {
  prepare();
  const current = makeVersion("1.7.1");
  const running = makeVersion("1.5.0");
  // A file opened with FileShare.None makes the folder rename fail, the same
  // way a running OpenSTV locks its own directory.
  const script =
    `$f=[IO.File]::Open('${join(running, "OpenSTV.exe").replaceAll("'", "''")}','Open','Read','None'); ` +
    `Start-Process -FilePath '${launcher.replaceAll("'", "''")}' -Wait; ` +
    "Start-Sleep -Milliseconds 500; $f.Close()";
  const result = spawnSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", timeout: 120000 },
  );
  assert.equal(result.status, 0, `powershell failed: ${result.stdout ?? ""}${result.stderr ?? ""}`);
  assert.ok(existsSync(current), "the current version stays");
  assert.ok(existsSync(running), "a folder of a running version is not touched");
  assert.ok(!existsSync(join(installRoot, ".old-1.5.0")), "the failed rename is rolled back");
});

test("the keep-previous marker stops the cleanup", { skip }, () => {
  prepare();
  const old = makeVersion("1.6.0");
  writeFileSync(join(installRoot, "keep-previous"), "1\n", "utf8");
  runLauncher();
  assert.ok(existsSync(old), "1.6.0 stays when the marker is present");
});

test("the launcher forwards the CLI output and the exit code", { skip }, () => {
  prepare();
  const current = makeVersion("1.7.1");
  // robocopy prints its usage to stdout and returns 16: a stand-in that
  // proves both halves of the contract without Electron.
  copyFileSync(
    join(process.env.SystemRoot ?? "C:\\Windows", "System32", "robocopy.exe"),
    join(current, "OpenSTV.exe"),
  );
  const result = spawnSync(launcher, ["--cli", "--help"], { encoding: "utf8", timeout: 120000 });
  assert.equal(result.status, 16, `the child's exit code is returned: ${result.stdout ?? ""}${result.stderr ?? ""}`);
  assert.match(result.stdout ?? "", /\/COPY:DAT/, "the child's stdout reaches the caller");
});

test("the launcher accepts the cli alias but not a longer word", { skip }, () => {
  prepare();
  const current = makeVersion("1.7.1");
  copyFileSync(
    join(process.env.SystemRoot ?? "C:\\Windows", "System32", "robocopy.exe"),
    join(current, "OpenSTV.exe"),
  );
  // `cli` without dashes is normalized to `--cli` and still waits for the
  // child and forwards its exit code and output.
  const alias = spawnSync(launcher, ["cli", "--help"], { encoding: "utf8", timeout: 120000 });
  assert.equal(alias.status, 16, `the cli alias failed: ${alias.stdout ?? ""}${alias.stderr ?? ""}`);
  assert.match(alias.stdout ?? "", /\/COPY:DAT/, "the child's stdout reaches the caller");
  // `--clix` is not `--cli`: the whole argument is compared, so it takes the
  // GUI path (fire and forget) instead of the waiting CLI path.
  const longer = spawnSync(launcher, ["--clix", "--help"], { encoding: "utf8", timeout: 120000 });
  assert.notEqual(longer.status, 16, "--clix must not be taken for --cli");
});

// A stand-in OpenSTV.exe that prints every command-line argument it received,
// one per line. Compiled with the .NET Framework csc that ships with Windows;
// robocopy cannot echo its argv, and the point of the test is the exact bytes
// the child gets, not whether it exits cleanly.
function compileArgDump(target) {
  const src = join(root, "argdump.cs");
  writeFileSync(
    src,
    [
      "using System;",
      "class ArgDump {",
      "  static int Main(string[] args) {",
      "    foreach (string a in args) Console.WriteLine(\"arg=\" + a);",
      "    return 0;",
      "  }",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  for (const framework of ["Framework64", "Framework"]) {
    const csc = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "Microsoft.NET",
      framework,
      "v4.0.30319",
      "csc.exe",
    );
    if (!existsSync(csc)) continue;
    const compiled = spawnSync(csc, ["/nologo", `/out:${target}`, src], { encoding: "utf8", timeout: 120000 });
    assert.equal(compiled.status, 0, `csc failed: ${compiled.stdout ?? ""}${compiled.stderr ?? ""}`);
    return true;
  }
  return false;
}

test("the launcher passes metacharacters and spaces through untouched", { skip }, () => {
  prepare();
  const current = makeVersion("1.7.1");
  const stub = join(current, "OpenSTV.exe");
  if (!compileArgDump(stub)) return;
  const cable = "a & b | c > d < e ^ f % g h i";
  const path = "C:\\traces\\line 1.sor";
  const sentinel = join(root, "d");
  const result = spawnSync(launcher, ["--cli", "transform", "--cable", cable, path], {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(result.status, 0, `the launcher failed: ${result.stdout ?? ""}${result.stderr ?? ""}`);
  const lines = (result.stdout ?? "").trim().split(/\r?\n/);
  assert.deepEqual(lines, [
    "arg=--cli",
    "arg=transform",
    "arg=--cable",
    `arg=${cable}`,
    `arg=${path}`,
  ]);
  // No shell was involved: `>` did not create a file named `d`.
  assert.ok(!existsSync(sentinel), "the shell metacharacters were not interpreted");
});
