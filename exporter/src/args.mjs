// Command-line parsing shared by the CLI entry point and the tests.
//
// `--key=value` is accepted so a value may start with "--" (a file name or a
// template). A bare `--` ends option parsing: everything after it is a path,
// even when it looks like a flag.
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
      } else {
        flags[key] = true;
      }
      continue;
    }
    positional.push(a);
  }
  return { positional, flags };
}
