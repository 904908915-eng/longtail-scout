// Live-adapter tests: hand-written fixtures shaped like the documented
// CoinGecko / GeckoTerminal / Solana RPC responses. All numbers are
// invented for testing — no real market data, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CoinGeckoAdapter,
  isStablecoin,
  liquidityProxy,
  mapMarketChart,
  mapMarketsRow,
  poolLiquidityByMint,
  provisionalSeries,
  selectLongTailUniverse,
} from "../src/adapters/coingecko.mjs";
import { SolanaLiveAdapter } from "../src/adapters/solana.mjs";
import { scoreToken } from "../src/scoring.mjs";
import { buildAll } from "../src/run.mjs";

const FETCHED_AT = "2026-12-07T12:00:00.000Z";
const FIXED_NOW = Date.parse(FETCHED_AT);
const noopSleep = async () => {};

// --- fixtures ------------------------------------------------------------

function marketsRow(i, overrides = {}) {
  // Invented rows, market-cap descending as i grows.
  const mcap = (200 - i) * 1_000_000;
  return {
    id: `fixture-coin-${i}`,
    symbol: `fx${i}`,
    name: `Fixture Coin ${i}`,
    current_price: 1 + i / 100,
    market_cap: mcap,
    market_cap_rank: i + 1,
    fully_diluted_valuation: mcap * 2,
    total_volume: 500_000 + i * 1000,
    circulating_supply: 1_000_000,
    total_supply: 2_000_000,
    price_change_percentage_7d_in_currency: 14,
    price_change_percentage_30d_in_currency: 30,
    ...overrides,
  };
}

function marketsFixture() {
  const rows = [
    marketsRow(0, { id: "tether", symbol: "usdt", name: "Tether" }),
    marketsRow(1, { id: "usd-coin", symbol: "usdc", name: "USD Coin" }),
  ];
  for (let i = 2; i < 47; i++) rows.push(marketsRow(i));
  return rows;
}

function chartFixture() {
  // 31 daily points plus one intraday duplicate to exercise aggregation.
  const prices = [];
  const volumes = [];
  const mcaps = [];
  const start = Date.UTC(2026, 10, 7);
  for (let d = 0; d <= 30; d++) {
    const ts = start + d * 86_400_000;
    prices.push([ts, 1 + d * 0.02]);
    volumes.push([ts, 400_000 + d * 1000]);
    mcaps.push([ts, 100_000_000 + d * 1_000_000]);
  }
  prices.push([start + 30 * 86_400_000 + 3_600_000, 1.62]); // later same-day point wins
  return { prices, total_volumes: volumes, market_caps: mcaps };
}

function poolsFixture(mint) {
  return {
    data: [
      {
        id: "solana_pool-a",
        type: "pool",
        attributes: { name: "FX / SOL", reserve_in_usd: "4000000" },
        relationships: { base_token: { data: { id: `solana_${mint}`, type: "token" } } },
      },
      {
        id: "solana_pool-b",
        type: "pool",
        attributes: { name: "FX / USDC", reserve_in_usd: "1000000" },
        relationships: { base_token: { data: { id: `solana_${mint}`, type: "token" } } },
      },
      {
        id: "solana_pool-c",
        type: "pool",
        attributes: { name: "OTHER / SOL", reserve_in_usd: "999" },
        relationships: { base_token: { data: { id: "solana_OtherMint111", type: "token" } } },
      },
    ],
    included: [],
  };
}

function detailFixture(mint) {
  return { id: "fixture", platforms: { solana: mint }, genesis_date: "2024-01-15" };
}

function mintFor(id) {
  return `Mint${id.replaceAll("-", "")}1111111111111111111111`;
}

// Fake fetch routing CoinGecko paths; records every URL.
function fakeCoinGeckoFetch(calls) {
  return async (url) => {
    calls.push(url);
    const u = new URL(url);
    let body;
    if (u.pathname.endsWith("/coins/markets")) body = marketsFixture();
    else if (u.pathname.endsWith("/market_chart")) body = chartFixture();
    else if (u.pathname.includes("/onchain/")) {
      // Fixture rows rank by proxy liquidity, so fixture-coin-46 is the
      // top provisional finalist; the pool fixture matches its mint.
      body = poolsFixture(mintFor("fixture-coin-46"));
    } else if (u.pathname.includes("/coins/")) {
      const id = decodeURIComponent(u.pathname.split("/coins/")[1]);
      body = detailFixture(mintFor(id));
    } else {
      return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
  };
}

function fakeRpcFetch(calls) {
  return async (url, opts) => {
    const req = JSON.parse(opts.body);
    calls.push(req.method);
    let result;
    if (req.method === "getTokenSupply") {
      result = { context: { slot: 1 }, value: { amount: "2000000000000", decimals: 6, uiAmount: 2_000_000, uiAmountString: "2000000" } };
    } else if (req.method === "getTokenLargestAccounts") {
      result = {
        context: { slot: 1 },
        value: [
          { address: "WalletA", amount: "1000000000000", decimals: 6, uiAmount: 1_000_000 },
          { address: "WalletB", amount: "500000000000", decimals: 6, uiAmount: 500_000 },
          { address: "WalletC", amount: "100000000000", decimals: 6, uiAmount: 100_000 },
        ],
      };
    } else if (req.method === "getAccountInfo") {
      result = {
        context: { slot: 1 },
        value: {
          data: { parsed: { info: { decimals: 6, freezeAuthority: null, isInitialized: true, mintAuthority: "AuthWallet111", supply: "2000000000000" }, type: "mint" }, program: "spl-token" },
          executable: false,
          lamports: 1461600,
          owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        },
      };
    } else {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "method not found" } }) };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: "2.0", id: req.id, result }) };
  };
}

// --- unit tests ----------------------------------------------------------

test("stablecoin filter + long-tail selection skips majors after exclusion", () => {
  const rows = marketsFixture();
  assert.equal(isStablecoin(rows[0]), true);
  assert.equal(isStablecoin(rows[2]), false);
  const universe = selectLongTailUniverse(rows, { skipTop: 30, universeSize: 120 });
  // 47 rows - 2 stablecoins - 30 skipped = 15
  assert.equal(universe.length, 15);
  assert.equal(universe[0].id, "fixture-coin-32");
  assert.ok(universe.every((r) => !isStablecoin(r)));
  // Peg heuristic: unlisted dollar pegs (AUSD/FRXUSD in the live run) count too.
  assert.equal(
    isStablecoin({ id: "agora-dollar", symbol: "ausd", current_price: 0.9998, price_change_percentage_7d_in_currency: 0.02, price_change_percentage_30d_in_currency: -0.05 }),
    true,
  );
  assert.equal(
    isStablecoin({ id: "cheap-volatile", symbol: "chp", current_price: 1.01, price_change_percentage_7d_in_currency: 18.4, price_change_percentage_30d_in_currency: -22.1 }),
    false,
  );
});

test("liquidity proxy is 2x turnover capped at market cap", () => {
  assert.equal(liquidityProxy({ total_volume: 100, market_cap: 1000 }), 200);
  assert.equal(liquidityProxy({ total_volume: 100, market_cap: 150 }), 150);
  assert.equal(liquidityProxy({ total_volume: 0, market_cap: 1000 }), 0);
});

test("provisional series anchors reproduce reported 7d/30d changes", () => {
  const series = provisionalSeries({
    price: 1.3,
    change7dPct: 30,
    change30dPct: 30,
    volume24h: 1000,
    liquidityUsd: 2000,
    fetchedAt: FETCHED_AT,
  });
  assert.equal(series.length, 31);
  assert.equal(series[30].price, 1.3);
  const token = { price: 1.3, series, liquidityUsd: 2000, volume24h: 1000, marketCap: 1, fdv: 1, ageDays: 100 };
  const scored = scoreToken(token);
  assert.ok(Math.abs(scored.metrics.change7d - 0.3) < 0.02, `7d change ${scored.metrics.change7d}`);
  assert.ok(Math.abs(scored.metrics.change30d - 0.3) < 0.02, `30d change ${scored.metrics.change30d}`);
});

test("mapMarketsRow builds provisional token with proxy liquidity", () => {
  const t = mapMarketsRow(marketsRow(40), { fetchedAt: FETCHED_AT });
  assert.equal(t.symbol, "FX40");
  assert.equal(t.fictional, false);
  assert.equal(t.seriesProvisional, true);
  assert.equal(t.liquiditySource, "volume-proxy");
  assert.equal(t.liquidityUsd, liquidityProxy(marketsRow(40)));
  assert.equal(t.ageDays, null);
  assert.equal(t.holders, null);
  assert.equal(t.series.length, 31);
});

test("mapMarketChart aggregates hourly points to daily and scales liquidity", () => {
  const series = mapMarketChart(chartFixture(), { currentLiquidity: 1_300_000 });
  assert.equal(series.length, 31);
  assert.equal(series[30].price, 1.62); // later intraday point wins
  assert.equal(series[30].liquidity, 1_300_000);
  assert.ok(series[0].liquidity < series[30].liquidity); // scaled by mcap path
  assert.equal(series[0].date, "2026-11-07");
});

test("poolLiquidityByMint sums reserves per base mint", () => {
  const map = poolLiquidityByMint(poolsFixture("MintX"));
  assert.equal(map.get("MintX"), 5_000_000);
  assert.equal(map.get("OtherMint111"), 999);
});

test("unknown age scores neutral 50 and never flags VERY_YOUNG_TOKEN", () => {
  const t = mapMarketsRow(marketsRow(40), { fetchedAt: FETCHED_AT });
  const scored = scoreToken(t);
  assert.equal(scored.components.age, 50);
  assert.ok(!scored.flags.some((f) => f.code === "VERY_YOUNG_TOKEN"));
  assert.ok(scored.explanations.some((e) => e.includes("unknown (no genesis date)")));
});

// --- adapter integration -------------------------------------------------

test("getDataset: universe, finalist enrichment, pool match, call budget", async () => {
  const calls = [];
  const cacheDir = await mkdtemp(join(tmpdir(), "cg-cache-"));
  const adapter = new CoinGeckoAdapter({
    apiKey: "fixture-key",
    fetchImpl: fakeCoinGeckoFetch(calls),
    cacheDir,
    now: () => FIXED_NOW,
    sleep: noopSleep,
    minIntervalMs: 0,
    finalistCount: 3,
  });
  const ds = await adapter.getDataset();
  assert.equal(ds.meta.source, "coingecko-live");
  assert.equal(ds.meta.generatedAt, FETCHED_AT);
  assert.equal(ds.tokens.length, 15);
  assert.equal(ds.meta.universe.stablecoinsExcluded, 2);
  assert.equal(ds.meta.enrichedCount, 3);
  assert.equal(ds.meta.provisionalCount, 12);

  const enriched = ds.tokens.filter((t) => !t.seriesProvisional);
  assert.equal(enriched.length, 3);
  for (const t of enriched) {
    assert.ok(t.mint?.startsWith("Mint"), `finalist ${t.symbol} should have a mint`);
    assert.ok(t.ageDays > 700, `age from genesis_date, got ${t.ageDays}`);
    assert.equal(t.series.length, 31);
    assert.equal(t.series[30].price, 1.62);
  }
  const pooled = ds.tokens.find((t) => t.liquiditySource === "geckoterminal-pool");
  assert.ok(pooled, "one finalist should match the pool fixture");
  assert.equal(pooled.liquidityUsd, 5_000_000);
  assert.equal(ds.meta.poolLiquidityMatches, 1);

  // 1 markets + 1 pools + 3 chart + 3 detail = 8 network calls
  assert.equal(calls.length, 8);
  assert.equal(ds.meta.http.networkCalls, 8);
});

test("cache: second run hits disk, --refresh refetches, TTL expiry refetches", async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), "cg-cache-"));
  const mk = (calls, extra = {}) =>
    new CoinGeckoAdapter({
      apiKey: "fixture-key",
      fetchImpl: fakeCoinGeckoFetch(calls),
      cacheDir,
      now: () => FIXED_NOW,
      sleep: noopSleep,
      minIntervalMs: 0,
      finalistCount: 2,
      ...extra,
    });
  const c1 = [];
  await mk(c1).getDataset();
  assert.equal(c1.length, 6); // markets + pools + 2 chart + 2 detail

  const c2 = [];
  const ds2 = await mk(c2).getDataset();
  assert.equal(c2.length, 0, "warm cache must not touch the network");
  assert.ok(ds2.meta.http.cacheHits >= 6);

  const c3 = [];
  await mk(c3, { refresh: true }).getDataset();
  assert.equal(c3.length, 6, "--refresh bypasses cache reads");

  const c4 = [];
  await mk(c4, { now: () => FIXED_NOW + 7 * 60 * 60 * 1000 }).getDataset();
  assert.equal(c4.length, 6, "entries older than the 6h TTL are refetched");
});

test("429 responses back off exponentially and eventually succeed", async () => {
  const delays = [];
  let attempts = 0;
  const fetchImpl = async (url) => {
    attempts += 1;
    if (attempts <= 2) {
      return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) };
    }
    return fakeCoinGeckoFetch([])(url);
  };
  const adapter = new CoinGeckoAdapter({
    apiKey: "fixture-key",
    fetchImpl,
    cacheDir: null,
    now: () => FIXED_NOW,
    sleep: async (ms) => delays.push(ms),
    minIntervalMs: 0,
    finalistCount: 1,
  });
  const ds = await adapter.getDataset();
  assert.equal(ds.tokens.length, 15);
  assert.deepEqual(delays.slice(0, 2), [1000, 2000]);
  assert.equal(ds.meta.http.retries, 2);
});

test("helper transport: vault helper path used when no API key", async () => {
  const seen = [];
  const execImpl = async (cmd, args) => {
    seen.push([cmd, ...args]);
    const path = args[1];
    const out = args[args.indexOf("--out") + 1];
    let body;
    if (path.startsWith("/api/v3/coins/markets")) body = marketsFixture();
    else if (path.includes("/market_chart")) body = chartFixture();
    else if (path.includes("/onchain/")) body = poolsFixture(mintFor("fixture-coin-46"));
    else body = detailFixture(mintFor("fixture-coin-46"));
    await writeFile(out, JSON.stringify(body));
    return { stdout: "", stderr: "" };
  };
  const adapter = new CoinGeckoAdapter({
    apiKey: undefined,
    helperPath: "/fake/cg_get.py",
    execImpl,
    cacheDir: null,
    now: () => FIXED_NOW,
    sleep: noopSleep,
    minIntervalMs: 0,
    finalistCount: 1,
  });
  const ds = await adapter.getDataset();
  assert.equal(ds.meta.transport, "vault-helper");
  assert.equal(ds.tokens.length, 15);
  assert.ok(seen.length >= 4);
  assert.equal(seen[0][0], "python3");
  assert.equal(seen[0][1], "/fake/cg_get.py");
  assert.ok(seen[0][2].startsWith("/api/v3/coins/markets"), "helper receives the full /api/v3 path it requires");
});

test("no key and no helper: refuses before any request", async () => {
  let execCalled = false;
  const adapter = new CoinGeckoAdapter({
    apiKey: undefined,
    helperPath: null,
    execImpl: async () => {
      execCalled = true;
    },
  });
  await assert.rejects(() => adapter.getDataset(), /COINGECKO_API_KEY/);
  assert.equal(execCalled, false);
});

// --- Solana live ---------------------------------------------------------

test("Solana live: supply, largest accounts top-10 share, account info", async () => {
  const calls = [];
  const solana = new SolanaLiveAdapter({
    fetchImpl: fakeRpcFetch(calls),
    minIntervalMs: 0,
    sleep: noopSleep,
    now: () => FIXED_NOW,
  });
  const mint = "MintFixture1111111111111111111111111111111";
  const supply = await solana.getTokenSupply(mint);
  assert.equal(supply.available, true);
  assert.equal(supply.value.uiAmount, 2_000_000);
  const largest = await solana.getTokenLargestAccounts(mint, supply.value.uiAmount);
  assert.equal(largest.available, true);
  assert.equal(largest.top10Share, 0.8); // (1,000,000+500,000+100,000)/2,000,000
  const info = await solana.getAccountInfo(mint);
  assert.equal(info.available, true);
  assert.equal(info.decimals, 6);
  assert.equal(info.mintAuthority, "AuthWallet111");
  assert.deepEqual(calls, ["getTokenSupply", "getTokenLargestAccounts", "getAccountInfo"]);
});

test("Solana live: RPC error degrades to available:false", async () => {
  const solana = new SolanaLiveAdapter({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid param" } }),
    }),
    minIntervalMs: 0,
    sleep: noopSleep,
  });
  const r = await solana.getTokenSupply("MintFixture1111111111111111111111111111111");
  assert.equal(r.available, false);
  assert.match(r.reason, /Invalid param/);
});

// --- full live pipeline ----------------------------------------------------

test("buildAll --live writes labelled outputs from fixture transports", async () => {
  const root = await mkdtemp(join(tmpdir(), "longtail-live-"));
  const cgCalls = [];
  const rpcCalls = [];
  const cgFetch = fakeCoinGeckoFetch(cgCalls);
  const rpcFetch = fakeRpcFetch(rpcCalls);
  const fetchImpl = async (url, opts) => (String(url).includes("solana.com") ? rpcFetch(url, opts) : cgFetch(url, opts));

  const result = await buildAll(root, {
    live: true,
    fetchImpl,
    now: () => FIXED_NOW,
    sleep: noopSleep,
  });
  assert.equal(result.meta.source, "coingecko-live");
  assert.equal(result.ranked.length, 15);
  assert.ok(result.ranked[0].deepDive.supplyCheck.available);
  assert.equal(result.ranked[0].deepDive.supplyCheck.source, "solana-rpc");
  assert.equal(result.ranked[0].deepDive.top10HolderShare, 0.8);

  const summary = JSON.parse(await readFile(join(root, "out", "summary.json"), "utf8"));
  assert.equal(summary.source, "coingecko-live");
  assert.equal(summary.fetchedAt, FETCHED_AT);
  assert.match(summary.dataSource, /CoinGecko live/);
  assert.match(summary.disclaimer, /not financial advice/);

  const digest = await readFile(join(root, "out", "digest.md"), "utf8");
  assert.match(digest, /Data source: CoinGecko live/);
  assert.ok(digest.includes(FETCHED_AT));
  assert.match(digest, /not financial advice/);
  assert.ok(!digest.includes("fictional Solana long-tail tokens"));

  const html = await readFile(join(root, "out", "dashboard.html"), "utf8");
  assert.match(html, /live CoinGecko snapshot/);
  assert.ok(!/https?:\/\//.test(html), "dashboard stays self-contained in live mode");

  const topSymbol = result.ranked[0].token.symbol.toLowerCase();
  const brief = await readFile(join(root, "out", "briefs", `${topSymbol}.md`), "utf8");
  assert.match(brief, /Live CoinGecko data fetched/);
  assert.match(brief, /Supply check \(Solana RPC getTokenSupply\)/);
  assert.match(brief, /Mint authority is still active/);
  assert.match(brief, /not financial advice/);

  const snapshot = JSON.parse(await readFile(join(root, "data", "live-snapshot.json"), "utf8"));
  assert.equal(snapshot.meta.source, "coingecko-live");
});
