// Process launching for the desktop shell. Every path/argument goes through an
// argument vector: no shell string is ever built from user data.
import { spawn, spawnSync } from "node:child_process";
import { dirname } from "node:path";

export const psQuote = (s) => String(s ?? "").replace(/'/g, "''");

export function powerShellScript(bodyLines) {
  return [
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Windows.Forms | Out-Null",
    ...bodyLines,
  ].join("\n");
}

export function runPowerShell(bodyLines, { timeout = 300000 } = {}) {
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", powerShellScript(bodyLines)],
    { encoding: "utf8", windowsHide: true, timeout }
  );
  if (r.error) return "";
  return (r.stdout || "").trim();
}

// Start a detached GUI process without cmd.exe or shell expansion.
export function spawnDetached(exe, args) {
  try {
    const child = spawn(exe, args, { windowsHide: true, detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

// Explorer cannot quote paths containing a comma, so reveal the folder instead.
export function revealPath(target, isFile) {
  if (isFile && !target.includes(",")) return spawnDetached("explorer.exe", [`/select,${target}`]);
  return spawnDetached("explorer.exe", [isFile ? dirname(target) : target]);
}

export function openUrl(url) {
  return spawnDetached("explorer.exe", [url]);
}
