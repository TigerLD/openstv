// Navigation policy for the desktop window: the UI page itself stays in the
// window, ordinary web links open in the system browser, everything else is
// refused. Kept separate from Electron so it can be tested with plain Node.

export function navigationDecision(target, appUrl) {
  if (typeof target !== "string") return "block";
  if (target === appUrl) return "allow";
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return "block";
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") return "external";
  return "block";
}

export function windowOpenDecision(target) {
  if (typeof target !== "string") return "block";
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return "block";
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:" ? "external" : "block";
}
