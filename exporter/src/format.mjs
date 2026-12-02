// Shared text for report cells.
//
// A field can be genuinely unknown: instruments write 32700 into an event loss
// or slope to mean "not set", and that is parsed as null. Reports must print a
// dash, never 0.000 or 32.700.
export const DASH = "—";

export function numberOrDash(value, digits = 3) {
  return value == null || !Number.isFinite(Number(value)) ? DASH : Number(value).toFixed(digits);
}
