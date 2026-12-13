// Minimal Chrome DevTools Protocol smoke test for the desktop shell.
//
// It launches the real Electron app, waits for the page target, and evaluates a
// small expression in the page over WebSocket. This catches a broken bundle or
// a preload/renderer mismatch that unit tests cannot see.
//
// The test runs only when OPENSTV_CDP=1 (the Windows build job) and the local
// Electron binary is installed; otherwise it is skipped with a clear reason.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const electron =
  process.platform === "win32"
    ? join(repo, "desktop", "node_modules", "electron", "dist", "electron.exe")
    : join(repo, "desktop", "node_modules", "electron", "dist", "electron");
const enabled = process.env.OPENSTV_CDP === "1" && existsSync(electron);
const skip = enabled
  ? false
  : `set OPENSTV_CDP=1 and install Electron (node desktop/node_modules/electron/install.js); looked for ${electron}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson(url, deadline) {
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
      lastError = new Error(`HTTP ${res.status}`);
    } catch (e) {
      lastError = e;
    }
    await sleep(250);
  }
  throw lastError ?? new Error(`no response from ${url}`);
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => reject(new Error("CDP websocket timeout")), 10000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener("error", (e) => {
      clearTimeout(timer);
      reject(e?.error ?? new Error("CDP websocket failed"));
    });
  });
}

async function evaluate(ws, expression) {
  const id = Math.floor(Math.random() * 1e6);
  const answer = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP evaluate timeout")), 10000);
    const onMessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      if (data.error) reject(new Error(data.error.message));
      else resolve(data.result?.result?.value);
    };
    ws.addEventListener("message", onMessage);
  });
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  return answer;
}

test("the desktop window answers over CDP and exposes the open-file hook", { skip }, async (t) => {
  const port = 9300 + Math.floor(Math.random() * 500);
  const child = spawn(electron, [join(repo, "desktop"), `--remote-debugging-port=${port}`], {
    cwd: repo,
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: "1" },
    stdio: "ignore",
  });
  t.after(() => {
    try {
      child.kill();
    } catch {
      // already gone
    }
  });

  const deadline = Date.now() + 45000;
  const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`, deadline);
  const page = targets.find((item) => item.type === "page" && /^https?:/.test(item.url));
  assert.ok(page, `no page target: ${JSON.stringify(targets)}`);

  const ws = await connect(page.webSocketDebuggerUrl);
  t.after(() => ws.close());
  // The page may still be parsing when the target appears.
  let title = "";
  while (Date.now() < deadline) {
    title = String((await evaluate(ws, "document.title")) ?? "");
    if (title) break;
    await sleep(250);
  }
  assert.equal(title, "OpenSTV");
  assert.equal(await evaluate(ws, "typeof window.openstvOpenFile"), "function");
});
