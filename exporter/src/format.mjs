// Shared text for report cells.
//
// A field can be genuinely unknown: instruments write 32700 into an event loss
// or slope to mean "not set", and that is parsed as null. Reports must print a
// dash, never 0.000 or 32.700.
export const DASH = "—";

export function numberOrDash(value, digits = 3) {
  return value == null || !Number.isFinite(Number(value)) ? DASH : Number(value).toFixed(digits);
}

// Human-readable CRC variant name, shared by the CLI, GUI and reports.
export function checksumVariantLabel(variant) {
  if (variant === "xmodem") return "XMODEM";
  if (variant === "ccitt-false") return "CCITT-FALSE";
  return "";
}

// "CRC OK (variant)", "CRC not confirmed (possibly vendor-specific)" or
// "CRC BAD" only for a structural problem. `t` is a translator function.
export function checksumStatusText(status, variant, t) {
  if (status === "ok") return t("crc.ok", { variant: checksumVariantLabel(variant) });
  if (status === "unconfirmed") return t("crc.unconfirmed");
  if (status === "bad") return t("crc.bad");
  return DASH;
}
