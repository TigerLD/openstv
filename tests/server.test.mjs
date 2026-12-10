import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startGui } from "../exporter/src/gui.mjs";
import { parseSor } from "../exporter/src/sor.mjs";

function request(port, { path = "/api/ping", method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("local server requires a session token", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const port = Number(new URL(url).port);
  const base = `http://127.0.0.1:${port}`;

  const noToken = await fetch(`${base}/api/ping`);
  assert.equal(noToken.status, 401);

  const withToken = await fetch(`${base}/api/ping`, { headers: { "x-openstv-token": token } });
  assert.equal(withToken.status, 200);

  const page = await fetch(`${base}/?token=${token}`);
  assert.equal(page.status, 200);
  const csp = page.headers.get("content-security-policy") || "";
  assert.match(csp, /script-src 'nonce-/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
});

test("foreign Origin and Host are rejected", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const port = Number(new URL(url).port);
  const base = `http://127.0.0.1:${port}`;

  const badOrigin = await fetch(`${base}/api/ping`, {
    headers: { "x-openstv-token": token, origin: "http://evil.example" },
  });
  assert.equal(badOrigin.status, 403);

  const badHost = await request(port, {
    path: "/api/ping",
    headers: { host: "evil.example", "x-openstv-token": token },
  });
  assert.equal(badHost.status, 403);

  const okHost = await request(port, {
    path: "/api/ping",
    headers: { host: `127.0.0.1:${port}`, "x-openstv-token": token },
  });
  assert.equal(okHost.status, 200);
});

test("API reads only paths selected by the user", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const scan = await fetch(`${base}/api/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ dir: fixtures }),
  }).then((r) => r.json());
  assert.ok(scan.total >= 1);

  const trace = await fetch(`${base}/api/trace`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ file: join(fixtures, "small.sor") }),
  });
  assert.equal(trace.status, 200);

  const outside = await fetch(`${base}/api/trace`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ file: join(dirname(fixtures), "..", "package.json") }),
  });
  assert.equal(outside.status, 403);

  const tooMany = await fetch(`${base}/api/export`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ type: "csv", files: Array.from({ length: 1001 }, (_, i) => `f${i}.sor`), out: join(fixtures, "x.csv") }),
  });
  assert.equal(tooMany.status, 413);
});

test("scan returns one page at a time and reports the full count", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const dir = mkdtempSync(join(tmpdir(), "openstv-scan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["a.sor", "b.sor", "c.sor"]) copyFileSync(join(fixtures, "small.sor"), join(dir, name));

  const call = (offset) =>
    fetch(`${base}/api/scan`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify({ dir, offset, limit: 2 }),
    }).then((r) => r.json());

  const first = await call(0);
  assert.equal(first.total, 2);
  assert.equal(first.foundTotal, 3);
  assert.equal(first.nextOffset, 2);

  const second = await call(first.nextOffset);
  assert.equal(second.total, 1);
  assert.equal(second.foundTotal, 3);
  assert.equal(second.nextOffset, null);

  const overlap = first.rows.map((r) => r.path).filter((p) => second.rows.some((r) => r.path === p));
  assert.deepEqual(overlap, []);
});

test("scan pages through explicitly selected files", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const dir = mkdtempSync(join(tmpdir(), "openstv-scan-files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = [];
  for (const name of ["a.sor", "b.sor", "c.sor", "d.sor", "e.sor"]) {
    const file = join(dir, name);
    copyFileSync(join(fixtures, "small.sor"), file);
    paths.push(file);
  }

  const call = (offset) =>
    fetch(`${base}/api/scan`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify({ files: paths, offset, limit: 2 }),
    }).then((r) => r.json());

  const first = await call(0);
  assert.equal(first.source, "files");
  assert.equal(first.total, 2);
  assert.equal(first.foundTotal, 5);
  assert.equal(first.nextOffset, 2);

  const second = await call(first.nextOffset);
  assert.equal(second.total, 2);
  assert.equal(second.nextOffset, 4);

  const last = await call(second.nextOffset);
  assert.equal(last.total, 1);
  assert.equal(last.nextOffset, null);
  const seen = new Set([...first.rows, ...second.rows, ...last.rows].map((r) => r.path));
  assert.equal(seen.size, 5);
});

test("cropping writes fewer points, a shorter range and a valid CRC", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const dir = mkdtempSync(join(tmpdir(), "openstv-crop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "trace.sor");
  copyFileSync(join(fixtures, "small.sor"), source);
  const original = parseSor(readFileSync(source));

  await fetch(`${base}/api/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ dir }),
  });

  const half = Math.round(original.fxd.rangeM / 2);
  const res = await fetch(`${base}/api/crop`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ file: source, aM: 0, bM: half, outDir: dir }),
  });
  assert.equal(res.status, 200);
  const payload = await res.json();

  const cropped = parseSor(readFileSync(payload.out));
  assert.ok(cropped.fxd.numDataPoints < original.fxd.numDataPoints);
  assert.ok(cropped.fxd.rangeM < original.fxd.rangeM + 0.001);
  assert.ok(cropped.fxd.rangeM >= half - 5);
  assert.equal(cropped.checksum.match, true);
  for (const ev of cropped.events.events) {
    assert.ok(ev.distanceM <= cropped.fxd.rangeM + cropped.fxd.resolutionM);
    assert.ok(ev.distanceM >= -1e-6);
  }
  const summary = cropped.events.summary;
  if (summary && Number.isFinite(summary.lossEndM)) {
    assert.ok(summary.lossEndM <= cropped.fxd.rangeM + cropped.fxd.resolutionM * 2);
  }
  if (summary) {
    for (const key of ["lossStartRaw", "lossEndRaw", "orlStartRaw", "orlFinishRaw"]) {
      if (typeof summary[key] === "number") {
        assert.ok(
          summary[key] >= 0 && summary[key] <= cropped.fxd.numDataPoints - 1,
          `${key}=${summary[key]} must stay inside the cropped trace`
        );
      }
    }
  }
});

test("event editing writes a new trace and keeps the event list ordered", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const dir = mkdtempSync(join(tmpdir(), "openstv-events-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "trace.sor");
  copyFileSync(join(fixtures, "small.sor"), source);

  // Scanning the folder is what makes it writable through the API.
  const scan = await fetch(`${base}/api/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ dir }),
  }).then((r) => r.json());
  assert.ok(scan.total >= 1);

  const edited = await fetch(`${base}/api/event`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-openstv-token": token },
    body: JSON.stringify({ file: source, action: "update", index: 1, event: { comment: "муфта" }, outDir: dir }),
  });
  assert.equal(edited.status, 200);
  const payload = await edited.json();
  assert.equal(payload.events, parseSor(readFileSync(source)).events.events.length);

  const parsed = parseSor(readFileSync(payload.out));
  assert.equal(parsed.events.events[0].comment, "муфта");
  for (let i = 1; i < parsed.events.events.length; i++) {
    assert.ok(parsed.events.events[i].distanceM >= parsed.events.events[i - 1].distanceM);
    assert.equal(parsed.events.events[i].number, i + 1);
  }
  assert.equal(parsed.checksum.match, true);
});

test("trace results never overwrite a previous file or leave the chosen folder", async (t) => {
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const dir = mkdtempSync(join(tmpdir(), "openstv-write-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "trace.sor");
  copyFileSync(join(fixtures, "small.sor"), source);
  const original = readFileSync(source);
  const post = (path, body) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });

  const scan = await post("/api/scan", { dir }).then((r) => r.json());
  assert.ok(scan.total >= 1);

  const trip = { file: source, aM: 0, bM: 300, outDir: dir };
  const first = await post("/api/crop", trip);
  assert.equal(first.status, 200);
  const firstOut = (await first.json()).out;
  const firstBytes = readFileSync(firstOut);

  const second = await post("/api/crop", trip);
  assert.equal(second.status, 200, "a repeat gets a new name instead of an error");
  const secondOut = (await second.json()).out;
  assert.notEqual(resolve(secondOut), resolve(firstOut));
  assert.equal(Buffer.compare(readFileSync(firstOut), firstBytes), 0, "the first result is left alone");
  assert.equal(Buffer.compare(readFileSync(source), original), 0, "the source is left alone");

  const created = await post("/api/create", { outDir: dir, name: "../escape", rangeM: 500, points: 300 });
  assert.equal(created.status, 200);
  const createdPath = (await created.json()).out;
  assert.equal(dirname(createdPath), dir, "a path-like name cannot escape the folder");
  assert.equal(createdPath, join(dir, "_escape.sor"));

  const repeated = await post("/api/create", { outDir: dir, name: "../escape", rangeM: 500, points: 300 });
  assert.equal(repeated.status, 400);

  const empty = await post("/api/trace", {});
  assert.equal(empty.status, 400);
  assert.match((await empty.json()).error, /не указан файл/);
});

test("browse uses the native dialogs injected by the desktop shell", async (t) => {
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const picked = join(fixtures, "small.sor");
  const calls = [];
  const dialogs = {
    pickFolder: async (title, initial) => {
      calls.push(["folder", title, initial]);
      return fixtures;
    },
    pickOpenFile: async (title, initial, filter, multiselect) => {
      calls.push(["open", title, initial, filter, multiselect]);
      return multiselect ? `${picked}\n${picked}` : picked;
    },
    pickSaveFile: async (title, initial, filter) => {
      calls.push(["save", title, initial, filter]);
      return join(fixtures, "out.xlsx");
    },
  };
  const { url, token, close } = await startGui({ port: 0, openBrowser: false, token: "test-token", dialogs, lang: "ru", langFile: "" });
  t.after(close);
  const base = new URL(url).origin;
  const post = (path, body) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-openstv-token": token },
      body: JSON.stringify(body),
    });

  const folder = await post("/api/browse", { kind: "dir", title: "Выбор папки", default: fixtures }).then((r) => r.json());
  assert.equal(folder.path, fixtures);

  const files = await post("/api/browse", { kind: "files" }).then((r) => r.json());
  assert.deepEqual(files.paths, [picked, picked]);

  const one = await post("/api/browse", { kind: "open" }).then((r) => r.json());
  assert.equal(one.path, picked);

  const saved = await post("/api/browse", { kind: "save", default: "report.xlsx" }).then((r) => r.json());
  assert.equal(saved.path, join(fixtures, "out.xlsx"));

  assert.deepEqual(calls.map((c) => c[0]), ["folder", "open", "open", "save"]);
  assert.equal(calls[1][4], true, "files asks for multiselect");
  assert.equal(calls[2][4], false, "open asks for one file");
  assert.match(calls[2][3], /\*\.sor/, "the SOR filter reaches the native dialog");

  // A path returned by the native dialog is trusted for later requests.
  const trace = await post("/api/trace", { file: picked });
  assert.equal(trace.status, 200);
});
