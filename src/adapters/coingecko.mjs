// CoinGecko adapter (STUB — ready for a real key, never invoked without one).
//
// Planned live endpoints (CoinGecko API v3, Analyst plan):
//   GET /coins/markets?vs_currency=usd&category=solana-ecosystem
//       &order=market_cap_asc&per_page=250&page=1&sparkline=true
//       -> long-tail token universe, prices, market caps, volumes
//   GET /coins/{id}/market_chart?vs_currency=usd&days=30
//       -> 30-day price / volume / market-cap series
//   GET /onchain/networks/solana/trending_pools
//       -> GeckoTerminal pool liquidity for Solana DEX pairs
// Auth: header `x-cg-pro-api-key: <key>` (Analyst plan key).
//
// The key is read ONLY from the COINGECKO_API_KEY environment variable.
// Without it, every network method throws before any request is made, so
// the demo and tests run fully offline on mock data. Claiming a real
// Analyst key requires explicit user approval (deadline noted in README).

export const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

export const PLANNED_ENDPOINTS = [
  "GET /coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_asc&per_page=250&page=1&sparkline=true",
  "GET /coins/{id}/market_chart?vs_currency=usd&days=30",
  "GET /onchain/networks/solana/trending_pools",
];

// Pure mapping from a /coins/markets response row to our token shape.
// Exported so it can be unit-tested with a fixture — no network involved.
export function mapMarketsRow(row) {
  const spark = row.sparkline_in_7d?.price ?? [];
  return {
    id: row.id,
    name: row.name,
    symbol: String(row.symbol ?? "").toUpperCase(),
    mint: row.platforms?.solana ?? null,
    category: "Solana Ecosystem",
    fictional: false,
    ageDays: null, // filled from /coins/{id} genesis data in live mode
    price: row.current_price ?? 0,
    liquidityUsd: null, // filled from GeckoTerminal pools in live mode
    volume24h: row.total_volume ?? 0,
    circulatingSupply: row.circulating_supply ?? 0,
    totalSupply: row.total_supply ?? row.circulating_supply ?? 0,
    marketCap: row.market_cap ?? 0,
    fdv: row.fully_diluted_valuation ?? row.market_cap ?? 0,
    holders: null,
    series: spark.map((p, i) => ({ date: `spark-${i}`, price: p, volume: 0, liquidity: 0 })),
  };
}

export class CoinGeckoAdapter {
  constructor({ apiKey = process.env.COINGECKO_API_KEY, fetchImpl = globalThis.fetch } = {}) {
    this.name = "coingecko";
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  requireKey() {
    if (!this.apiKey) {
      throw new Error(
        "COINGECKO_API_KEY is not set — CoinGecko adapter is disabled. " +
          "The prototype runs on mock data; claiming a key requires user approval.",
      );
    }
  }

  async getJson(path) {
    this.requireKey();
    const res = await this.fetchImpl(`${COINGECKO_BASE}${path}`, {
      headers: { "x-cg-pro-api-key": this.apiKey, accept: "application/json" },
    });
    if (!res.ok) throw new Error(`CoinGecko request failed: ${res.status} ${path}`);
    return res.json();
  }

  async getTokens() {
    const rows = await this.getJson(
      "/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_asc&per_page=250&page=1&sparkline=true",
    );
    return rows.map(mapMarketsRow);
  }

  async getTokenSeries(id) {
    const data = await this.getJson(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=30`);
    return (data.prices ?? []).map(([ts, price], i) => ({
      date: new Date(ts).toISOString().slice(0, 10),
      price,
      volume: data.total_volumes?.[i]?.[1] ?? 0,
      liquidity: 0,
    }));
  }
}
