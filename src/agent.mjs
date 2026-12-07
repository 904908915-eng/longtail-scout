// Agent loop: scan -> rank -> deep-dive top N -> alerts.
//
// The loop is deliberately rule-based and deterministic in v1: given the
// same dataset it always produces the same ranking, briefs and alerts.
// An LLM summarisation layer can be added later on top of the structured
// deep-dive facts (see README roadmap) without changing the scoring core.
import { scoreToken } from "./scoring.mjs";
import { SolanaMockAdapter } from "./adapters/solana.mjs";
import { fmtUsd, fmtPct, fmtNum } from "./format.mjs";

function maxDrawdown(token) {
  const s = token.series ?? [];
  let peak = -Infinity;
  let worst = 0;
  for (const d of s) {
    peak = Math.max(peak, d.price);
    if (peak > 0) worst = Math.min(worst, d.price / peak - 1);
  }
  return worst;
}

function deepDive(token, scored, solana) {
  const supply = solana.getTokenSupply(token);
  const largest = solana.getTokenLargestAccounts(token);
  const notes = [];
  if (scored.metrics.change30d > 0.5) notes.push(`Strong 30-day run (${fmtPct(scored.metrics.change30d)}) — check whether news or a single pool drives it.`);
  if (scored.metrics.liquidityChange7d > 0.2) notes.push(`Liquidity is building (${fmtPct(scored.metrics.liquidityChange7d)} in 7d).`);
  if (largest.top10Share > 0.5) notes.push(`Top-10 wallets hold ~${(largest.top10Share * 100).toFixed(0)}% of supply (mock) — concentration risk.`);
  if (scored.flags.length === 0) notes.push("No risk flags triggered by current rules.");
  if (scored.score >= 75) notes.push("Composite score is in the top band; still verify fundamentals manually before any decision.");
  return {
    change7d: scored.metrics.change7d,
    change30d: scored.metrics.change30d,
    maxDrawdown30d: Number(maxDrawdown(token).toFixed(4)),
    liquidityChange7d: scored.metrics.liquidityChange7d,
    volumeRatio: scored.metrics.volumeRatio,
    supplyCheck: {
      reportedTotalSupply: token.totalSupply,
      mockOnChainSupply: supply.value.uiAmount,
      match: supply.value.uiAmount === token.totalSupply,
    },
    top10HolderShare: largest.top10Share,
    notes,
  };
}

const SEVERITY_RANK = { critical: 0, warn: 1, info: 2 };

function buildAlerts(ranked, watchlistSymbols) {
  const alerts = [];
  for (const { token, scored } of ranked) {
    const watched = watchlistSymbols.includes(token.symbol);
    if (scored.score >= 75) {
      alerts.push({ symbol: token.symbol, type: "SCORE_ABOVE_75", severity: "info", message: `${token.symbol} scored ${scored.score.toFixed(1)} (grade ${scored.grade}) — crossed the research shortlist threshold.` });
    }
    for (const f of scored.flags) {
      if (f.severity === "critical" || watched) {
        alerts.push({ symbol: token.symbol, type: f.code, severity: f.severity, message: `${token.symbol}: ${f.message}` });
      }
    }
    if (scored.metrics.volumeRatio >= 5 && !scored.flags.some((f) => f.code === "VOLUME_SPIKE" && f.severity === "critical")) {
      // VOLUME_SPIKE already covered above when watched; ensure it surfaces for all tokens.
      if (!watched) alerts.push({ symbol: token.symbol, type: "VOLUME_SPIKE", severity: "warn", message: `${token.symbol}: 24h volume is ${fmtNum(scored.metrics.volumeRatio, 1)}x the 30-day median.` });
    }
    if (scored.metrics.change7d >= 0.5) {
      alerts.push({ symbol: token.symbol, type: "MOMENTUM_7D", severity: "info", message: `${token.symbol} is up ${fmtPct(scored.metrics.change7d)} in 7 days (liquidity ${fmtUsd(token.liquidityUsd)}).` });
    }
  }
  alerts.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.symbol.localeCompare(b.symbol) || a.type.localeCompare(b.type));
  return alerts;
}

export function runAgent({ adapter, topN = 5, watchlistSymbols = [] }) {
  const log = [];
  const meta = adapter.getMeta();
  const tokens = adapter.getTokens();
  log.push(`[scan] snapshot ${meta.snapshotDate}: ${tokens.length} tokens from adapter "${adapter.name}"`);

  const scoredAll = tokens.map((token) => ({ token, scored: scoreToken(token) }));
  log.push(`[score] scored ${scoredAll.length} tokens (liquidity/momentum/volatility/volume/age/fdv)`);

  const ranked = [...scoredAll].sort(
    (a, b) => b.scored.score - a.scored.score || a.token.symbol.localeCompare(b.token.symbol),
  );
  log.push(`[rank] top: ${ranked.slice(0, 3).map((r) => `${r.token.symbol} ${r.scored.score.toFixed(1)}`).join(", ")}`);

  const solana = new SolanaMockAdapter();
  for (let i = 0; i < Math.min(topN, ranked.length); i++) {
    ranked[i].deepDive = deepDive(ranked[i].token, ranked[i].scored, solana);
  }
  log.push(`[deep-dive] enriched top ${Math.min(topN, ranked.length)} with drawdown, supply check and holder concentration (mock Solana RPC)`);

  const alerts = buildAlerts(ranked, watchlistSymbols);
  log.push(`[alerts] ${alerts.length} alerts (${alerts.filter((a) => a.severity === "critical").length} critical)`);

  const flagCounts = {};
  for (const { scored } of ranked) for (const f of scored.flags) flagCounts[f.code] = (flagCounts[f.code] ?? 0) + 1;
  log.push(`[flags] ${Object.entries(flagCounts).sort().map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`);

  return { meta, ranked, alerts, log, flagCounts };
}
