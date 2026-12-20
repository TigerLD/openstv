// Per-instance API token check. The token is a credential: compare it through
// timingSafeEqual over equal-length UTF-8 byte buffers so the answer does not
// leak the length or a matching prefix through timing. A missing or non-string
// value is simply wrong, never an exception.
import { timingSafeEqual } from "node:crypto";

export function sameToken(given, secret) {
  if (typeof given !== "string" || typeof secret !== "string") return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
