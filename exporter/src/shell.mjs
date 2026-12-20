// Process launching for the desktop shell. Executables and their arguments are
// always passed as an argument vector, never as a shell string.
//
// The file dialogs are WinForms, so PowerShell receives a small script. Values
// inserted into that script (titles, filters, starting folders) go through
// psQuote and are never concatenated raw. Dialog scripts run asynchronously so
// the local HTTP server keeps answering while a dialog is open.
import { spawn } from "node:child_process";
import { dirname } from "node:path";

// Single quotes inside a PowerShell single-quoted string are doubled. The four
// typographic single quotes are escaped the same way: they are not delimiters
// in PowerShell, but normalising them keeps the quoted value unambiguous.
export const psQuote = (s) => String(s ?? "").replace(/['\u2018\u2019\u201a\u201b]/g, "''");

export function powerShellScript(bodyLines) {
  return [
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Windows.Forms | Out-Null",
    ...bodyLines,
  ].join("\n");
}

export function runPowerShell(bodyLines, { timeout = 300000 } = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    let timer;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", powerShellScript(bodyLines)],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // the process may have exited already
      }
      finish("");
    }, timeout);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", () => finish(""));
    child.on("close", () => finish(stdout.trim()));
  });
}

// Start a detached GUI process without cmd.exe or shell expansion. The
// promise rejects when the program cannot be started (ENOENT, EACCES, ...), so
// the caller reports the failure instead of assuming the folder or browser
// opened. Use `void ... .catch(...)` when no one waits for the result.
export function spawnDetached(exe, args) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe, args, { windowsHide: true, detached: true, stdio: "ignore" });
    } catch (error) {
      reject(error);
      return;
    }
    let settled = false;
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.once("spawn", () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve(true);
    });
  });
}

// Explorer cannot quote paths containing a comma, so reveal the folder instead.
// On Linux the desktop's file manager is opened with xdg-open.
export function revealPath(target, isFile) {
  if (process.platform !== "win32") return spawnDetached("xdg-open", [isFile ? dirname(target) : target]);
  if (isFile && !target.includes(",")) return spawnDetached("explorer.exe", [`/select,${target}`]);
  return spawnDetached("explorer.exe", [isFile ? dirname(target) : target]);
}

export function openUrl(url) {
  return spawnDetached(process.platform === "win32" ? "explorer.exe" : "xdg-open", [url]);
}
