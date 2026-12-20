// Build a standalone Windows executable: node.exe + SEA blob -> dist/OpenSTV.exe
//
//   node build.mjs
//
// The standalone build requires Windows and Node 24.x (see build-host.mjs).
// Requires (already installed in exporter/node_modules): esbuild, postject.
// postject rewrites bytes of the copied node.exe in place, which invalidates
// Node's own Authenticode signature: the produced OpenSTV.exe is unsigned and
// must be signed separately if it is distributed (notes/06-openstv-exe.md).
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync, readFileSync, statSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seaBuildHost } from "./build-host.mjs";

// Refuse to copy an ELF/Mach-O interpreter or a mismatched Node major before
// anything is built or loaded (see build-host.mjs). The bundler and the
// injector are imported only after the host check so that the refusal does
// not depend on installed dependencies.
try {
  seaBuildHost();
} catch (e) {
  console.error(`OpenSTV SEA build: ${e.message}`);
  process.exit(1);
}
const { build } = await import("esbuild");
const { default: postject } = await import("postject");

const root = dirname(fileURLToPath(import.meta.url));
const buildDir = join(root, "build");
const distDir = join(root, "dist");
const bundlePath = join(buildDir, "openstv.cjs");
const configPath = join(buildDir, "sea-config.json");
const blobPath = join(buildDir, "openstv.blob");
const exePath = join(distDir, "OpenSTV.exe");
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

mkdirSync(buildDir, { recursive: true });
mkdirSync(distDir, { recursive: true });

console.log("[1/4] bundling cli.mjs -> build/openstv.cjs");
await build({
  entryPoints: [join(root, "cli.mjs")],
  bundle: true,
  platform: "node",
  format: "cjs",
  // Both bundles target Node 22: that is the runtime embedded in Electron 45.
  // The SEA build runs on the system Node 24, and Node 22 syntax output is
  // valid there, so one target keeps the two builds consistent.
  target: "node22",
  outfile: bundlePath,
  legalComments: "none",
  // unzipper lazily requires the optional AWS SDK inside its S3 helper. The
  // application only opens local files, so the call is never reached; leaving
  // it external keeps the bundle free of a dependency we do not ship.
  external: ["@aws-sdk/client-s3"],
  banner: { js: "/* OpenSTV — Node.js Single Executable Application build */" },
  logLevel: "warning",
});

console.log("[2/4] generating SEA blob");
writeFileSync(
  configPath,
  JSON.stringify(
    {
      main: bundlePath,
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useCodeCache: false,
    },
    null,
    2
  )
);
const sea = spawnSync(process.execPath, ["--experimental-sea-config", configPath], { stdio: "inherit" });
if (sea.status !== 0) {
  console.error("sea-config failed");
  process.exit(sea.status ?? 1);
}

console.log("[3/4] copying node.exe");
retry(() => {
  if (existsSync(exePath)) rmSync(exePath, { force: true });
  copyFileSync(process.execPath, exePath);
});

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Antivirus may briefly hold a freshly written 92 MB executable; retry instead of failing.
function retry(fn, attempts = 12, delayMs = 700) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return fn();
    } catch (e) {
      last = e;
      if (!["EBUSY", "EPERM", "EACCES", "ENOENT"].includes(e.code)) throw e;
      sleepSync(delayMs);
    }
  }
  throw last;
}

console.log("[4/4] injecting blob into OpenSTV.exe");
await postject.inject(exePath, "NODE_SEA_BLOB", readFileSync(blobPath), { sentinelFuse: FUSE });

// Two flavours of the same binary:
//   OpenSTV.exe      - Windows GUI subsystem: double-click opens the browser UI, no console window.
//   OpenSTV-cli.exe  - console subsystem: normal command-line output.
function setSubsystem(file, value, label) {
  const buf = readFileSync(file);
  const peOffset = buf.readUInt32LE(0x3c);
  const subsystemOffset = peOffset + 0x5c;
  const current = buf.readUInt16LE(subsystemOffset);
  if (current !== 2 && current !== 3) {
    throw new Error(`unexpected PE subsystem ${current} in ${file}`);
  }
  buf.writeUInt16LE(value, subsystemOffset);
  retry(() => writeFileSync(file, buf));
  console.log(`      ${label}: subsystem ${current} -> ${value}`);
}

setSubsystem(exePath, 2, "OpenSTV.exe");

const cliPath = join(distDir, "OpenSTV-cli.exe");
retry(() => {
  if (existsSync(cliPath)) rmSync(cliPath, { force: true });
  copyFileSync(exePath, cliPath);
});
setSubsystem(cliPath, 3, "OpenSTV-cli.exe");

const mb = (statSync(exePath).size / 1048576).toFixed(1);
console.log(`done: ${exePath} (${mb} MB) and ${cliPath}`);
