// OpenSTV desktop: native Windows window that hosts the local OpenSTV interface.
//
// The user interface itself is the same local web app that `OpenSTV.exe` opens
// in a browser. Here it runs inside an Electron BrowserWindow, so OpenSTV looks
// and behaves like a normal Windows application: own window, own taskbar icon,
// no address bar, no tabs.
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { app, BrowserWindow, Menu, dialog, screen, shell } from "electron";
import { startGui } from "../../exporter/src/gui.mjs";
import { instanceFiles } from "../../exporter/src/instance.mjs";
import { detectLang, normalizeLang, translator } from "../../exporter/src/i18n.mjs";
import { navigationDecision, windowOpenDecision } from "./navigation.mjs";

// `OpenSTV.exe --cli ...` (and `OpenSTV.exe cli ...`, normalized by the
// launcher) runs the batch interface instead of opening a window. The CLI is a
// separate bundle executed by the same Electron binary in Node.js mode, so its
// output, exit code and process.exit() never touch the GUI process.
const cliIndex = process.argv.indexOf("--cli");
if (cliIndex !== -1) {
  const cliArgs = process.argv.slice(cliIndex + 1);
  if (cliArgs.length === 0) cliArgs.push("--help");
  const result = spawnSync(process.execPath, [join(__dirname, "cli.cjs"), ...cliArgs], {
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (result.error) {
    console.error(`OpenSTV: cannot start the command line: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

// Electron and Chromium need a private runtime directory on Linux. Minimal
// sessions (AppImage without systemd, containers) often have no XDG_RUNTIME_DIR,
// and then the single-instance socket cannot be created. Create a per-user
// fallback before Electron asks for it.
if (process.platform === "linux" && !process.env.XDG_RUNTIME_DIR) {
  const dir = join(tmpdir(), `openstv-runtime-${process.getuid?.() ?? "user"}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    process.env.XDG_RUNTIME_DIR = dir;
  } catch {
    // startup will report the real failure below
  }
}

const FILES = instanceFiles();
const LOG_FILE = join(FILES.dir, "openstv-desktop.log");
try {
  mkdirSync(FILES.dir, { recursive: true });
} catch {
  // the first log() call will report the failure path
}

function savedLang() {
  try {
    return normalizeLang(readFileSync(join(FILES.dir, "openstv.lang"), "utf8"));
  } catch {
    return null;
  }
}

// The shell and the local server must agree on the language: the same saved
// choice, then the operating-system locale on the first run.
const LANG = savedLang() ?? detectLang();
const t = translator(LANG);

function log(message) {
  try {
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`, "utf8");
  } catch {
    // logging must never break startup
  }
}

let mainWindow = null;
let localServer = null;

function createWindow(url, openPath = null) {
  // Fit the screen: on a 1280x800 laptop a 920px-tall window would hang off the
  // bottom edge.
  const area = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1320, Math.max(960, area.width - 60));
  const height = Math.min(920, Math.max(620, area.height - 60));

  const win = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(980, width),
    minHeight: Math.min(640, height),
    center: true,
    title: "OpenSTV",
    backgroundColor: "#f2f5f9",
    autoHideMenuBar: true,
    show: false,
    icon: join(__dirname, "icon.ico"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: false,
      preload: join(__dirname, "preload.cjs"),
    },
  });

  win.once("ready-to-show", () => win.show());
  // Maximize/unmaximize and F11 can arrive before Chromium finishes the new
  // layout. The page uses ResizeObserver, and this repaint request closes the
  // gap where the old frame is still on screen for one extra paint.
  for (const event of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
    win.on(event, () => {
      if (!win.isDestroyed()) win.webContents.invalidate();
    });
  }
  win.on("closed", () => {
    mainWindow = null;
  });

  // Nothing outside the local interface should ever open in this window.
  win.webContents.on("will-navigate", (event, target) => {
    const decision = navigationDecision(target, url);
    if (decision === "allow") return;
    event.preventDefault();
    if (decision === "external") shell.openExternal(target);
  });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (windowOpenDecision(target) === "external") shell.openExternal(target);
    return { action: "deny" };
  });
  // The UI needs no camera/microphone/notifications; deny every permission.
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());

  // A failed load or a crashed renderer would otherwise leave a blank window
  // with no explanation. Show the same fatal dialog as a failed startup.
  win.webContents.on("did-fail-load", (_event, code, description, target, isMainFrame) => {
    if (!isMainFrame) return;
    log(`did-fail-load: ${code} ${description} ${target}`);
    showFatal(`cannot open the interface: ${description} (${code})`);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    log(`render-process-gone: ${details?.reason ?? "unknown"}`);
    showFatal(`the interface process stopped: ${details?.reason ?? "unknown"}`);
  });

  const target = openPath ? `${url}&open=${encodeURIComponent(openPath)}` : url;
  win.loadURL(target).catch((e) => {
    log(`loadURL failed: ${e?.message ?? e}`);
    showFatal(`cannot open the interface: ${e?.message ?? e}`);
  });
  return win;
}

// A .sor path on the command line (double-click, drag onto the exe, "Open
// with") opens that trace. Electron passes the file name as a plain argument.
function sorArgument(argv) {
  for (const arg of argv.slice(1)) {
    if (typeof arg === "string" && /\.sor$/i.test(arg)) return arg;
  }
  return null;
}

function openInWindow(path) {
  if (!path || !mainWindow || mainWindow.isDestroyed()) return;
  const text = JSON.stringify(String(path));
  mainWindow.webContents
    .executeJavaScript(`window.openstvOpenFile && window.openstvOpenFile(${text})`)
    .catch((e) => log(`cannot open ${path}: ${e?.message ?? e}`));
}

// Native file dialogs. The local server asks for them through startGui's
// `dialogs` hook, so the same GUI works in the Electron shell on Windows,
// Linux and macOS without PowerShell.
function electronFilters(filter) {
  const parts = String(filter || "").split("|");
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const extensions = parts[i + 1]
      .split(";")
      .map((mask) => mask.trim())
      .filter(Boolean)
      .map((mask) => (mask === "*.*" || mask === "*" ? "*" : mask.replace(/^\*\./, "")))
      .filter(Boolean);
    if (extensions.length) out.push({ name: parts[i] || t("desktop.files"), extensions });
  }
  return out.length ? out : [{ name: t("desktop.allFiles"), extensions: ["*"] }];
}

const dialogParent = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);

async function electronPickFolder(title, initial) {
  const options = {
    title,
    defaultPath: initial || undefined,
    properties: ["openDirectory", "createDirectory"],
  };
  const parent = dialogParent();
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled ? "" : result.filePaths[0] ?? "";
}

async function electronPickOpenFile(title, initial, filter, multiselect = false) {
  const options = {
    title,
    defaultPath: initial ? dirname(initial) : undefined,
    properties: multiselect ? ["openFile", "multiSelections"] : ["openFile"],
    filters: electronFilters(filter),
  };
  const parent = dialogParent();
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  if (result.canceled) return "";
  return multiselect ? result.filePaths.join("\n") : result.filePaths[0] ?? "";
}

async function electronPickSaveFile(title, initial, filter) {
  const options = {
    title,
    defaultPath: initial || undefined,
    filters: electronFilters(filter),
  };
  const parent = dialogParent();
  const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
  return result.canceled ? "" : result.filePath ?? "";
}

async function boot() {
  const started = await startGui({
    port: 0,
    openBrowser: false,
    onQuit: () => app.quit(),
    lang: LANG,
    dialogs: {
      pickFolder: electronPickFolder,
      pickOpenFile: electronPickOpenFile,
      pickSaveFile: electronPickSaveFile,
    },
  });
  localServer = started.server;

  const port = new URL(started.url).port;
  // Diagnostics: lets tools (and the CLI) find the running instance. The token
  // is a credential, so it lives in the profile and is removed on exit.
  try {
    mkdirSync(FILES.dir, { recursive: true });
    writeFileSync(FILES.port, port, { encoding: "utf8", mode: 0o600 });
    writeFileSync(FILES.token, started.token, { encoding: "utf8", mode: 0o600 });
  } catch {
    // not critical
  }
  log(`server listening on ${port}`);

  mainWindow = createWindow(started.url, sorArgument(process.argv));
  log("window created");
}

function showFatal(message) {
  log(`FATAL ${message}`);
  try {
    dialog.showErrorBox("OpenSTV", t("desktop.fatal", { error: message }));
  } catch {
    // dialog is not available before app is ready; nothing else to do
  }
}

log(`start: version=${app.getVersion()} electron=${process.versions.electron} pid=${process.pid}`);

// One instance only: a second double-click focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  log("another instance is running, exiting");
  // quit() alone can be ignored before the app is ready, so make sure we exit.
  app.quit();
  app.exit(0);
} else {
  app.setAppUserModelId("ru.openstv.app");

  app.on("second-instance", (_event, argv) => {
    log("second instance signal -> focusing window");
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    openInWindow(sorArgument(argv));
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await boot();
    } catch (e) {
      showFatal(e?.stack ?? String(e));
      app.quit();
    }
  });

  app.on("window-all-closed", () => {
    log("window closed");
    app.quit();
  });

  app.on("before-quit", () => {
    if (localServer) {
      try {
        localServer.close();
      } catch {
        // already closed
      }
      localServer = null;
    }
    for (const file of [FILES.port, FILES.token]) {
      try {
        unlinkSync(file);
      } catch {
        // already removed
      }
    }
  });

  process.on("uncaughtException", (e) => {
    log(`uncaught: ${e?.stack ?? e}`);
    showFatal(e?.message ?? String(e));
    app.exit(1);
  });
}
