// CoinGecko live adapter.
//
// Data path (key never touches this code):
//   1. Responses are fetched into the file cache (data/cache/, 6h TTL)
//      either through the vault-backed helper
//      `python3 ~/workspace/custom-connectors/custom.coingecko/bin/cg_get.py "<path>" --out <file>`
//      (path overridable via CG_HELPER; credentials are injected by the
//      vault proxy, the helper itself holds no key), or — for external
//      users with their own key — direct fetch with COINGECKO_API_KEY.
//   2. The adapter maps cached/fetched JSON into the token shape the
//      scoring engine already consumes (see src/mockData.mjs).
//
// Endpoints (CoinGecko API v3, Analyst plan, pro-api host):
//   GET /coins/markets?vs_currency=usd&category=solana-ecosystem
//       &order=market_cap_desc&per_page=250&page=N&price_change_percentage=7d,30d
//   GET /coins/{id}/market_chart?vs_currency=usd&days=30   (finalists only)
//   GET /coins/{id}?localization=false&tickers=false&market_data=false
//       &community_data=false&developer_data=false          (finalists only)
//   GET /onchain/networks/solana/trending_pools             (GeckoTerminal)
//
// Universe selection: the solana-ecosystem market-cap ranking contains
// stablecoins (USDT, USDC, ...) near the top. Stablecoins are excluded
// first (their pegged prices would poison momentum/volatility signals),
// then the top 30 remaining majors are skipped and the next 120 form
// the long-tail scan universe.
//
// Two-stage enrichment (quota-friendly): every universe token first gets
// a *provisional* series interpolated from the 7d/30d percentage changes
// CoinGecko reports in the markets snapshot (anchors at day -30, -7, 0;
// geometric interpolation between anchors — labelled
// seriesProvisional=true, never presented as observed prices). The top
// `finalistCount` by provisional score then get real 30-day series from
// market_chart, mint/age from /coins/{id}, and real pool liquidity.
//
// Liquidity口径: `liquidityUsd` is the summed GeckoTerminal pool reserve
// (reserve_in_usd) for pools whose base token is this mint, when a pool
// matches (liquiditySource="geckoterminal-pool"). Otherwise a documented
// proxy is used: 2x 24h turnover capped at market cap
// (liquiditySource="volume-proxy") — long-tail pools commonly hold a low
// single-digit multiple of daily turnover, so this is a rough triage
// estimate, always labelled. Daily series liquidity scales the current
// figure by the token's market-cap path (pool depth is assumed to track
// market cap); for provisional tokens it is held flat at the proxy.
import { execFile } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HttpClient } from "./http.mjs";
import { scoreToken } from "../scoring.mjs";

const execFileAsync = promisify(execFile);

export const COINGECKO_BASE = "https://pro-api.coingecko.com/api/v3";
export const DEFAULT_HELPER_PATH = "/home/hatch/workspace/custom-connectors/custom.coingecko/bin/cg_get.py";

export const PLANNED_ENDPOINTS = [
  "GET /coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=N&price_change_percentage=7d,30d",
  "GET /coins/{id}/market_chart?vs_currency=usd&days=30",
  "GET /coins/{id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false",
  "GET /onchain/networks/solana/trending_pools",
];

export const LIVE_DISCLAIMER =
  "Research aid only — not financial advice. Scores are rule-based triage signals, not predictions. " +
  "Market data: CoinGecko (live fetch, see fetched-at time); on-chain checks: read-only Solana RPC. " +
  "Liquidity figures labelled volume-proxy are estimates, not observed pool reserves.";

// Stablecoins to exclude from the long-tail universe (by CoinGecko id and
// by symbol). Pegged assets have no momentum/volatility signal to score.
export const STABLECOIN_IDS = new Set([
  "tether",
  "usd-coin",
  "dai",
  "first-digital-usd",
  "true-usd",
  "usds",
  "ethena-usde",
  "paypal-usd",
  "usd1-wlfi",
  "euro-coin",
  "frax",
  "liquity-usd",
]);
export const STABLECOIN_SYMBOLS = new Set([
  "USDT",
  "USDC",
  "DAI",
  "FDUSD",
  "TUSD",
  "USDS",
  "USDE",
  "PYUSD",
  "USD1",
  "EURC",
  "FRAX",
  "LUSD",
]);

export function isStablecoin(row) {
  if (!row) return false;
  if (STABLECOIN_IDS.has(String(row.id ?? "").toLowerCase())) return true;
  if (STABLECOIN_SYMBOLS.has(String(row.symbol ?? "").toUpperCase())) return true;
  // Peg heuristic for stablecoins missing from the lists (e.g. AUSD, FRXUSD
  // in the 2026-12-07 live run): priced at ~$1 with near-zero 7d/30d drift.
  // A research ranking topped by dollar pegs is noise, so they leave the
  // universe the same way listed stablecoins do.
  const price = Number(row.current_price);
  const d7 = Math.abs(Number(row.price_change_percentage_7d_in_currency));
  const d30 = Math.abs(Number(row.price_change_percentage_30d_in_currency));
  return (
    Number.isFinite(price) &&
    price >= 0.97 &&
    price <= 1.03 &&
    Number.isFinite(d7) &&
    d7 < 1 &&
    Number.isFinite(d30) &&
    d30 < 2
  );
}

// Long-tail universe: drop stablecoins, skip the top `skipTop` majors,
// take the next `universeSize`. Rows must arrive market-cap-descending.
export function selectLongTailUniverse(rows, { skipTop = 30, universeSize = 120 } = {}) {
  const filtered = (rows ?? []).filter((r) => !isStablecoin(r));
  return filtered.slice(skipTop, skipTop + universeSize);
}

// Documented liquidity proxy (see header): 2x 24h turnover, capped at
// market cap. Only used until a real pool reserve matches.
export function liquidityProxy(row) {
  const volume = row.total_volume ?? 0;
  const mcap = row.market_cap ?? 0;
  if (!(volume > 0)) return 0;
  const proxy = volume * 2;
  return mcap > 0 ? Math.min(proxy, mcap) : proxy;
}

function dateMinusDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// Provisional 31-point series from reported 7d/30d % changes. Anchors:
// day-30 = price/(1+ch30), day-7 = price/(1+ch7), day-0 = price;
// geometric interpolation between anchors. Volume/liquidity held flat at
// the snapshot values. This is an interpolation for preliminary ranking,
// replaced by the real market_chart series for finalists.
export function provisionalSeries({ price, change7dPct, change30dPct, volume24h, liquidityUsd, fetchedAt }) {
  const endDate = (fetchedAt ?? new Date().toISOString()).slice(0, 10);
  const anchor = (pct) => {
    if (pct == null || !Number.isFinite(pct) || pct <= -100) return price;
    return price / (1 + pct / 100);
  };
  const p30 = anchor(change30dPct);
  const p7 = anchor(change7dPct);
  const series = [];
  for (let d = 0; d <= 30; d++) {
    let p;
    if (d <= 23) p = p30 > 0 && p7 > 0 ? p30 * (p7 / p30) ** (d / 23) : price;
    else p = p7 > 0 && price > 0 ? p7 * (price / p7) ** ((d - 23) / 7) : price;
    series.push({
      date: dateMinusDays(endDate, 30 - d),
      price: Number(p.toFixed(8)),
      volume: volume24h ?? 0,
      liquidity: liquidityUsd ?? 0,
    });
  }
  return series;
}

// Pure mapping from a /coins/markets row to our token shape (provisional
// series; finalists are enriched later). Exported for fixture tests.
export function mapMarketsRow(row, { fetchedAt } = {}) {
  const price = row.current_price ?? 0;
  const volume24h = row.total_volume ?? 0;
  const change7dPct = row.price_change_percentage_7d_in_currency ?? row.price_change_percentage_7d ?? null;
  const change30dPct = row.price_change_percentage_30d_in_currency ?? row.price_change_percentage_30d ?? null;
  const proxy = liquidityProxy(row);
  const spark = row.sparkline_in_7d?.price ?? null;
  const series = spark?.length
    ? spark.map((p, i) => ({ date: `spark-${i}`, price: p, volume: volume24h, liquidity: proxy }))
    : provisionalSeries({ price, change7dPct, change30dPct, volume24h, liquidityUsd: proxy, fetchedAt });
  return {
    id: row.id,
    coingeckoId: row.id,
    name: row.name,
    symbol: String(row.symbol ?? "").toUpperCase(),
    mint: row.platforms?.solana ?? null,
    category: "Solana Ecosystem",
    fictional: false,
    ageDays: null, // filled from /coins/{id} genesis_date for finalists
    price,
    liquidityUsd: proxy,
    liquiditySource: "volume-proxy",
    volume24h,
    circulatingSupply: row.circulating_supply ?? 0,
    totalSupply: row.total_supply ?? row.circulating_supply ?? 0,
    marketCap: row.market_cap ?? 0,
    fdv: row.fully_diluted_valuation ?? row.market_cap ?? 0,
    holders: null, // not provided by CoinGecko markets data
    priceChange7d: change7dPct != null ? change7dPct / 100 : null,
    priceChange30d: change30dPct != null ? change30dPct / 100 : null,
    seriesProvisional: !spark?.length,
    series,
  };
}

// Aggregate a market_chart response (hourly points for days=30) into a
// daily series: last price/volume/market-cap per UTC date. Daily
// liquidity scales `currentLiquidity` by the market-cap path.
export function mapMarketChart(chart, { currentLiquidity = 0 } = {}) {
  const byDate = new Map();
  const prices = chart?.prices ?? [];
  const volumes = chart?.total_volumes ?? [];
  const mcaps = chart?.market_caps ?? [];
  const put = (ts, patch) => {
    const date = new Date(ts).toISOString().slice(0, 10);
    byDate.set(date, { ...(byDate.get(date) ?? { date }), ...patch });
  };
  for (const [ts, price] of prices) put(ts, { price });
  for (const [ts, volume] of volumes) put(ts, { volume });
  for (const [ts, mcap] of mcaps) put(ts, { mcap });
  const days = [...byDate.values()]
    .filter((d) => Number.isFinite(d.price))
    .sort((a, b) => a.date.localeCompare(b.date));
  const lastMcap = days.length ? days[days.length - 1].mcap : null;
  return days.slice(-31).map((d) => ({
    date: d.date,
    price: d.price,
    volume: d.volume ?? 0,
    liquidity:
      lastMcap > 0 && d.mcap > 0
        ? Number((currentLiquidity * (d.mcap / lastMcap)).toFixed(2))
        : currentLiquidity,
  }));
}

// Sum GeckoTerminal pool reserves per base-token mint from an
// /onchain/.../trending_pools response.
export function poolLiquidityByMint(poolsResponse) {
  const byMint = new Map();
  const included = new Map();
  for (const inc of poolsResponse?.included ?? []) {
    if (inc?.type === "token" && inc?.attributes?.address) included.set(inc.id, inc.attributes.address);
  }
  for (const pool of poolsResponse?.data ?? []) {
    const rel = pool?.relationships?.base_token?.data;
    if (!rel) continue;
    const mint = included.get(rel.id) ?? String(rel.id ?? "").replace(/^solana_/, "");
    const reserve = Number.parseFloat(pool?.attributes?.reserve_in_usd ?? "0");
    if (!mint || !Number.isFinite(reserve) || reserve <= 0) continue;
    byMint.set(mint, (byMint.get(mint) ?? 0) + reserve);
  }
  return byMint;
}

export function ageDaysFromGenesis(genesisDate, fetchedAt) {
  if (!genesisDate) return null;
  const start = Date.parse(`${genesisDate}T00:00:00.000Z`);
  const end = Date.parse(fetchedAt ?? new Date().toISOString());
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.floor((end - start) / 86_400_000);
}

// Fetch-compatible transport that shells out to the vault helper. The
// helper injects credentials itself; this code never sees a key. A
// non-200 helper exit is mapped back to an HTTP status (parsed from
// stderr) so HttpClient's 429/5xx backoff applies unchanged.
export function makeHelperFetch({ helperPath, execImpl = execFileAsync, python = "python3" } = {}) {
  let counter = 0;
  return async function helperFetch(url) {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`; // helper expects the full /api/v3/... path
    const outFile = join(tmpdir(), `cg-helper-${process.pid}-${counter++}.json`);
    try {
      await execImpl(python, [helperPath, path, "--out", outFile]);
    } catch (err) {
      if (err?.code === "ENOENT") {
        throw new Error(
          `CoinGecko helper not found at ${helperPath} — set CG_HELPER to the vault helper path or COINGECKO_API_KEY for direct access.`,
        );
      }
      const stderr = String(err?.stderr ?? err?.message ?? "");
      const m = stderr.match(/\b([1-5]\d\d)\b/);
      const status = m ? Number(m[1]) : 503;
      return {
        ok: false,
        status,
        headers: { get: () => null },
        json: async () => {
          throw new Error(`CoinGecko helper failed (${status}): ${stderr.slice(0, 200)}`);
        },
      };
    }
    const text = await readFile(outFile, "utf8");
    await unlink(outFile).catch(() => {});
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => JSON.parse(text),
    };
  };
}

export class CoinGeckoAdapter {
  constructor({
    apiKey = process.env.COINGECKO_API_KEY,
    helperPath = process.env.CG_HELPER ?? DEFAULT_HELPER_PATH,
    fetchImpl = null,
    execImpl = null,
    cacheDir = null,
    refresh = false,
    now = () => Date.now(),
    sleep = undefined,
    minIntervalMs = undefined,
    skipTop = 30,
    universeSize = 120,
    finalistCount = 15,
    maxPages = 3,
  } = {}) {
    this.name = "coingecko-live";
    this.apiKey = apiKey || null;
    this.helperPath = helperPath || null;
    this.skipTop = skipTop;
    this.universeSize = universeSize;
    this.finalistCount = finalistCount;
    this.maxPages = maxPages;
    this.now = now;

    // Transport selection: own key -> direct fetch; otherwise the vault
    // helper; otherwise refuse before any request is attempted.
    let transport = null;
    let headers = {};
    if (this.apiKey) {
      transport = fetchImpl ?? globalThis.fetch;
      headers = { "x-cg-pro-api-key": this.apiKey };
      this.transportKind = "direct-api-key";
    } else if (this.helperPath) {
      transport = makeHelperFetch({
        helperPath: this.helperPath,
        ...(execImpl ? { execImpl } : {}),
      });
      this.transportKind = "vault-helper";
    } else {
      this.transportKind = null;
    }
    this.headers = headers;
    this.client = transport
      ? new HttpClient({
          fetchImpl: transport,
          cacheDir,
          refresh,
          now,
          ...(sleep ? { sleep } : {}),
          ...(minIntervalMs != null ? { minIntervalMs } : {}),
        })
      : null;
  }

  requireTransport() {
    if (!this.client) {
      throw new Error(
        "No CoinGecko transport available — set COINGECKO_API_KEY for direct access or CG_HELPER to the vault helper path. No request was made.",
      );
    }
  }

  async getJson(path) {
    this.requireTransport();
    return this.client.getJson(`${COINGECKO_BASE}${path}`, { headers: this.headers });
  }

  async fetchMarketsRows() {
    const need = this.skipTop + this.universeSize;
    const rows = [];
    for (let page = 1; page <= this.maxPages; page++) {
      const batch = await this.getJson(
        `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=${page}&price_change_percentage=7d,30d`,
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      rows.push(...batch);
      const usable = rows.filter((r) => !isStablecoin(r)).length;
      if (usable >= need || batch.length < 250) break;
    }
    return rows;
  }

  async enrichFinalist(token, poolsByMint, fetchedAt) {
    const [chart, detail] = await Promise.all([
      this.getJson(`/coins/${encodeURIComponent(token.coingeckoId)}/market_chart?vs_currency=usd&days=30`),
      this.getJson(
        `/coins/${encodeURIComponent(token.coingeckoId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`,
      ),
    ]);
    const mint = detail?.platforms?.solana ?? token.mint;
    const poolLiquidity = mint ? poolsByMint.get(mint) : undefined;
    const liquidityUsd = poolLiquidity ?? token.liquidityUsd;
    return {
      ...token,
      mint: mint ?? null,
      ageDays: ageDaysFromGenesis(detail?.genesis_date, fetchedAt),
      liquidityUsd,
      liquiditySource: poolLiquidity != null ? "geckoterminal-pool" : "volume-proxy",
      series: mapMarketChart(chart, { currentLiquidity: liquidityUsd }),
      seriesProvisional: false,
    };
  }

  async getDataset() {
    this.requireTransport();
    const fetchedAt = new Date(this.now()).toISOString();
    const rows = await this.fetchMarketsRows();
    const universeRows = selectLongTailUniverse(rows, {
      skipTop: this.skipTop,
      universeSize: this.universeSize,
    });
    const tokens = universeRows.map((r) => mapMarketsRow(r, { fetchedAt }));

    // Preliminary ranking on provisional series picks the finalists that
    // earn real market_chart / detail calls.
    const ranked = [...tokens]
      .map((t) => ({ t, score: scoreToken(t).score }))
      .sort((a, b) => b.score - a.score || a.t.symbol.localeCompare(b.t.symbol));
    const finalistIds = new Set(ranked.slice(0, this.finalistCount).map((r) => r.t.coingeckoId));

    const poolsResponse = await this.getJson("/onchain/networks/solana/trending_pools");
    const poolsByMint = poolLiquidityByMint(poolsResponse);

    const enriched = [];
    for (const token of tokens) {
      enriched.push(
        finalistIds.has(token.coingeckoId)
          ? await this.enrichFinalist(token, poolsByMint, fetchedAt)
          : token,
      );
    }

    return {
      meta: {
        generatedAt: fetchedAt,
        snapshotDate: fetchedAt.slice(0, 10),
        source: "coingecko-live",
        tokenCount: enriched.length,
        disclaimer: LIVE_DISCLAIMER,
        universe: {
          category: "solana-ecosystem",
          fetchedRows: rows.length,
          stablecoinsExcluded: rows.filter((r) => isStablecoin(r)).length,
          skippedTop: this.skipTop,
          requested: this.universeSize,
        },
        enrichedCount: enriched.filter((t) => !t.seriesProvisional).length,
        provisionalCount: enriched.filter((t) => t.seriesProvisional).length,
        poolLiquidityMatches: enriched.filter((t) => t.liquiditySource === "geckoterminal-pool").length,
        transport: this.transportKind,
        http: { ...this.client.stats },
      },
      tokens: enriched,
    };
  }

  async getTokens() {
    return (await this.getDataset()).tokens;
  }

  async getTokenSeries(id) {
    const chart = await this.getJson(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=30`);
    return mapMarketChart(chart, { currentLiquidity: 0 });
  }
}
