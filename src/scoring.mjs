// Scoring engine.
//
// Composite 0-100 score from six components. The score is a research
// triage aid (what deserves a human's attention first), NOT a prediction
// and NOT financial advice. Every component emits a human-readable
// explanation, and rule-based risk flags are attached independently of
// the score so a high score can never hide a critical flag.
import { clamp, fmtUsd, fmtPct, fmtNum } from "./format.mjs";

export const WEIGHTS = {
  liquidity: 0.25,
  momentum: 0.2,
  volatility: 0.15,
  volume: 0.15,
  age: 0.1,
  fdv: 0.15,
};

export function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function priceAt(token, daysBack) {
  const s = token.series ?? [];
  if (!s.length) return token.price ?? 0;
  const idx = Math.max(0, s.length - 1 - daysBack);
  return s[idx].price;
}

export function pctChange(token, daysBack) {
  const now = token.price ?? priceAt(token, 0);
  const then = priceAt(token, daysBack);
  if (!then || then <= 0) return 0;
  return now / then - 1;
}

export function liquidityChange(token, daysBack) {
  const s = token.series ?? [];
  if (s.length < 2) return 0;
  const then = s[Math.max(0, s.length - 1 - daysBack)].liquidity;
  const now = token.liquidityUsd ?? s[s.length - 1].liquidity;
  if (!then || then <= 0) return now > 0 ? 1 : 0;
  return now / then - 1;
}

export function dailyVolatility(token) {
  const s = token.series ?? [];
  if (s.length < 3) return 0;
  const rets = [];
  for (let i = 1; i < s.length; i++) {
    if (s[i - 1].price > 0 && s[i].price > 0) rets.push(Math.log(s[i].price / s[i - 1].price));
  }
  if (!rets.length) return 0;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const varSum = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  return Math.sqrt(varSum);
}

export function volumeRatio(token) {
  const vols = (token.series ?? []).map((d) => d.volume);
  const med = median(vols);
  if (!med || med <= 0) return 0;
  return (token.volume24h ?? 0) / med;
}

export function fdvRatio(token) {
  if (!token.marketCap || token.marketCap <= 0) return token.fdv > 0 ? Infinity : 1;
  return token.fdv / token.marketCap;
}

// --- component scores (each 0-100) ---

export function liquidityScore(token) {
  const liq = token.liquidityUsd ?? 0;
  if (liq <= 0) return 0;
  return clamp(((Math.log10(liq) - 3) / 4) * 100);
}

export function momentumScore(token) {
  const s7 = 50 + 50 * Math.tanh(pctChange(token, 7) * 2.5);
  const s30 = 50 + 50 * Math.tanh(pctChange(token, 29) * 1.5);
  return clamp(0.6 * s7 + 0.4 * s30);
}

export function volatilityScore(token) {
  return clamp(100 - dailyVolatility(token) * 280);
}

export function volumeScore(token) {
  const r = volumeRatio(token);
  if (r <= 0) return 0;
  const z = (Math.log(r) - Math.log(1.5)) / 0.9;
  return clamp(100 * Math.exp(-(z * z) / 2));
}

export function ageScore(token) {
  // Unknown age (live tokens without a CoinGecko genesis date) scores a
  // neutral 50 instead of being treated as brand-new.
  if (token.ageDays == null) return 50;
  const age = token.ageDays;
  return clamp(15 + 85 * (1 - Math.exp(-age / 120)));
}

export function fdvScore(token) {
  const r = fdvRatio(token);
  if (!Number.isFinite(r)) return 0;
  if (r <= 1.2) return 100;
  return clamp(100 - (r - 1.2) * 14);
}

// --- flags ---

function flag(code, severity, message) {
  return { code, severity, message };
}

export function computeFlags(token) {
  const flags = [];
  const liq = token.liquidityUsd ?? 0;
  const liqCh7 = liquidityChange(token, 7);
  const vr = volumeRatio(token);
  const fr = fdvRatio(token);
  const vol = dailyVolatility(token);
  const ch7 = pctChange(token, 7);

  if (liq <= 0) flags.push(flag("NO_LIQUIDITY", "critical", "Liquidity is zero — exits may be impossible."));
  else if (liq < 10_000) flags.push(flag("LOW_LIQUIDITY", "warn", `Liquidity is only ${fmtUsd(liq)}; slippage risk is high.`));
  if (liqCh7 <= -0.7) flags.push(flag("LIQUIDITY_DROP", "critical", `Liquidity fell ${fmtPct(liqCh7)} in 7 days.`));
  else if (liqCh7 <= -0.4) flags.push(flag("LIQUIDITY_DROP", "warn", `Liquidity fell ${fmtPct(liqCh7)} in 7 days.`));
  if (vr >= 5) flags.push(flag("VOLUME_SPIKE", "warn", `24h volume is ${fmtNum(vr, 1)}x the 30-day median — possible pump or wash activity.`));
  if ((token.volume24h ?? 0) < 1_000 && liq > 0) flags.push(flag("THIN_VOLUME", "warn", `24h volume is only ${fmtUsd(token.volume24h ?? 0)}.`));
  if (fr > 10) flags.push(flag("EXTREME_FDV_RATIO", "critical", `FDV is ${fmtNum(fr, 1)}x market cap — heavy future unlock dilution.`));
  else if (fr > 5) flags.push(flag("EXTREME_FDV_RATIO", "warn", `FDV is ${fmtNum(fr, 1)}x market cap.`));
  if (token.ageDays != null && token.ageDays < 7) flags.push(flag("VERY_YOUNG_TOKEN", "warn", `Token is only ${token.ageDays} days old — minimal track record.`));
  if (vol > 0.25) flags.push(flag("HIGH_VOLATILITY", "warn", `Daily volatility is ${(vol * 100).toFixed(0)}% (stdev of log returns).`));
  if (ch7 <= -0.5) flags.push(flag("PRICE_CRASH_7D", "warn", `Price fell ${fmtPct(ch7)} in 7 days.`));
  if ((token.holders ?? Infinity) < 100) flags.push(flag("FEW_HOLDERS", "info", `Only ${token.holders} holders — concentration risk.`));
  return flags;
}

// --- composite ---

export function gradeFor(score) {
  if (score >= 75) return "A";
  if (score >= 60) return "B";
  if (score >= 45) return "C";
  if (score >= 30) return "D";
  return "F";
}

export function riskLevelFor(score, flags) {
  const critical = flags.filter((f) => f.severity === "critical").length;
  const warn = flags.filter((f) => f.severity === "warn").length;
  if (critical >= 2 || score < 30) return "Extreme";
  if (critical >= 1 || score < 45) return "High";
  if (warn >= 2 || score < 60) return "Moderate";
  return "Low";
}

export function scoreToken(token) {
  const components = {
    liquidity: liquidityScore(token),
    momentum: momentumScore(token),
    volatility: volatilityScore(token),
    volume: volumeScore(token),
    age: ageScore(token),
    fdv: fdvScore(token),
  };
  const score = clamp(
    Object.entries(WEIGHTS).reduce((acc, [k, w]) => acc + components[k] * w, 0),
  );
  const flags = computeFlags(token);
  const metrics = {
    change7d: pctChange(token, 7),
    change30d: pctChange(token, 29),
    liquidityChange7d: liquidityChange(token, 7),
    volumeRatio: volumeRatio(token),
    fdvRatio: fdvRatio(token),
    dailyVolatility: dailyVolatility(token),
  };
  const explanations = [
    `Liquidity ${fmtUsd(token.liquidityUsd ?? 0)} scores ${components.liquidity.toFixed(0)}/100 (log scale, $1k→0, $10M→100).`,
    `Momentum: 7d ${fmtPct(metrics.change7d)}, 30d ${fmtPct(metrics.change30d)} → ${components.momentum.toFixed(0)}/100.`,
    `Volatility: daily stdev ${(metrics.dailyVolatility * 100).toFixed(1)}% → ${components.volatility.toFixed(0)}/100 (calmer scores higher).`,
    `Volume: 24h is ${fmtNum(metrics.volumeRatio, 2)}x the 30-day median → ${components.volume.toFixed(0)}/100 (peaks near 1.5x).`,
    `Age: ${token.ageDays == null ? "unknown (no genesis date)" : `${token.ageDays} days`} → ${components.age.toFixed(0)}/100.`,
    `FDV/market-cap ratio ${Number.isFinite(metrics.fdvRatio) ? fmtNum(metrics.fdvRatio, 2) : "∞"}x → ${components.fdv.toFixed(0)}/100.`,
  ];
  return {
    tokenId: token.id,
    symbol: token.symbol,
    score: Number(score.toFixed(2)),
    grade: gradeFor(score),
    riskLevel: riskLevelFor(score, flags),
    components: Object.fromEntries(Object.entries(components).map(([k, v]) => [k, Number(v.toFixed(2))])),
    flags,
    metrics: Object.fromEntries(
      Object.entries(metrics).map(([k, v]) => [k, Number.isFinite(v) ? Number(v.toFixed(4)) : v]),
    ),
    explanations,
  };
}
