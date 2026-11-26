import test from "node:test";
import assert from "node:assert/strict";

import { navigationDecision, windowOpenDecision } from "../desktop/src/navigation.mjs";

const app = "http://127.0.0.1:51234/?token=abc";

test("the interface page itself stays in the window", () => {
  assert.equal(navigationDecision(app, app), "allow");
});

test("foreign http(s) links open externally", () => {
  assert.equal(navigationDecision("https://example.com/", app), "external");
  assert.equal(navigationDecision("http://127.0.0.1:51234/other", app), "external");
});

test("non-web schemes and garbage are blocked", () => {
  for (const target of ["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "data:text/html,x", "", "not a url"]) {
    assert.equal(navigationDecision(target, app), "block");
  }
});

test("popups follow the same scheme rules", () => {
  assert.equal(windowOpenDecision("https://example.com/"), "external");
  assert.equal(windowOpenDecision("file:///C:/secret.txt"), "block");
  assert.equal(windowOpenDecision("about:blank"), "block");
});
