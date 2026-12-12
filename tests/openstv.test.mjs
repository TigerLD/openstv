// Независимые проверки аудита. Положить в tests/openstv.test.mjs, запуск: npm test
// Файл самодостаточный: синтетический SOR v2 собирается ниже (по notes/05-sor-format.md).
import test from "node:test";
import assert from "node:assert/strict";

import { cp1251Decode } from "../exporter/src/cp1251.mjs";
import { parseSor, summarize, SorError } from "../exporter/src/sor.mjs";
import { updateSor, readTraceData } from "../exporter/src/writer.mjs";
import { toModel } from "../exporter/src/model.mjs";
import { buildProtocol } from "../exporter/src/protocol.mjs";
import { createSor } from "../exporter/src/generator.mjs";
import { eventsCsv } from "../exporter/src/csv.mjs";
import { psQuote } from "../exporter/src/shell.mjs";
import { isInside } from "../exporter/src/paths.mjs";
import { renderTracePng } from "../exporter/src/chartpng.mjs";

// ---------- синтетический SOR v2 ----------
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const i16 = (v) => { const b = Buffer.alloc(2); b.writeInt16LE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const cs = (s) => Buffer.concat([Buffer.isBuffer(s) ? s : Buffer.from(s, "latin1"), Buffer.from([0])]);
function crc16(buf) {
  let c = 0xffff;
  for (const b of buf) { c ^= b << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}
function build({ comment = "test", n = 1508, numTraces = 1 } = {}) {
  const gen = Buffer.concat([cs("GenParams"), Buffer.from("EN"), cs("SM"), cs("32"), u16(652), u16(1310), cs("1km"), cs("1m"), cs(" "), Buffer.from("NC"), i32(0), i32(0), cs("Op"), cs(comment)]);
  const sup = Buffer.concat([cs("SupParams"), cs("sup"), cs("otdr"), cs("123"), cs("mod"), cs("456"), cs("1.0"), cs("")]);
  const fxd = Buffer.concat([cs("FxdParams"), u32(1729080358), Buffer.from("km"), u16(1310), i32(0), i32(0), u16(1), u16(5), u32(707565), u32(n), u32(146600), u16(794), u32(0), u16(10), u32(0), i32(20), i32(0), u16(65535), i16(1000), u16(0), u16(1), u16(1), u16(3000), Buffer.from("ST"), i32(0), i32(0), i32(0), i32(0)]);
  const evs = [0, 1].map((i) => Buffer.concat([u16(i + 1), u32(10000 * (i + 1)), i16(200), i16(150), i32(-35000), Buffer.from("1FFFFFLS"), u32(1), u32(2), u32(3), u32(4), u32(5), cs("ev" + i)]));
  const key = Buffer.concat([cs("KeyEvents"), u16(2), ...evs, i32(1234), i32(0), u32(n * 10), u16(30000), i32(0), u32(n * 10)]);
  const raw = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) raw.writeUInt16LE(Math.min(65535, 3000 + i * 20 + (i % 97) * 3), i * 2);
  const dts = Buffer.concat([cs("DataPts"), u32(n), i16(numTraces), u32(n), u16(1000), raw]);
  const blocks = [["GenParams", gen], ["SupParams", sup], ["FxdParams", fxd], ["KeyEvents", key], ["DataPts", dts], ["Cksum", Buffer.concat([cs("Cksum"), Buffer.alloc(2)])]];
  const ents = Buffer.concat(blocks.map(([nm, b]) => Buffer.concat([cs(nm), u16(200), u32(b.length)])));
  const map = Buffer.concat([cs("Map"), u16(200), u32(12 + ents.length), u16(blocks.length + 1), ents]);
  const body = Buffer.concat([map, ...blocks.map((b) => b[1])]);
  const head = body.subarray(0, body.length - 2);
  const out = Buffer.concat([head, Buffer.alloc(2)]);
  out.writeUInt16LE(crc16(head), out.length - 2);
  return out;
}
const diffBytes = (a, b) => { let n = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++; return n + Math.abs(a.length - b.length); };

// ---------- парсер и запись ----------
test("cp1251: таблица совпадает с windows-1251 для 0x80..0xFF (кроме 0x98)", () => {
  const td = new TextDecoder("windows-1251");
  for (let b = 0x80; b <= 0xff; b++) {
    if (b === 0x98) continue;
    assert.equal(cp1251Decode(Buffer.from([b])), td.decode(Uint8Array.of(b)), `байт 0x${b.toString(16)}`);
  }
});

test("round-trip: updateSor({}) побайтно идентичен", () => {
  const f = build();
  assert.equal(Buffer.compare(updateSor(f, {}), f), 0);
});

test("правка только даты меняет ровно 4 байта даты и 2 байта CRC (UTF-8 комментарий)", () => {
  const f = build({ comment: Buffer.from("Проверка П", "utf8") });
  assert.equal(diffBytes(f, updateSor(f, { timestamp: 1700000000 })), 6);
});

test("усечённые файлы дают только SorError", () => {
  const f = build();
  for (let L = 0; L < f.length; L += 5) assert.throws(() => parseSor(f.subarray(0, L)), SorError);
});

test("огромное n в DataPts отклоняется", () => {
  const g = Buffer.from(build());
  g.writeUInt32LE(0xfffffff0, g.indexOf(Buffer.from("DataPts\0", "latin1"), 200) + 8);
  assert.throws(() => parseSor(g), SorError);
});

test("запись нескольких наборов DataPts явно отклоняется", () => {
  assert.throws(() => readTraceData(build({ numTraces: 2 })), SorError);
});

test("summarize().instrumentTotalLossDb берётся из KeyEvents.summary", () => {
  const p = parseSor(build());
  const s = summarize(p, "x");
  assert.equal(s.instrumentTotalLossDb, p.events.summary.totalLossDb);
  assert.equal(s.totalLossSource, "instrument");
});

test("генератор: версии Map и блоков 200", () => {
  assert.equal(createSor({}).readUInt16LE(4), 200);
});

test("CSV: значение с = в начале экранируется", () => {
  const m = { file: "a.sor", date: new Date(0), wavelengthNm: 1310, gen: { cableId: "=1+1", fiberId: "1", operator: "" }, events: [{ number: 1, type: "", distanceM: 0, spliceLossDb: 0, reflectionLossDb: 0, slopeDbPerKm: 0, comment: "" }] };
  assert.ok(!/^=/m.test(eventsCsv([m]).split("\r\n")[1].split(";")[3]));
});

// ---------- протокол (то, что ещё не исправлено) ----------
// `endEvent: false` keeps the generator from adding the far-end reflection, so
// this test still checks that the protocol uses the end event (3 km) and not
// the 5 km data window.
const linkModel = () => toModel(parseSor(createSor({ rangeM: 5000, points: 5000, slopeDbPerKm: 0.35, noiseDb: 0, endEvent: false, events: [{ distanceM: 3000, spliceLossDb: 0.1, reflectionLossDb: -45 }] })), "t.sor");
const firstRow = (html) => [...html.match(/<tbody><tr>([\s\S]*?)<\/tr>/)[1].matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);

test("протокол: длина = положение конца волокна, а не длина окна данных", () => {
  const cells = firstRow(buildProtocol([linkModel()], { kind: "rd-4", normPerKm: 0.3 }));
  assert.equal(cells[2], "3.000");
});

test("протокол: затухание включает затухание волокна (не менее 0.35*3 + 0.10 дБ)", () => {
  const cells = firstRow(buildProtocol([linkModel()], { kind: "rd-4", normPerKm: 0.3 }));
  assert.ok(Number(cells[3]) >= 1.15, `затухание ${cells[3]}`);
});

test("протокол: при норме 0.20 дБ/км линия не годна", () => {
  const cells = firstRow(buildProtocol([linkModel()], { kind: "rd-4", normPerKm: 0.2 }));
  assert.notEqual(cells.at(-1), "годен");
});

test("протокол: смоделированная трасса помечена баннером", () => {
  assert.match(buildProtocol([linkModel()], { kind: "rd-4" }), /СМОДЕЛИРОВАННАЯ ТРАССА/);
});

// ---------- оболочка, пути, график ----------
test("psQuote экранирует типографские одинарные кавычки", () => {
  for (const q of ["\u2018", "\u2019", "\u201a", "\u201b"]) {
    assert.ok(!psQuote(`a${q}b`).includes(`a${q}b`), `кавычка U+${q.codePointAt(0).toString(16)}`);
  }
});

test("isInside: корень файловой системы содержит вложенные пути", () => {
  const root = process.platform === "win32" ? "c:\\" : "/";
  const inner = process.platform === "win32" ? "c:\\Work\\x.sor" : "/tmp/x.sor";
  assert.equal(isInside(root, inner), true);
});

test("график: провал 5 дБ в одном отсчёте на 20000 точек виден", () => {
  const N = 20000;
  const base = Array.from({ length: N }, (_, i) => 40 - i * 0.0005);
  const dip = base.slice(); dip[1001] -= 5;
  const mk = (trace) => ({ trace, rangeM: 20000, events: [] });
  assert.notEqual(Buffer.compare(renderTracePng(mk(base)), renderTracePng(mk(dip))), 0);
});
