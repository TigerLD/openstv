// Pure command-line parsing for the desktop shell. Kept apart from main.mjs so
// the rules can be tested without starting Electron.
//
// `OpenSTV.exe --cli ...` runs the batch interface. The NSIS launcher also
// accepts the shorter `cli` and rewrites it to `--cli`; the main process
// accepts it too, so the inner exe behaves the same when started directly (or
// on Linux, where there is no NSIS launcher).

export function cliInvocation(argv) {
  const args = argv.slice(1);
  const longIndex = args.indexOf("--cli");
  if (longIndex !== -1) {
    const rest = args.slice(longIndex + 1);
    return rest.length ? rest : ["--help"];
  }
  if (args[0] === "cli") {
    const rest = args.slice(1);
    return rest.length ? rest : ["--help"];
  }
  return null;
}

// A .sor path on the command line (double-click, drag onto the exe, "Open
// with") opens that trace in the window.
export function sorArgument(argv) {
  for (const arg of argv.slice(1)) {
    if (typeof arg === "string" && /\.sor$/i.test(arg)) return arg;
  }
  return null;
}
