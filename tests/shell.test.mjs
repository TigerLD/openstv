import test from "node:test";
import assert from "node:assert/strict";

import { powerShellScript, psQuote, spawnDetached } from "../exporter/src/shell.mjs";

test("psQuote doubles single quotes and never emits a bare backslash escape", () => {
  assert.equal(psQuote("простой"), "простой");
  assert.equal(psQuote("a'b"), "a''b");
  assert.equal(psQuote("'; Remove-Item C:\\ -Recurse; '"), "''; Remove-Item C:\\ -Recurse; ''");
});

test("a quoted value cannot close the surrounding PowerShell string", () => {
  const user = "x'; Remove-Item -Recurse C:\\; '";
  const line = `$d.Description = '${psQuote(user)}'`;
  const quotes = (line.match(/'/g) || []).length;
  assert.equal(quotes % 2, 0);
  assert.ok(line.includes("''; Remove-Item"));
});

test("powerShellScript keeps the fixed preamble first", () => {
  const script = powerShellScript(["Write-Output 'x'"]);
  const lines = script.split("\n");
  assert.match(lines[0], /OutputEncoding/);
  assert.match(lines[1], /ErrorActionPreference/);
  assert.equal(lines.at(-1), "Write-Output 'x'");
});

test("spawnDetached launches an executable without a shell", () => {
  assert.equal(spawnDetached(process.execPath, ["-e", "0"]), true);
  assert.equal(spawnDetached("definitely-not-a-real-program-xyz", []), true);
});
