// Shared text for report cells.
//
// A field can be genuinely unknown: instruments write 32700 into an event loss
// or slope to mean "not set", and that is parsed as null. Reports must print a
// dash, never 0.000 or 32.700.
export const DASH = "—";

export function numberOrDash(value, digits = 3) {
  return value == null || !Number.isFinite(Number(value)) ? DASH : Number(value).toFixed(digits);
}

// Human-readable CRC variant, shared by the CLI, GUI and reports. Both known
// variants are "standard" in the sense of "reproducible"; an unknown value is
// a vendor CRC. The UI never calls it an error.
export function checksumVariantLabel(variant) {
  if (variant === "xmodem") return "XMODEM";
  if (variant === "ccitt-false") return "standard";
  return "vendor";
}

// «CRC OK (стандартная)», «CRC OK (XMODEM)», «CRC не подтверждена
// (вендорская)», «CRC отсутствует». `t` is a translator function.
export function checksumStateText(state, t) {
  if (state === "ok-ccitt-false") return t("crc.okStandard");
  if (state === "ok-xmodem") return t("crc.okXmodem");
  if (state === "unverified") return t("crc.vendor");
  if (state === "missing") return t("crc.missing");
  return DASH;
}

export function integrityText(integrity, t) {
  if (integrity === "ok") return t("integrity.ok");
  if (integrity === "warnings") return t("integrity.warnings");
  if (integrity === "broken") return t("integrity.broken");
  return DASH;
}

// Warning shown after an edit: the CRC was recalculated and we name what the
// source file had. `source` is "standard" | "vendor" | "missing".
export function checksumRecalculatedText(source, t) {
  if (source === "vendor") return t("crc.recalculated.vendor");
  if (source === "missing") return t("crc.recalculated.missing");
  return t("crc.recalculated.standard");
}
