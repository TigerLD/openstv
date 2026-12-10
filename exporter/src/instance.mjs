// Where a running instance publishes its port and session token. Kept out of
// %TEMP%: the token is a credential and must live in the user profile only.
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";

export function stateDir(env = process.env, platform = process.platform) {
  if (platform === "win32") {
    const appData = env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appData, "OpenSTV", "run");
  }
  const base = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(base, "openstv");
}

export function instanceFiles(env = process.env, platform = process.platform) {
  const dir = stateDir(env, platform);
  return { dir, port: join(dir, "openstv.port"), token: join(dir, "openstv.token") };
}

// The NSIS launcher keeps every unpacked release in %LOCALAPPDATA%\OpenSTV\
// <version> and reads this marker to decide whether to keep the previous one.
// The launcher deletes other version folders by default, so the marker exists
// only while the user has asked to keep them.
// The port and the session token are private to the user. On POSIX the folder
// is 0700 and each file 0600; on Windows the mode is accepted and ignored, the
// profile folder itself is already per-user.
export function ensureStateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // best effort: FAT/exFAT or a policy may refuse
  }
}

export function writePrivateFile(file, text) {
  ensureStateDir(dirname(file));
  writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // best effort
  }
}

export function launcherDir(env = process.env, platform = process.platform) {
  if (platform !== "win32") return null;
  const local = env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
  return join(local, "OpenSTV");
}

export function keepPreviousFile(env = process.env, platform = process.platform) {
  const dir = launcherDir(env, platform);
  return dir ? join(dir, "keep-previous") : null;
}
