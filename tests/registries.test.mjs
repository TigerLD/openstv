// Built-in and user registries for OTDR instruments and fibre cables.
// The browser keeps user rows in the application profile; these tests cover the
// data cleaning, merging and JSON round-trip without a DOM.
import test from "node:test";
import assert from "node:assert/strict";

import {
  CABLE_PRESETS,
  OTDR_PRESETS,
  cableAttenuation,
  findRegistryEntry,
  mergeRegistries,
  normalizeCable,
  normalizeOtdr,
  normalizeRegistries,
  parseRegistries,
  serializeRegistries,
} from "../exporter/src/registries.mjs";

test("built-in presets are valid and have unique ids", () => {
  const ids = new Set();
  for (const entry of OTDR_PRESETS) {
    assert.deepEqual(normalizeOtdr(entry), { ...entry });
    assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.wavelengthNm === 1310 || entry.wavelengthNm === 1550);
  }
  for (const entry of CABLE_PRESETS) {
    assert.deepEqual(normalizeCable(entry), { ...entry });
    assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.att1310 > 0 && entry.att1550 > 0);
  }
});

test("OTDR entries reject empty models and out-of-range values", () => {
  assert.equal(normalizeOtdr({}), null);
  assert.equal(normalizeOtdr({ maker: "EXFO", model: "FTB-200", wavelengthNm: 1550, ior: 0.5 }), null);
  assert.equal(normalizeOtdr({ maker: "EXFO", model: "FTB-200", wavelengthNm: 0, ior: 1.468 }), null);
  const ok = normalizeOtdr({ maker: " EXFO ", model: " FTB-200 ", wavelengthNm: "1550", ior: "1,46823" });
  assert.equal(ok.maker, "EXFO");
  assert.equal(ok.model, "FTB-200");
  assert.equal(ok.wavelengthNm, 1550);
  assert.equal(ok.ior, 1.4682);
});

test("cable entries need a name or a fibre type and finite attenuation", () => {
  assert.equal(normalizeCable({}), null);
  assert.equal(normalizeCable({ att1310: 0.35, att1550: 0.21, ior: 1.468 }), null);
  assert.equal(normalizeCable({ brand: "X", att1310: -1, att1550: 0.21, ior: 1.468 }), null);
  const ok = normalizeCable({ brand: "OK", maker: "Plant", fiberType: "G.652D", att1310: "0,35", att1550: "0,21", ior: 1.4677 });
  assert.equal(ok.att1310, 0.35);
  assert.equal(ok.att1550, 0.21);
  assert.equal(ok.id, "");
});

test("user registries drop presets, duplicates and invalid rows", () => {
  const own = normalizeRegistries({
    otdr: [
      { maker: "EXFO", model: "FTB-200", wavelengthNm: 1310, ior: 1.4677, builtin: true },
      { maker: "My", model: "OTDR", wavelengthNm: 1625, ior: 1.47 },
      { maker: "My", model: "OTDR", wavelengthNm: 1625, ior: 1.47 },
      { maker: "", model: "bad" },
    ],
    cables: [
      { brand: "Cable A", att1310: 0.3, att1550: 0.2, ior: 1.468 },
      { brand: "Cable A", att1310: 0.3, att1550: 0.2, ior: 1.468 },
    ],
  });
  assert.equal(own.otdr.length, 1);
  assert.equal(own.otdr[0].id, "user:otdr:1");
  assert.equal(own.cables.length, 1);
  assert.equal(own.cables[0].id, "user:cable:1");
});

test("merging keeps presets first and user rows after them", () => {
  const merged = mergeRegistries({
    otdr: [{ maker: "My", model: "OTDR", wavelengthNm: 1625, ior: 1.47 }],
    cables: [],
  });
  assert.equal(merged.otdr.length, OTDR_PRESETS.length + 1);
  assert.equal(merged.cables.length, CABLE_PRESETS.length);
  assert.equal(merged.otdr.at(-1).maker, "My");
});

test("JSON export and import round-trip user entries only", () => {
  const own = {
    otdr: [{ maker: "My", model: "OTDR", wavelengthNm: 1625, ior: 1.47 }],
    cables: [{ brand: "Cable A", maker: "Plant", fiberType: "G.652D", att1310: 0.3, att1550: 0.2, ior: 1.468 }],
  };
  const json = serializeRegistries(own);
  const parsed = parseRegistries(json);
  assert.equal(parsed.otdr.length, 1);
  assert.equal(parsed.cables.length, 1);
  assert.equal(parsed.cables[0].fiberType, "G.652D");

  const bare = parseRegistries('{"kind":"otdr","entries":[{"maker":"My","model":"OTDR","wavelengthNm":1310,"ior":1.468}]}');
  assert.equal(bare.otdr.length, 1);
  assert.equal(bare.cables.length, 0);
  const cableList = parseRegistries(
    '{"kind":"cables","entries":[{"brand":"Cable B","maker":"Plant","fiberType":"G.655","att1310":0.25,"att1550":0.22,"ior":1.469}]}'
  );
  assert.equal(cableList.cables.length, 1);
  assert.equal(cableList.cables[0].brand, "Cable B");
  assert.equal(cableList.otdr.length, 0);
  // A bare array is ambiguous: the same shape is an OTDR list or a cable list.
  assert.throws(() => parseRegistries('[{"maker":"My","model":"OTDR"}]'), /kind/);
  assert.throws(() => parseRegistries('{"kind":"fiber","entries":[]}'), /kind/);
  assert.throws(() => parseRegistries('{"version":1}'), /otdr/);
  assert.throws(() => parseRegistries("not json"), /invalid JSON/);
});

test("entries are found by id and cable attenuation follows the wavelength", () => {
  const merged = mergeRegistries({ otdr: [], cables: [] });
  assert.equal(findRegistryEntry(merged.cables, "builtin:cable-g652d").fiberType, "G.652D");
  assert.equal(findRegistryEntry(merged.cables, "missing"), null);
  const cable = findRegistryEntry(merged.cables, "builtin:cable-g652d");
  assert.equal(cableAttenuation(cable, 1310), 0.35);
  assert.equal(cableAttenuation(cable, 1550), 0.21);
  assert.equal(cableAttenuation(cable, 1625), null);
  assert.equal(cableAttenuation(cable, 1383), null);
});
