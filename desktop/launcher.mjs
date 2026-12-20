// Building dist/OpenSTV.exe with the NSIS launcher. Exported separately from
// build.mjs so a test can drive it with a fake makensis and prove dist/ is
// created before the compiler writes there.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";

// NSIS produces a GUI-subsystem executable. The launcher also serves
// `OpenSTV.exe --cli ...`, where cmd/PowerShell must wait for the process and
// read its output. A console subsystem does that; the NSIS script calls
// FreeConsole() in GUI mode so a normal double-click does not leave a console.
export function useConsoleSubsystem(file) {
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
  return current;
}

export function buildLauncherExe({ distDir, exePath, appOutDir, icon, nsiPath, version, makensis, run }) {
  // A fresh checkout has no dist folder, and makensis will not create it:
  // without this it fails with "Can't open output file".
  mkdirSync(distDir, { recursive: true });
  run(makensis, [
    "/V2",
    `/DOUTFILE=${exePath}`,
    `/DSOURCEDIR=${appOutDir}`,
    `/DICON=${icon}`,
    `/DAPPVERSION=${version}`,
    nsiPath,
  ]);
  if (!existsSync(exePath)) {
    throw new Error(`launcher build failed: ${exePath} not found`);
  }
  useConsoleSubsystem(exePath);
  return statSync(exePath).size;
}
