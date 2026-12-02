// Path allowlisting for the local API. Paths are compared after resolving
// symbolic links, so a link inside an allowed folder cannot reach another tree.
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

export function realPath(p) {
  let abs = resolve(String(p));
  const suffix = [];
  for (;;) {
    try {
      return join(realpathSync.native(abs), ...suffix);
    } catch {
      const parent = dirname(abs);
      if (parent === abs) return resolve(String(p));
      suffix.unshift(basename(abs));
      abs = parent;
    }
  }
}

export function normPath(p) {
  const abs = realPath(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function allowPath(allowed, p) {
  if (allowed && p) allowed.add(normPath(p));
}

export function isInside(root, abs) {
  if (abs === root) return true;
  // A filesystem root already ends with a separator ("C:\", "/"), so appending
  // another one would build "C:\\" and never match a real child path.
  const prefix = root.endsWith(sep) ? root : root + sep;
  return abs.startsWith(prefix);
}

export function isAllowed(allowed, p) {
  if (!allowed || allowed.size === 0) return false;
  const abs = normPath(p);
  for (const root of allowed) {
    if (isInside(root, abs)) return true;
  }
  return false;
}
