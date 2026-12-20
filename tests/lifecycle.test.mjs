// Desktop window lifecycle: load failures, renderer crashes and the second
// instance focusing the existing window.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import {
  focusSecondInstance,
  loadInterface,
  wireWebContents,
} from "../desktop/src/lifecycle.mjs";

function fakeContents(load) {
  const contents = new EventEmitter();
  contents.loadURL = (target) => {
    contents.target = target;
    return load();
  };
  return contents;
}

test("did-fail-load reports only main-frame failures through the fatal dialog", () => {
  const contents = fakeContents(() => Promise.resolve());
  const logs = [];
  const fatals = [];
  wireWebContents(contents, {
    log: (message) => logs.push(message),
    showFatal: (message) => fatals.push(message),
  });

  // Fonts/iframes failing is normal and must not pop a dialog.
  contents.emit("did-fail-load", {}, -3, "ERR_ABORTED", "http://127.0.0.1/a", false);
  assert.deepEqual(fatals, []);
  assert.deepEqual(logs, []);

  contents.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://127.0.0.1:9/", true);
  assert.equal(fatals.length, 1);
  assert.match(fatals[0], /ERR_CONNECTION_REFUSED/);
  assert.match(fatals[0], /-102/);
  assert.match(logs[0], /did-fail-load: -102 ERR_CONNECTION_REFUSED http:\/\/127\.0\.0\.1:9\//);
});

test("render-process-gone explains why the window stopped", () => {
  const contents = fakeContents(() => Promise.resolve());
  const logs = [];
  const fatals = [];
  wireWebContents(contents, {
    log: (message) => logs.push(message),
    showFatal: (message) => fatals.push(message),
  });

  contents.emit("render-process-gone", {}, { reason: "crashed" });
  assert.match(logs[0], /render-process-gone: crashed/);
  assert.match(fatals[0], /interface process stopped: crashed/);

  contents.emit("render-process-gone", {}, {});
  assert.match(fatals[1], /unknown/);
});

test("loadInterface catches a rejected loadURL and reports it", async () => {
  const rejected = fakeContents(() => Promise.reject(new Error("ERR_FILE_NOT_FOUND")));
  const fatals = [];
  await loadInterface(rejected, "http://127.0.0.1:1234/", {
    log: () => {},
    showFatal: (message) => fatals.push(message),
  });
  assert.equal(rejected.target, "http://127.0.0.1:1234/");
  assert.equal(fatals.length, 1);
  assert.match(fatals[0], /ERR_FILE_NOT_FOUND/);

  const fine = fakeContents(() => Promise.resolve());
  await loadInterface(fine, "http://127.0.0.1:1234/?a=1", {
    log: () => {},
    showFatal: (message) => fatals.push(message),
  });
  assert.equal(fine.target, "http://127.0.0.1:1234/?a=1");
  assert.equal(fatals.length, 1, "a successful load reports nothing");
});

test("a second instance restores the window and opens the trace it was given", () => {
  const calls = [];
  const window = {
    isMinimized: () => true,
    restore: () => calls.push("restore"),
    show: () => calls.push("show"),
    focus: () => calls.push("focus"),
  };
  const logs = [];
  const opened = [];
  const options = {
    log: (message) => logs.push(message),
    openInWindow: (path) => opened.push(path),
  };

  assert.equal(
    focusSecondInstance(window, ["OpenSTV.exe", "C:\\traces\\line.SOR"], options),
    true
  );
  assert.deepEqual(calls, ["restore", "show", "focus"]);
  assert.deepEqual(opened, ["C:\\traces\\line.SOR"]);
  assert.match(logs[0], /second instance signal/);

  // A plain second launch only focuses the window without opening anything.
  focusSecondInstance(window, ["OpenSTV.exe"], options);
  assert.deepEqual(opened, ["C:\\traces\\line.SOR"]);

  // No window yet: the signal is ignored rather than throwing.
  assert.equal(focusSecondInstance(null, ["OpenSTV.exe", "C:\\a.sor"], options), false);
});
