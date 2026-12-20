// Host requirements for the standalone SEA build (exporter/build.mjs).
//
// The script copies the running node.exe (a Windows PE file), injects the SEA
// blob with postject and patches the PE subsystem. On any other platform
// process.execPath is an ELF/Mach-O file and the PE reads would interpret
// random bytes. The copied binary is also Node's own exe, so the build is
// pinned to the major version documented in notes/06-openstv-exe.md: a blob
// produced by a different major may not match the runtime that carries it.
export const SEA_NODE_MAJOR = 24;

export function seaBuildHost(host = { platform: process.platform, nodeVersion: process.versions.node }) {
  if (host.platform !== "win32") {
    throw new Error(
      `the standalone OpenSTV.exe build targets Windows (win32) only: it copies node.exe and patches its PE header; current platform is ${host.platform}`
    );
  }
  const major = Number(String(host.nodeVersion).split(".")[0]);
  if (major !== SEA_NODE_MAJOR) {
    throw new Error(
      `the standalone build is pinned to Node ${SEA_NODE_MAJOR}.x; current Node is ${host.nodeVersion}`
    );
  }
  return { nodeVersion: host.nodeVersion, platform: host.platform };
}
