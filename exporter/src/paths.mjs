// Path allowlisting for the local API. Paths are compared after resolving
// symbolic links, so a link inside an allowed folder cannot reach another tree.
//
// Resolution is fail-closed: anything that cannot be proven to stay inside an
// allowed root (dangling link, link loop, non-directory in the middle, access
// error) becomes null, and null is never allowed.
import { lstatSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, parse, resolve, sep } from "node:path";

// A missing path is not a link; every other lstat failure is reported to the
// caller, which turns it into "not allowed".
function isSymlink(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return false;
    throw e;
  }
}

export function realPath(p) {
  if (p == null || p === "") return null;
  const input = resolve(String(p));
  // The last component is checked as is: a link there (even a dangling one)
  // is refused instead of being followed.
  try {
    if (isSymlink(input)) return null;
  } catch {
    return null;
  }

  let abs = input;
  const suffix = [];
  for (;;) {
    try {
      const real = realpathSync.native(abs);
      // We climbed up from a missing/ENOTDIR tail. The parent that did resolve
      // must be a directory, otherwise "file/child" would pass as a real path.
      if (suffix.length) {
        let st;
        try {
          st = statSync(real);
        } catch {
          return null;
        }
        if (!st.isDirectory()) return null;
      }
      return join(real, ...suffix);
    } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") return null;
      // A component that realpath could not resolve must not be silently
      // dropped: a dangling link here would let "link/child" pass as a plain
      // path inside the allowed folder.
      try {
        if (isSymlink(abs)) return null;
      } catch {
        return null;
      }
      const parent = dirname(abs);
      if (parent === abs) return null;
      suffix.unshift(basename(abs));
      abs = parent;
    }
  }
}

export function normPath(p) {
  const abs = realPath(p);
  if (abs == null) return null;
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

// A filesystem root ("C:\", "E:\", "/", "\\server\share\") is never implied by
// a typed folder: allowing it would expose the whole disk to the local API.
// parse().root is used instead of stripping separators, which turned "C:\"
// into the drive-relative "C:".
export function diskRoot(p) {
  return parse(resolve(String(p))).root;
}

export function isDiskRoot(p) {
  const abs = resolve(String(p));
  const root = parse(abs).root;
  if (!root) return false;
  return abs === root || abs === root.replace(/[\\/]+$/, "");
}

export function allowPath(allowed, p, { confirmRoot = false } = {}) {
  if (!allowed || p == null || p === "") return false;
  if (!confirmRoot && isDiskRoot(p)) return false;
  const abs = normPath(p);
  if (abs != null) {
    allowed.add(abs);
    return true;
  }
  return false;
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
  if (abs == null) return false;
  for (const root of allowed) {
    if (isInside(root, abs)) return true;
  }
  return false;
}

// A symbolic link is never a valid output target: O_EXCL does not reliably
// refuse one on Windows, so the check is explicit and runs before every write.
export function refuseSymlink(p) {
  try {
    if (lstatSync(p).isSymbolicLink()) {
      const err = new Error(`символическая ссылка не перезаписывается: ${basename(p)}`);
      err.code = "EEXIST";
      throw err;
    }
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return;
    throw e;
  }
}

// Create a report without ever replacing an existing file. The file is opened
// with O_EXCL ("wx"), so a name that appeared in the meantime is not clobbered;
// a normal collision gets _2, _3, ... A symbolic link (including a dangling one)
// is never followed and keeps the original EEXIST.
export function writeFileExclusive(path, data, options = {}) {
  const target = resolve(String(path));
  const opts = typeof options === "string" ? { encoding: options } : options;
  const ext = extname(target);
  const stem = ext ? target.slice(0, target.length - ext.length) : target;
  for (let n = 1; n <= 9999; n++) {
    const candidate = n === 1 ? target : `${stem}_${n}${ext}`;
    refuseSymlink(candidate);
    try {
      writeFileSync(candidate, data, { ...opts, flag: "wx" });
      return candidate;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let link = false;
      try {
        link = lstatSync(candidate).isSymbolicLink();
      } catch {
        // gone between the failed open and lstat: try the next suffix
      }
      if (link) throw e;
    }
  }
  throw new Error(`не удалось подобрать имя файла: ${basename(target)}`);
}
