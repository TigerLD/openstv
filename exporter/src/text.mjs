// Text codec for SOR string fields.
//
// SR-4731 does not fix a code page for text fields; real files come in both
// Windows-1251 and UTF-8. We keep the original bytes when a field is not
// edited and decode with UTF-8 only when the bytes are a valid non-ASCII UTF-8
// sequence, otherwise with Windows-1251.
import { cp1251Decode, cp1251Encode } from "./cp1251.mjs";

const hasHighByte = (buf) => {
  for (const b of buf) if (b >= 0x80) return true;
  return false;
};

export function isUtf8Text(buf) {
  if (!hasHighByte(buf)) return false;
  const text = buf.toString("utf8");
  return Buffer.from(text, "utf8").equals(buf);
}

export function decodeField(buf) {
  return isUtf8Text(buf) ? buf.toString("utf8") : cp1251Decode(buf);
}

// Encode an edited value. Fields that were UTF-8 stay UTF-8; otherwise prefer
// Windows-1251 and fall back to UTF-8 when the text has no cp1251 mapping.
export function encodeField(text, originalBytes) {
  const s = String(text ?? "");
  if (originalBytes && isUtf8Text(originalBytes)) return Buffer.from(s, "utf8");
  const cp = cp1251Encode(s);
  return cp1251Decode(cp) === s ? cp : Buffer.from(s, "utf8");
}

export { cp1251Decode, cp1251Encode };
