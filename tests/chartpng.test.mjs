import test from "node:test";
import assert from "node:assert/strict";

import { renderTracePng, scaleWindow } from "../exporter/src/chartpng.mjs";

const mk = (trace, extra = {}) => ({ trace, rangeM: trace.length, events: [], ...extra });
const differs = (a, b) => Buffer.compare(renderTracePng(a), renderTracePng(b)) !== 0;

test("a single-sample 5 dB dip in 20000 points is visible on the PNG", () => {
  const n = 20000;
  const base = Array.from({ length: n }, (_, i) => 40 - i * 0.0005);
  const dip = base.slice();
  dip[1001] -= 5;
  assert.ok(differs(mk(base), mk(dip)));
});

test("the last sample is drawn even when it is alone in the last column", () => {
  const n = 20000;
  const base = Array.from({ length: n }, (_, i) => 40 - i * 0.0005);
  const changed = base.slice();
  changed[n - 1] -= 5;
  assert.ok(differs(mk(base), mk(changed)));
});

test("the scale stops at the far end of the fibre, not at the data window", () => {
  const n = 1000;
  const trace = Array.from({ length: n }, (_, i) => (i < 500 ? 30 : 30 + (i - 500) * 0.2));
  const window = scaleWindow(mk(trace, { rangeM: 1000, fiberLengthM: 500 }));
  assert.equal(window.length, 500);
  assert.ok(Math.max(...window) === 30);
  assert.equal(scaleWindow(mk(trace, { rangeM: 1000 })).length, n);
});

test("event marks are drawn as numbered vertical lines", () => {
  const trace = Array.from({ length: 1000 }, () => 30);
  const plain = mk(trace, { rangeM: 1000 });
  const withEvent = mk(trace, {
    rangeM: 1000,
    events: [{ number: 7, distanceM: 500 }],
  });
  assert.ok(differs(plain, withEvent));
});
