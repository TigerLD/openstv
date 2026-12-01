// Sandboxed preload: exposes only the path lookup needed for drag and drop.
// The page still talks to the local server over HTTP; it never gets Node.js.
const { contextBridge, webUtils } = require("electron");

contextBridge.exposeInMainWorld("openstvDesktop", {
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
});
