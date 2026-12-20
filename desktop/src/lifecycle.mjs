// Window lifecycle helpers for the Electron shell, kept free of the electron
// module so tests can drive them with a fake webContents / BrowserWindow.
//
// A failed load or a crashed renderer would otherwise leave a blank window
// with no explanation; both are logged and reported through showFatal.
import { sorArgument } from "./args.mjs";

export function wireWebContents(webContents, { log, showFatal }) {
  webContents.on("did-fail-load", (_event, code, description, target, isMainFrame) => {
    if (!isMainFrame) return;
    log(`did-fail-load: ${code} ${description} ${target}`);
    showFatal(`cannot open the interface: ${description} (${code})`);
  });
  webContents.on("render-process-gone", (_event, details) => {
    const reason = details?.reason ?? "unknown";
    log(`render-process-gone: ${reason}`);
    showFatal(`the interface process stopped: ${reason}`);
  });
}

export function loadInterface(webContents, target, { log, showFatal }) {
  return webContents.loadURL(target).catch((e) => {
    log(`loadURL failed: ${e?.message ?? e}`);
    showFatal(`cannot open the interface: ${e?.message ?? e}`);
  });
}

// A second double-click focuses the existing window. When its command line
// carries a .sor path, the trace is opened there as well.
export function focusSecondInstance(mainWindow, argv, { log, openInWindow }) {
  log("second instance signal -> focusing window");
  if (!mainWindow) return false;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  const trace = sorArgument(argv);
  if (trace) openInWindow(trace);
  return true;
}
