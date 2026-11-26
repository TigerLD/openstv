// Where a running instance publishes its port and session token. Kept out of
// %TEMP%: the token is a credential and must live in the user profile only.
import { homedir } from "node:os";
import { join } from "node:path";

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
