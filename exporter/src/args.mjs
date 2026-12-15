// Command-line parsing shared by the CLI entry point and the tests.
//
// `--key=value` is accepted so a value may start with "--" (a file name or a
// template). A bare `--` ends option parsing: everything after it is a path,
// even when it looks like a flag.
// Options that always take a value. A bare `--name` used to become boolean
// `true`, which later turned into 1 in numeric code (a silent 1970 date or a
// 1 ns pulse), so it is rejected instead.
export const VALUE_FLAGS = new Set([
  "out", "out-dir", "date", "shift-days", "fiber-start", "fiber-id", "cable",
  "operator", "location-a", "location-b", "comment", "ior", "pulse",
  "averaging", "name-template", "port", "min-loss", "min-reflection",
  "noise-margin", "step-sigma", "min-spacing",
]);

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  let literal = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (literal) {
      positional.push(a);
      continue;
    }
    if (a === "--") {
      literal = true;
      continue;
    }
    if (a === "-h" || a === "-?" || a === "/?") {
      flags.help = true;
      continue;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 2) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
        continue;
      }
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else if (VALUE_FLAGS.has(key)) {
        throw new Error(`нужно значение для --${key}`);
      } else {
        flags[key] = true;
      }
      continue;
    }
    positional.push(a);
  }
  return { positional, flags };
}
