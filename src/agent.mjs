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

function supplyMatches(reported, onChain) {
  if (onChain == null || reported == null) return null;
  return Math.abs(onChain - reported) <= Math.max(1, Math.abs(reported) * 0.001);
}

// solanaData: { supply, largest, account, sourceLabel } — supply/largest/
// account are adapter results ({ available, value, ... }); unavailable
// results degrade to explicit notes instead of failing the dive.
function deepDive(token, scored, solanaData) {
  const { supply, largest, account, sourceLabel } = solanaData;
  const supplyAvailable = supply?.available !== false && supply?.value?.uiAmount != null;
  const onChainSupply = supplyAvailable ? supply.value.uiAmount : null;
  const top10Share = largest?.available !== false ? largest?.top10Share ?? null : null;
  const notes = [];
  if (scored.metrics.change30d > 0.5) notes.push(`Strong 30-day run (${fmtPct(scored.metrics.change30d)}) — check whether news or a single pool drives it.`);
  if (scored.metrics.liquidityChange7d > 0.2) notes.push(`Liquidity is building (${fmtPct(scored.metrics.liquidityChange7d)} in 7d).`);
  if (top10Share != null && top10Share > 0.5) notes.push(`Top-10 wallets hold ~${(top10Share * 100).toFixed(0)}% of supply (${sourceLabel}) — concentration risk.`);
  if (!supplyAvailable) notes.push(`Solana supply check unavailable (${supply?.reason ?? "no data"}) — verify supply manually.`);
  if (account?.available && account.mintAuthority) notes.push("Mint authority is still active — total supply can increase.");
  if (account?.available && account.freezeAuthority) notes.push("Freeze authority is set — token accounts can be frozen by the authority.");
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
      onChainSupply,
      match: supplyMatches(token.totalSupply, onChainSupply),
      available: supplyAvailable,
      source: sourceLabel,
      unavailableReason: supplyAvailable ? null : supply?.reason ?? "no data",
    },
    top10HolderShare: top10Share,
    mintDecimals: account?.available ? account.decimals ?? null : null,
    mintAuthority: account?.available ? account.mintAuthority ?? null : null,
    freezeAuthority: account?.available ? account.freezeAuthority ?? null : null,
    notes,
  };
}

function mockSolanaData(token, solana) {
  return {
    supply: solana.getTokenSupply(token),
    largest: solana.getTokenLargestAccounts(token),
    account: solana.getAccountInfo(token),
    sourceLabel: "mock",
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

// solana: synchronous adapter for the deep-dive step (mock by default).
// Pass null to defer deep-dives to enrichDeepDives() with a live async
// Solana adapter; ranking/alerts are unaffected either way.
export function runAgent({ adapter, topN = 5, watchlistSymbols = [], solana = new SolanaMockAdapter() }) {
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

  if (solana) {
    for (let i = 0; i < Math.min(topN, ranked.length); i++) {
      ranked[i].deepDive = deepDive(ranked[i].token, ranked[i].scored, mockSolanaData(ranked[i].token, solana));
    }
    log.push(`[deep-dive] enriched top ${Math.min(topN, ranked.length)} with drawdown, supply check and holder concentration (mock Solana RPC)`);
  } else {
    log.push(`[deep-dive] deferred to live Solana RPC enrichment for top ${Math.min(topN, ranked.length)}`);
  }

  const alerts = buildAlerts(ranked, watchlistSymbols);
  log.push(`[alerts] ${alerts.length} alerts (${alerts.filter((a) => a.severity === "critical").length} critical)`);

  const flagCounts = {};
  for (const { scored } of ranked) for (const f of scored.flags) flagCounts[f.code] = (flagCounts[f.code] ?? 0) + 1;
  log.push(`[flags] ${Object.entries(flagCounts).sort().map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`);

  return { meta, ranked, alerts, log, flagCounts };
}

// Live deep-dive enrichment: replaces (or fills) the top-N deep dives
// with read-only Solana RPC data. Sequential per token so the RPC
// client's rate limiting sees a calm, ordered request stream. RPC
// failures arrive as { available: false } and surface as notes.
export async function enrichDeepDives(result, solana, topN = 5) {
  const n = Math.min(topN, result.ranked.length);
  let available = 0;
  for (let i = 0; i < n; i++) {
    const { token, scored } = result.ranked[i];
    const supply = await solana.getTokenSupply(token);
    const largest = await solana.getTokenLargestAccounts(token, supply?.value?.uiAmount ?? null);
    const account = await solana.getAccountInfo(token);
    result.ranked[i].deepDive = deepDive(token, scored, { supply, largest, account, sourceLabel: "solana-rpc" });
    if (supply?.available) available += 1;
  }
  result.log.push(
    `[deep-dive] live Solana RPC enrichment: supply data available for ${available}/${n} top tokens (read-only getTokenSupply/getTokenLargestAccounts/getAccountInfo)`,
  );
  return result;
}
