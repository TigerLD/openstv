import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { instanceFiles, stateDir } from "../exporter/src/instance.mjs";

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
