// Small formatting helpers shared by scoring explanations, reports and dashboard.
export function clamp(x, lo = 0, hi = 100) {
  if (!Number.isFinite(x)) return lo;
  return Math.min(hi, Math.max(lo, x));
}

export function fmtUsd(x) {
  if (!Number.isFinite(x)) return "n/a";
  const abs = Math.abs(x);
  if (abs >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(x / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(x / 1e3).toFixed(1)}k`;
  return `$${x.toFixed(2)}`;
}

export function fmtPct(x, digits = 1) {
  if (!Number.isFinite(x)) return "n/a";
  const sign = x > 0 ? "+" : "";
  return `${sign}${(x * 100).toFixed(digits)}%`;
}

export function fmtNum(x, digits = 2) {
  if (!Number.isFinite(x)) return "n/a";
  return Number(x).toFixed(digits);
}

export function escHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
