// Build script for the desktop app.
//
//   node build.mjs            bundle only (app/main.cjs)
//   node build.mjs --package  bundle, package win-unpacked, then build
//                             dist/OpenSTV.exe with the NSIS launcher
//   node build.mjs --linux    bundle and package AppImage + deb (on any host;
//                             electron-builder needs its Linux tooling)
//
// The final exe is a thin NSIS launcher: the first run unpacks the Electron app
// into %LOCALAPPDATA%\OpenSTV\<version> and starts it; later runs start the
// already unpacked copy. electron-builder's own `portable` target is not used
// because it deletes the unpacked files on every launch (see notes/07).
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, copyFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { VERSION } from "../exporter/src/version.mjs";

const here = import.meta.dirname;
const linuxMode = process.argv.includes("--linux") || (process.platform === "linux" && !process.argv.includes("--win"));
const packageMode = process.argv.includes("--package") || linuxMode;

const distDir = join(here, "dist");
const appOutDir = join(here, "build", "out", "win-unpacked");
const exePath = join(distDir, "OpenSTV.exe");
const icon = join(here, "app", "icon.ico");
const nsiPath = join(here, "launcher", "openstv.nsi");
// Version comes from one source; the desktop manifest must agree with it.
const manifestVersion = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;
if (manifestVersion !== VERSION) {
  console.error(`version mismatch: desktop/package.json has ${manifestVersion}, exporter/src/version.mjs has ${VERSION}`);
  process.exit(1);
}
const version = VERSION;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: here, stdio: "inherit", ...options });
  if (result.error) {
    console.error(`  cannot run ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`  ${command} exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

function findInPath(name) {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const full = join(dir, name);
    if (existsSync(full)) return full;
  }
  return null;
}

// NSIS is not shipped here: electron-builder downloads it into its cache.
// The extracted folder name contains a hash, so search it recursively.
function findMakensis(root, depth = 0) {
  if (depth > 4 || !existsSync(root)) return null;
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

// NSIS produces a GUI-subsystem executable. The launcher also serves
// `OpenSTV.exe --cli ...`, where cmd/PowerShell must wait for the process and
// read its output. A console subsystem does that; the NSIS script calls
// FreeConsole() in GUI mode so a normal double-click does not leave a console.
function useConsoleSubsystem(file) {
  const buf = readFileSync(file);
  const peOffset = buf.readUInt32LE(0x3c);
  const subsystemOffset = peOffset + 0x5c;
  const current = buf.readUInt16LE(subsystemOffset);
  if (current !== 2 && current !== 3) {
    throw new Error(`unexpected PE subsystem ${current} in ${file}`);
  }
  if (current !== 3) {
    buf.writeUInt16LE(3, subsystemOffset);
    writeFileSync(file, buf);
    console.log(`      launcher subsystem ${current} -> 3 (console, detached in GUI mode)`);
  }
}

console.log("[1/4] bundling src/main.mjs -> app/main.cjs");
await build({
  entryPoints: [join(here, "src", "main.mjs")],
  outfile: join(here, "app", "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  // unzipper only loads @aws-sdk/client-s3 inside its S3 helper, which the
  // reporter never calls; keep it external instead of bundling a cloud SDK.
  external: ["electron", "@aws-sdk/client-s3"],
  legalComments: "none",
  logLevel: "warning",
});

// The command-line interface is the same code as before, but it ships inside
// the desktop release: `OpenSTV.exe --cli ...` runs it through Electron's
// Node.js mode (ELECTRON_RUN_AS_NODE). Keeping it as a separate bundle avoids
// starting Electron's GUI part and keeps process.exit() out of the main process.
console.log("[2/4] bundling exporter/cli.mjs -> app/cli.cjs");
await build({
  entryPoints: [join(here, "..", "exporter", "cli.mjs")],
  outfile: join(here, "app", "cli.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["@aws-sdk/client-s3"],
  legalComments: "none",
  logLevel: "warning",
});

// The preload script is plain CommonJS and stays readable: it is copied as is
// so the sandboxed renderer can ask Electron for dropped file paths.
copyFileSync(join(here, "src", "preload.cjs"), join(here, "app", "preload.cjs"));

if (!existsSync(icon)) {
  console.warn("      icon.ico missing: the window will use the default Electron icon");
}

if (!packageMode) {
  console.log("done: app/main.cjs and app/cli.cjs");
  process.exit(0);
}

const cli = join(here, "node_modules", "electron-builder", "out", "cli", "cli.js");
if (!existsSync(cli)) {
  console.error(`electron-builder not found: ${cli}`);
  process.exit(1);
}

if (linuxMode) {
  console.log("[3/4] packaging Linux AppImage and deb (electron-builder --linux)");
  run(process.execPath, [cli, "--linux", "AppImage", "deb"], {
    env: {
      ...process.env,
      ELECTRON_CACHE: join(here, ".cache"),
      ELECTRON_BUILDER_CACHE: join(here, ".cache", "builder"),
    },
  });
  const outDir = join(here, "build", "out");
  const artifacts = existsSync(outDir)
    ? readdirSync(outDir).filter((f) => /\.(AppImage|deb)$/i.test(f))
    : [];
  if (!artifacts.length) {
    console.error(`packaging failed: no AppImage/deb in ${outDir}`);
    process.exit(1);
  }
  // On a fresh checkout (CI) dist/ does not exist yet.
  mkdirSync(distDir, { recursive: true });
  for (const file of artifacts) copyFileSync(join(outDir, file), join(distDir, file));
  console.log(`done: ${artifacts.map((f) => join(distDir, f)).join(", ")} (version ${version})`);
  process.exit(0);
}
// Older builds left these in dist/: keep the folder holding just the final exe.
for (const stale of ["win-unpacked", "builder-debug.yml", "builder-effective-config.yaml"]) {
  rmSync(join(distDir, stale), { recursive: true, force: true });
}
console.log("[3/4] packaging win-unpacked (electron-builder --win dir)");
run(process.execPath, [cli, "--win", "dir"], {
  env: {
    ...process.env,
    ELECTRON_CACHE: join(here, ".cache"),
    ELECTRON_BUILDER_CACHE: join(here, ".cache", "builder"),
  },
});
if (!existsSync(join(appOutDir, "OpenSTV.exe"))) {
  console.error(`packaging failed: ${join(appOutDir, "OpenSTV.exe")} not found`);
  process.exit(1);
}

console.log("[4/4] building dist/OpenSTV.exe (NSIS launcher)");
// A fresh checkout has no dist folder, and makensis will not create it:
// without this it fails with "Can't open output file".
mkdirSync(distDir, { recursive: true });
const makensis =
  process.env.NSIS ??
  findMakensis(join(here, ".cache", "builder", "nsis-3.0.4.1")) ??
  findInPath("makensis.exe") ??
  (existsSync("C:\\Program Files (x86)\\NSIS\\makensis.exe")
    ? "C:\\Program Files (x86)\\NSIS\\makensis.exe"
    : null);
if (!makensis) {
  console.error("makensis.exe not found.");
  console.error("Set NSIS=<path to makensis.exe>, install NSIS, or run any electron-builder NSIS target once to download it.");
  process.exit(1);
}

run(makensis, [
  "/V2",
  `/DOUTFILE=${exePath}`,
  `/DSOURCEDIR=${appOutDir}`,
  `/DICON=${icon}`,
  `/DAPPVERSION=${version}`,
  nsiPath,
]);

useConsoleSubsystem(exePath);

if (!existsSync(exePath)) {
  console.error(`launcher build failed: ${exePath} not found`);
  process.exit(1);
}
const size = statSync(exePath).size;
console.log(`done: ${exePath} (${(size / 1024 / 1024).toFixed(1)} MiB, version ${version})`);
