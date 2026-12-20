import test from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { instanceFiles, privateRuntimeDir, stateDir } from "../exporter/src/instance.mjs";

test("Windows state lives in the roaming profile, not in %TEMP%", () => {
  const env = { APPDATA: join("C:", "Users", "u", "AppData", "Roaming"), TEMP: join("C:", "Temp") };
  const dir = stateDir(env, "win32");
  assert.equal(dir, join(env.APPDATA, "OpenSTV", "run"));
  assert.notEqual(dir.toLowerCase(), tmpdir().toLowerCase());

  const files = instanceFiles(env, "win32");
  assert.equal(files.port, join(dir, "openstv.port"));
  assert.equal(files.token, join(dir, "openstv.token"));
  assert.equal(files.token.toLowerCase().startsWith(env.TEMP.toLowerCase()), false);
});

test("XDG state is used on other platforms", () => {
  const env = { XDG_STATE_HOME: join("/home", "u", ".state") };
  assert.equal(stateDir(env, "linux"), join(env.XDG_STATE_HOME, "openstv"));
});

test("stateDir falls back to the home profile when APPDATA is missing", () => {
  const dir = stateDir({}, "win32");
  assert.match(dir, /OpenSTV[\\/]run$/);
  assert.equal(dir.toLowerCase().includes("temp"), false);
});

test("the Linux runtime fallback is a private per-user directory", (t) => {
  const root = mkdtempSync(join(tmpdir(), "openstv-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const uid = lstatSync(root).uid;
  const env = {};
  const dir = privateRuntimeDir(root, uid, env);
  assert.equal(env.XDG_RUNTIME_DIR, dir);
  assert.equal(dir, join(root, `openstv-runtime-${uid}`));
  const st = lstatSync(dir);
  assert.ok(st.isDirectory());
  if (process.platform !== "win32") assert.equal(st.mode & 0o777, 0o700);
});

test("the runtime fallback refuses a folder owned by someone else", (t) => {
  const root = mkdtempSync(join(tmpdir(), "openstv-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ownerUid = lstatSync(root).uid;
  const otherUid = ownerUid + 1;
  // The folder has the name the other user id would use, but belongs to us.
  mkdirSync(join(root, `openstv-runtime-${otherUid}`));
  const env = {};
  assert.throws(
    () => privateRuntimeDir(root, otherUid, env),
    /not a private directory of the current user/
  );
  assert.equal(env.XDG_RUNTIME_DIR, undefined, "the refused folder is never exported");
});

test("the runtime fallback refuses a non-directory entry", (t) => {
  const root = mkdtempSync(join(tmpdir(), "openstv-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const uid = lstatSync(root).uid;
  writeFileSync(join(root, `openstv-runtime-${uid}`), "not a folder", "utf8");
  const env = {};
  assert.throws(
    () => privateRuntimeDir(root, uid, env),
    /not a private directory of the current user/
  );
  assert.equal(env.XDG_RUNTIME_DIR, undefined);
});
