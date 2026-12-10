// The GUI keeps its settings and user registries in files inside the profile
// directory. Chromium ties localStorage to an origin, and the server listens on
// a random port, so a value saved in one run used to disappear in the next.
//
// These tests start two servers on different ports with the same profileDir and
// check that the second one reads the files written through the first. A damaged
// file must fall back to defaults instead of breaking the page.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startGui } from "../exporter/src/gui.mjs";

const TOKEN = "profile-token";

function baseUrl(started) {
  return `http://127.0.0.1:${new URL(started.url).port}`;
}

async function call(base, path, { token = TOKEN, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers["x-openstv-token"] = token;
  const res = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // no JSON body
  }
  return { status: res.status, json };
}

function tempProfile() {
  return mkdtempSync(join(tmpdir(), "openstv-profile-"));
}

test("settings and registries survive a restart on another port", async () => {
  const dir = tempProfile();
  const settings = { dir: "C:\\traces", outDir: "C:\\out", setGrid: true, setUnits: "m" };
  const registries = {
    otdr: [{ maker: "Test", model: "T-1", wavelengthNm: 1310, ior: 1.4677 }],
    cables: [{ brand: "Test", fiberType: "G.652D", att1310: 0.35, att1550: 0.21, ior: 1.4682 }],
  };

  const first = await startGui({
    port: 0,
    openBrowser: false,
    token: TOKEN,
    lang: "ru",
    langFile: "",
    profileDir: dir,
  });
  try {
    const written = await call(baseUrl(first), "/api/profile", { body: { name: "settings", data: settings } });
    assert.equal(written.status, 200, JSON.stringify(written.json));
    const writtenReg = await call(baseUrl(first), "/api/profile", {
      body: { name: "registries", data: registries },
    });
    assert.equal(writtenReg.status, 200, JSON.stringify(writtenReg.json));

    assert.ok(existsSync(join(dir, "openstv-settings.json")), "settings file is in the profile");
    assert.ok(existsSync(join(dir, "openstv-registries.json")), "registries file is in the profile");
    assert.deepEqual(
      readdirSync(dir).filter((name) => name.endsWith(".tmp")),
      [],
      "an atomic write leaves no temporary files",
    );

    // The first server is still listening, so the second one must get a
    // different port. That is the situation that used to lose localStorage.
    const second = await startGui({
      port: 0,
      openBrowser: false,
      token: TOKEN,
      lang: "ru",
      langFile: "",
      profileDir: dir,
    });
    try {
      assert.notEqual(new URL(second.url).port, new URL(first.url).port, "two different ports");
      const loaded = await call(baseUrl(second), "/api/profile");
      assert.equal(loaded.status, 200);
      assert.deepEqual(loaded.json.settings, settings);
      assert.deepEqual(loaded.json.registries, registries);
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
});

test("a damaged profile file falls back to defaults without failing", async () => {
  const dir = tempProfile();
  writeFileSync(join(dir, "openstv-settings.json"), "{ this is not JSON", "utf8");
  writeFileSync(join(dir, "openstv-registries.json"), "null", "utf8");

  const started = await startGui({
    port: 0,
    openBrowser: false,
    token: TOKEN,
    lang: "ru",
    langFile: "",
    profileDir: dir,
  });
  try {
    const loaded = await call(baseUrl(started), "/api/profile");
    assert.equal(loaded.status, 200);
    assert.equal(loaded.json.settings, null, "damaged settings read as defaults");
    assert.equal(loaded.json.registries, null, "damaged registries read as defaults");

    // A fresh write repairs the file.
    const written = await call(baseUrl(started), "/api/profile", {
      body: { name: "settings", data: { dir: "C:\\ok" } },
    });
    assert.equal(written.status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "openstv-settings.json"), "utf8")), { dir: "C:\\ok" });
  } finally {
    await started.close();
  }
});

test("the profile API needs the instance token and a known file name", async () => {
  const dir = tempProfile();
  const started = await startGui({
    port: 0,
    openBrowser: false,
    token: TOKEN,
    lang: "ru",
    langFile: "",
    profileDir: dir,
  });
  try {
    const anonymous = await call(baseUrl(started), "/api/profile", { token: null });
    assert.equal(anonymous.status, 401, "no token: rejected");

    const badName = await call(baseUrl(started), "/api/profile", {
      body: { name: "../outside", data: { a: 1 } },
    });
    assert.equal(badName.status, 400, "a path outside the profile is not allowed");
    assert.ok(!existsSync(join(dir, "..", "outside")), "nothing is written outside the profile");

    const badData = await call(baseUrl(started), "/api/profile", {
      body: { name: "settings", data: [1, 2, 3] },
    });
    assert.equal(badData.status, 400, "settings must be a JSON object");
  } finally {
    await started.close();
  }
});

test("the page keeps localStorage only for the one-time migration", () => {
  const src = readFileSync(new URL("../exporter/src/page.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /localStorage\.setItem/, "settings are no longer written to the browser profile");
  assert.match(src, /"\/api\/profile"/, "the page talks to the profile API");
  assert.match(src, /openstv\.settings\.v1/, "old keys are still read once");
});

test("a profile larger than 1 MB is rejected", async () => {
  const dir = tempProfile();
  const started = await startGui({
    port: 0,
    openBrowser: false,
    token: TOKEN,
    lang: "ru",
    langFile: "",
    profileDir: dir,
  });
  try {
    const big = { blob: "x".repeat(1024 * 1024) };
    const res = await call(baseUrl(started), "/api/profile", { body: { name: "settings", data: big } });
    assert.equal(res.status, 413);
    assert.ok(!existsSync(join(dir, "openstv-settings.json")), "the oversized file is not written");
  } finally {
    await started.close();
  }
});
