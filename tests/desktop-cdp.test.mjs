// Chrome DevTools Protocol tests for the desktop shell.
//
// They launch the real Electron app in an isolated profile, drive the page over
// WebSocket and check the user-visible paths: scan a trace, open it, enable the
// experimental auto-detection, replace the event table and export the report.
// This catches a broken bundle or a preload/renderer mismatch that unit tests
// cannot see.
//
// The tests run only when OPENSTV_CDP=1 (the Windows build job) and the local
// Electron binary is installed; otherwise they are skipped with a clear reason.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createSor } from "../exporter/src/generator.mjs";
import { parseSor } from "../exporter/src/sor.mjs";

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

function call(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = 1_000_000 + Math.floor(Math.random() * 1_000_000);
    const timer = setTimeout(() => {
      ws.removeEventListener("message", onMessage);
      reject(new Error(`${method} timeout`));
    }, 10000);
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
      else resolve(data.result);
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(ws, expression, { awaitPromise = false } = {}) {
  const result = await call(ws, "Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise,
  });
  if (result?.exceptionDetails) {
    const error = result.exceptionDetails.exception;
    throw new Error(
      error?.description ?? error?.value ?? result.exceptionDetails.text ?? "evaluation failed"
    );
  }
  return result?.result?.value;
}

async function waitFor(ws, expression, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(ws, expression);
      if (value) return value;
    } catch (e) {
      lastError = e;
    }
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

// Answers JavaScript confirm/alert dialogs over CDP so a real confirm() in the
// page does not hang the scenario. Queued answers are consumed in order.
function dialogHandler(ws) {
  const seen = [];
  const answers = [];
  let nextId = 700_000;
  const onMessage = (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (data.method !== "Page.javascriptDialogOpening") return;
    const accept = answers.length ? answers.shift() : true;
    seen.push({ type: data.params.type, message: data.params.message, accept });
    ws.send(
      JSON.stringify({ id: nextId++, method: "Page.handleJavaScriptDialog", params: { accept } })
    );
  };
  ws.addEventListener("message", onMessage);
  return {
    seen,
    answers,
    enable: () => call(ws, "Page.enable"),
    close: () => ws.removeEventListener("message", onMessage),
  };
}

async function launchDesktop(t, { lang = "ru" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "openstv-cdp-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Keep the profile (language, settings, allow-list) out of the user's own
  // OpenSTV profile and out of the profile of a parallel test run.
  const appData = join(root, "appdata");
  const stateHome = join(root, "state");
  const profileDir =
    process.platform === "win32"
      ? join(appData, "OpenSTV", "run")
      : join(stateHome, "openstv");
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, "openstv.lang"), `${lang}\n`, "utf8");

  const port = 9300 + Math.floor(Math.random() * 500);
  const child = spawn(electron, [join(repo, "desktop"), `--remote-debugging-port=${port}`], {
    cwd: repo,
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      APPDATA: appData,
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: join(root, "config"),
      XDG_CACHE_HOME: join(root, "cache"),
    },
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

  const url = new URL(page.url);
  const token = url.searchParams.get("token") ?? "";
  assert.ok(token, "the page URL carries the API token");
  const dialogs = dialogHandler(ws);
  await dialogs.enable();
  t.after(() => dialogs.close());
  return { ws, root, profileDir, token, server: url.origin, dialogs };
}

function traceBuffer(events) {
  return createSor({
    rangeM: 1500,
    points: 3000,
    events: events ?? [
      { distanceM: 400, spliceLossDb: 0.5 },
      { distanceM: 1000, reflectionLossDb: -55 },
    ],
  });
}

async function readWorkbookCells(file) {
  const require = createRequire(join(repo, "exporter", "package.json"));
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(readFileSync(file));
  const cells = [];
  wb.worksheets.forEach((ws) =>
    ws.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? ""))))
  );
  return { wb, cells };
}

test("the desktop window answers over CDP and exposes the open-file hook", { skip }, async (t) => {
  const { ws } = await launchDesktop(t, { lang: "ru" });
  assert.equal(await evaluate(ws, "typeof window.openstvOpenFile"), "function");
});

test("three UI scenarios: scan, open a trace, auto-detect and export", { skip }, async (t) => {
  const { ws, root, profileDir, token, dialogs } = await launchDesktop(t, { lang: "ru" });
  const ready =
    'typeof window.openstvOpenFile === "function" && typeof COMMANDS === "object" && ' +
    'typeof profileReady !== "undefined" && profileReady === true && typeof view !== "undefined"';
  await waitFor(ws, ready, "page profile");
  assert.equal(await evaluate(ws, "document.documentElement.lang"), "ru");

  await t.test("RU: open one file, enable the experimental setting, auto-detect, export Excel", async () => {
    dialogs.answers.length = 0;
    const work = join(root, "scenario1");
    mkdirSync(work);
    const link = join(work, "link.sor");
    writeFileSync(link, traceBuffer());

    // The button and the command are hidden until the experimental setting is on.
    assert.equal(await evaluate(ws, 'document.querySelector("#setExperimental").checked'), false);
    assert.equal(await evaluate(ws, 'document.querySelector("#evDetect").hidden'), true);
    assert.equal(await evaluate(ws, 'document.querySelector("#setExperimentalHint").hidden'), true);

    await evaluate(ws, `window.openstvOpenFile(${JSON.stringify(link)})`);
    await waitFor(
      ws,
      'document.querySelectorAll("#tbody tr").length === 1 && !document.body.classList.contains("busy")',
      "scan result row"
    );
    await evaluate(ws, 'document.querySelector("#tbody tr").click()');
    await waitFor(
      ws,
      `view && view.path === ${JSON.stringify(link)} && !document.body.classList.contains("busy")`,
      "opened trace"
    );
    assert.equal(await evaluate(ws, "view.data.events.length"), 4);
    assert.equal(await evaluate(ws, 'document.querySelector("#vName").textContent'), "link.sor");

    // The command refuses while the setting is off and explains why in the log.
    await evaluate(ws, "COMMANDS.autodetect()");
    assert.match(
      await evaluate(ws, 'document.querySelector("#log").textContent'),
      /экспериментальная функция: включите её в настройках/
    );
    assert.equal(await evaluate(ws, "view.path"), link);

    await evaluate(
      ws,
      `(function () {
        const box = document.querySelector("#setExperimental");
        box.checked = true;
        box.dispatchEvent(new Event("change"));
      })()`
    );
    assert.equal(await evaluate(ws, 'document.querySelector("#evDetect").hidden'), false);
    assert.equal(await evaluate(ws, 'document.querySelector("#setExperimentalHint").hidden'), false);
    assert.equal(
      await evaluate(ws, 'document.querySelector("#evDetect").textContent.trim()'),
      "Автопоиск (эксперим.)"
    );

    const before = dialogs.seen.length;
    dialogs.answers.push(true);
    await evaluate(ws, 'document.querySelector("#evDetect").click()');
    const detected = join(work, "link_events.sor");
    await waitFor(
      ws,
      `view && view.path === ${JSON.stringify(detected)} && view.data.events.length >= 3 && !document.body.classList.contains("busy")`,
      "auto-detected table"
    );
    assert.equal(dialogs.seen.length, before + 1);
    assert.equal(dialogs.seen.at(-1).type, "confirm");
    assert.match(dialogs.seen.at(-1).message, /экспериментальная функция/);
    assert.equal(dialogs.seen.at(-1).accept, true);
    assert.match(await evaluate(ws, 'document.querySelector("#log").textContent'), /Автопоиск:/);

    const rebuilt = parseSor(readFileSync(detected));
    assert.match(rebuilt.sup.other, /автопоиск OpenSTV \d+\.\d+\.\d+, op=detect,/);

    const xlsx = join(work, "report.xlsx");
    const exp = await evaluate(
      ws,
      `(async () => {
        const r = await fetch("/api/export", {
          method: "POST",
          headers: { "content-type": "application/json", "x-openstv-token": TOKEN },
          body: JSON.stringify({ type: "xlsx", files: [view.path], out: ${JSON.stringify(xlsx)}, charts: false }),
        });
        return { status: r.status, body: await r.json() };
      })()`,
      { awaitPromise: true }
    );
    assert.equal(exp.status, 200, JSON.stringify(exp.body));
    assert.equal(resolve(exp.body.out), resolve(xlsx));
    assert.equal(exp.body.events, await evaluate(ws, "view.data.events.length"));
    const cells = (await readWorkbookCells(xlsx)).cells;
    assert.ok(
      cells.some((v) => v.includes("События найдены автоматически, требуется проверка оператором")),
      "the Excel report carries the auto-detection notice"
    );

    // The switch is persisted in the profile (saved through the debounced API).
    let saved = false;
    for (let i = 0; i < 30 && !saved; i++) {
      try {
        saved =
          JSON.parse(readFileSync(join(profileDir, "openstv-settings.json"), "utf8"))
            .setExperimental === true;
      } catch {
        saved = false;
      }
      if (!saved) await sleep(100);
    }
    assert.equal(saved, true, "setExperimental is saved in the profile");
  });

  await t.test("EN: reload, auto-detected events, CSV export in English", async () => {
    dialogs.answers.length = 0;
    await evaluate(
      ws,
      `(function () {
        const s = document.querySelector("#setLang");
        s.value = "en";
        s.dispatchEvent(new Event("change"));
      })()`
    );
    await waitFor(
      ws,
      'document.documentElement.lang === "en" && typeof window.openstvOpenFile === "function" && ' +
        'typeof profileReady !== "undefined" && profileReady === true && !document.body.classList.contains("busy")',
      "English page after reload"
    );
    assert.equal(await evaluate(ws, 'document.querySelector("#setExperimental").checked'), true);
    assert.equal(await evaluate(ws, 'document.querySelector("#evDetect").hidden'), false);
    assert.equal(
      await evaluate(ws, 'document.querySelector("#evDetect").textContent.trim()'),
      "Auto-detect (experimental)"
    );

    const work = join(root, "scenario2");
    mkdirSync(work);
    const second = join(work, "second.sor");
    writeFileSync(second, traceBuffer());
    await evaluate(ws, `window.openstvOpenFile(${JSON.stringify(second)})`);
    await waitFor(
      ws,
      'document.querySelectorAll("#tbody tr").length === 1 && !document.body.classList.contains("busy")',
      "EN scan result row"
    );
    await evaluate(ws, 'document.querySelector("#tbody tr").click()');
    await waitFor(
      ws,
      `view && view.path === ${JSON.stringify(second)} && !document.body.classList.contains("busy")`,
      "EN opened trace"
    );

    dialogs.answers.push(true);
    await evaluate(ws, 'document.querySelector("#evDetect").click()');
    const detected = join(work, "second_events.sor");
    await waitFor(
      ws,
      `view && view.path === ${JSON.stringify(detected)} && view.data.events.length >= 3 && !document.body.classList.contains("busy")`,
      "EN auto-detected table"
    );
    const dialog = dialogs.seen.at(-1);
    assert.equal(dialog.type, "confirm");
    assert.match(dialog.message, /Auto-detection is an experimental feature/);
    assert.equal(dialog.accept, true);

    const csv = join(work, "events.csv");
    const exp = await evaluate(
      ws,
      `(async () => {
        const r = await fetch("/api/export", {
          method: "POST",
          headers: { "content-type": "application/json", "x-openstv-token": TOKEN },
          body: JSON.stringify({ type: "csv", files: [view.path], out: ${JSON.stringify(csv)} }),
        });
        return { status: r.status, body: await r.json() };
      })()`,
      { awaitPromise: true }
    );
    assert.equal(exp.status, 200, JSON.stringify(exp.body));
    const text = readFileSync(csv, "utf8");
    assert.match(text, /Events were found automatically; operator verification is required/);
    assert.match(text, /SIMULATED TRACE\. Not a measurement result/);
    const notes = text
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((line) => line.slice(line.lastIndexOf(';"') + 2).replace(/"$/, ""));
    assert.equal(notes.length, 3, "one CSV row per detected event");
    for (const note of notes) {
      assert.doesNotMatch(note, /[\u0400-\u04FF]/, `the EN note has no Cyrillic: ${note}`);
      assert.doesNotMatch(note, /События найдены автоматически|изменено OpenSTV|автопоиск OpenSTV/);
    }
  });

  await t.test("EN: a disk root asks for confirmation, then a folder scan, auto-detect and export work", async () => {
    dialogs.answers.length = 0;
    const diskRoot = parse(resolve(tmpdir())).root;
    const before = dialogs.seen.length;
    dialogs.answers.push(false);
    await evaluate(
      ws,
      `(function () {
        pickedFiles = null;
        document.querySelector("#dir").value = ${JSON.stringify(diskRoot)};
        document.querySelector("#scan").click();
      })()`
    );
    await waitFor(
      ws,
      '!document.body.classList.contains("busy") && document.querySelector("#log").textContent.includes("Scan cancelled")',
      "cancelled disk-root scan"
    );
    assert.equal(dialogs.seen.length, before + 1);
    assert.equal(dialogs.seen.at(-1).type, "confirm");
    assert.match(dialogs.seen.at(-1).message, /Scanning a whole disk/);
    assert.equal(dialogs.seen.at(-1).accept, false);

    const work = join(root, "scenario3");
    mkdirSync(work);
    writeFileSync(join(work, "first.sor"), traceBuffer());
    writeFileSync(join(work, "other.sor"), traceBuffer());
    await evaluate(
      ws,
      `(function () {
        document.querySelector("#dir").value = ${JSON.stringify(work)};
        document.querySelector("#scan").click();
      })()`
    );
    await waitFor(
      ws,
      'document.querySelectorAll("#tbody tr").length === 2 && !document.body.classList.contains("busy")',
      "folder scan rows"
    );
    await evaluate(
      ws,
      `(function () {
        const row = Array.from(document.querySelectorAll("#tbody tr"))
          .find((tr) => tr.children[1].textContent === "other.sor");
        row.click();
      })()`
    );
    const source = join(work, "other.sor");
    await waitFor(
      ws,
      `view && view.path === ${JSON.stringify(source)} && !document.body.classList.contains("busy")`,
      "opened other.sor"
    );

    dialogs.answers.push(true);
    await evaluate(ws, 'document.querySelector("#evDetect").click()');
    const detected = join(work, "other_events.sor");
    await waitFor(
      ws,
      `view && view.path === ${JSON.stringify(detected)} && view.data.events.length >= 3 && !document.body.classList.contains("busy")`,
      "folder trace auto-detected"
    );
    assert.match(dialogs.seen.at(-1).message, /Auto-detection is an experimental feature/);

    const xlsx = join(work, "report.xlsx");
    const exp = await evaluate(
      ws,
      `(async () => {
        const r = await fetch("/api/export", {
          method: "POST",
          headers: { "content-type": "application/json", "x-openstv-token": TOKEN },
          body: JSON.stringify({ type: "xlsx", files: [view.path], out: ${JSON.stringify(xlsx)}, charts: false }),
        });
        return { status: r.status, body: await r.json() };
      })()`,
      { awaitPromise: true }
    );
    assert.equal(exp.status, 200, JSON.stringify(exp.body));
    assert.equal(exp.body.traces, 1);
    assert.ok(exp.body.events >= 3);
    const cells = (await readWorkbookCells(xlsx)).cells;
    assert.ok(
      cells.some((v) => v.includes("Events were found automatically; operator verification is required")),
      "the English Excel report carries the auto-detection notice"
    );
    assert.ok(
      !cells.some((v) => /События найдены автоматически|изменено OpenSTV|автопоиск OpenSTV/.test(v)),
      "the English Excel report has no Russian notice lines"
    );
  });
});
