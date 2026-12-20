// Which desktop build steps a command line asks for. Kept pure so the rules
// are tested without running electron-builder or needing a real NSIS.
//
//   node build.mjs            bundle only (app/main.cjs, app/cli.cjs, preload)
//   node build.mjs --package  Windows: win-unpacked + NSIS launcher (win32 only)
//   node build.mjs --linux    Linux: AppImage + deb (linux only; implies packaging)
//
// `--win` is an explicit alias of `--package`. Packaging is never implied by
// the host OS: on Linux `node build.mjs` used to start electron-builder without
// any flag, although the documented default is "bundle only".
export function desktopBuildMode(argv, platform = process.platform) {
  const args = argv.slice(2);
  const has = (flag) => args.includes(flag);
  const linux = has("--linux");
  const win = has("--win") || has("--package");

  if (linux && win) {
    throw new Error("--linux cannot be combined with --package/--win");
  }
  if (linux) {
    if (platform !== "linux") {
      throw new Error(
        `--linux packages AppImage and deb and only runs on Linux (current platform: ${platform})`
      );
    }
    return { bundle: true, package: true, linux: true, win: false };
  }
  if (win) {
    if (platform !== "win32") {
      throw new Error(
        `--package/--win builds the Windows launcher and only runs on Windows (current platform: ${platform}); use --linux on Linux`
      );
    }
    return { bundle: true, package: true, linux: false, win: true };
  }
  return { bundle: true, package: false, linux: false, win: false };
}
