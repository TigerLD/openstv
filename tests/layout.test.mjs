// Layout contract for the main window: the root is a flex column, the status
// bar is outside the shrinking work area, file columns are fixed, and panel
// splitters are clamped and redrawn after a layout change.
import test from "node:test";
import assert from "node:assert/strict";

import { renderPage } from "../exporter/src/page.mjs";

const ru = renderPage("ru");

test("the root uses a full-height flex column and an opaque status bar", () => {
  assert.match(ru, /body \{[^}]*display:flex; flex-direction:column;/);
  assert.match(ru, /body \{[^}]*height:100vh;/);
  assert.match(ru, /body \{[^}]*overflow:hidden;/);
  assert.match(ru, /\.work \{[^}]*display:flex; flex:1; min-width:0; min-height:0; overflow:hidden;/);
  assert.match(ru, /\.statusbar \{[^}]*flex:none;[^}]*background:var\(--face\);[^}]*border-top:1px solid #c8c8c8;[^}]*overflow:hidden;/);
  assert.match(ru, /#vReadout \{[^}]*text-overflow:ellipsis;/);
});

test("the chart column has a minimum width and the side panes scroll separately", () => {
  assert.match(ru, /\.viewer \{[^}]*flex:1 1 auto; min-width:320px; min-height:0;/);
  assert.match(ru, /\.chartarea \{[^}]*min-height:160px;/);
  assert.match(ru, /\.side \{[^}]*overflow-y:auto;/);
  assert.match(ru, /\.eventarea \{[^}]*min-height:110px;/);
});

test("the file table uses fixed narrow columns and a flexible name column", () => {
  assert.match(ru, /\.filelist table \{ table-layout:fixed; width:100%; \}/);
  assert.match(ru, /nth-child\(1\)[^{]*\{ width:28px; \}/);
  assert.match(ru, /nth-child\(3\)[^{]*\{ width:75px; \}/);
  assert.match(ru, /nth-child\(4\)[^{]*\{ width:44px; \}/);
  assert.match(ru, /nth-child\(2\)[^{]*\{ width:auto; overflow:hidden; text-overflow:ellipsis;/);
});

test("splitters clamp the panes and block text selection while dragging", () => {
  for (const id of ["resizeFiles", "resizeSide", "resizeEvents"]) {
    assert.match(ru, new RegExp(`class="resizer [vh]" id="${id}"`));
  }
  assert.match(ru, /var PANEL_MIN = 180, CENTER_MIN = 320, CHART_MIN = 160, EVENTS_MIN = 110;/);
  assert.match(ru, /total \* 0\.4/);
  assert.match(ru, /setPointerCapture\(e\.pointerId\)/);
  assert.match(ru, /body\.resizing-col, body\.resizing-col \* \{ cursor:col-resize !important; user-select:none !important; \}/);
  assert.match(ru, /body\.resizing-row, body\.resizing-row \* \{ cursor:row-resize !important; user-select:none !important; \}/);
});

test("resize, fullscreen and ResizeObserver all schedule one redraw", () => {
  assert.match(ru, /new ResizeObserver\(function \(\) \{ relayout\(\); \}\)/);
  assert.match(ru, /requestAnimationFrame\(function \(\)/);
  assert.match(ru, /addEventListener\("resize", relayout\)/);
  assert.match(ru, /addEventListener\("fullscreenchange", relayout\)/);
});

test("the dB caption does not collide with the top Y label", () => {
  assert.match(ru, /var CH = \{ w: 1000, h: 340, l: 62, r: 18, t: 26, b: 36 \};/);
  assert.match(ru, /var dbLabelY = Math\.max\(10, T - 14\);/);
  assert.match(ru, /if \(i === 4 && py \+ 4 - dbLabelY < 30\) continue;/);
});

test("splitter tooltips are translated in the English page", () => {
  const en = renderPage("en");
  assert.match(en, /title="Resize the file list"/);
  assert.match(en, /title="Resize the parameters panel"/);
  assert.match(en, /title="Resize the event table"/);
});
