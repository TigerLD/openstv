import test from "node:test";
import assert from "node:assert/strict";

import { cp1251Decode, cp1251Encode } from "../exporter/src/cp1251.mjs";

test("cp1251: high half decodes without NUL and without undefined gaps", () => {
  const high = Buffer.from(Array.from({ length: 128 }, (_, i) => 0x80 + i));
  const text = cp1251Decode(high);
  assert.equal(text.length, 128);
  assert.doesNotMatch(text, /\u0000/);
});

test("cp1251: ASCII is passed through unchanged", () => {
  const ascii = Buffer.from(Array.from({ length: 128 }, (_, i) => i));
  assert.equal(cp1251Decode(ascii), ascii.toString("latin1"));
});

test("cp1251: 0x98 is unassigned, 0x99..0x9F are the correct characters", () => {
  const decode = (byte) => cp1251Decode(Buffer.from([byte]));
  assert.equal(decode(0x98), "\ufffd");
  assert.equal(decode(0x99), "\u2122"); // ™
  assert.equal(decode(0x9a), "\u0459"); // љ
  assert.equal(decode(0x9b), "\u203a"); // ›
  assert.equal(decode(0x9c), "\u045a"); // њ
  assert.equal(decode(0x9d), "\u045c"); // ќ
  assert.equal(decode(0x9e), "\u045b"); // ћ
  assert.equal(decode(0x9f), "\u045f"); // џ
});

test("cp1251: Cyrillic round-trips", () => {
  const sample = "Проверка П №1, дБ/км";
  const bytes = cp1251Encode(sample);
  assert.equal(cp1251Decode(bytes), sample);
});

test("cp1251: every mapped byte round-trips through encode/decode", () => {
  for (let byte = 0x80; byte <= 0xff; byte++) {
    const ch = cp1251Decode(Buffer.from([byte]));
    if (ch === "\ufffd") continue;
    assert.equal(cp1251Encode(ch)[0], byte, `byte 0x${byte.toString(16)}`);
  }
});
