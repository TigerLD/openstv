// Build script for the desktop app.
//
//   node build.mjs            bundle only (app/main.cjs) — on every platform
//   node build.mjs --package  Windows only: bundle, package win-unpacked, then
//                             build dist/OpenSTV.exe with the NSIS launcher
//   node build.mjs --linux    Linux only: bundle and package AppImage + deb
//                             (electron-builder needs its Linux tooling)
//
// Packaging is never implied by the host OS: `--linux` and `--package`/`--win`
// are explicit and refused on the wrong platform (see build-args.mjs).
//
// The final exe is a thin NSIS launcher: the first run unpacks the Electron app
// into %LOCALAPPDATA%\OpenSTV\<version> and starts it; later runs start the
// already unpacked copy. electron-builder's own `portable` target is not used
// because it deletes the unpacked files on every launch (see notes/07).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, copyFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { VERSION } from "../exporter/src/version.mjs";
import { desktopBuildMode } from "./build-args.mjs";
import { buildLauncherExe } from "./launcher.mjs";

// Check the flags and version before loading esbuild: a refused invocation
// must explain itself even where npm dependencies of the desktop app are not
// installed (for instance the repository test job).
const here = import.meta.dirname;
let mode;
try {
  mode = desktopBuildMode(process.argv);
} catch (e) {
  console.error(`desktop build: ${e.message}`);
  process.exit(1);
}
const linuxMode = mode.linux;
const packageMode = mode.package;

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

const { build } = await import("esbuild");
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
  // The CommonJS output has no import.meta, and main.mjs needs its own file
  // URL to find app/cli.cjs next to the bundle. Replace the empty import.meta
  // with the URL of the bundle itself (the banner binds it to __filename).
  define: { "import.meta.url": "__openstv_bundle_url" },
  banner: { js: 'const __openstv_bundle_url = require("node:url").pathToFileURL(__filename).href;' },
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

let size;
try {
  size = buildLauncherExe({ distDir, exePath, appOutDir, icon, nsiPath, version, makensis, run });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
console.log(`done: ${exePath} (${(size / 1024 / 1024).toFixed(1)} MiB, version ${version})`);
