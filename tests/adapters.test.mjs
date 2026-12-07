import { test } from "node:test";
import assert from "node:assert/strict";
import { CoinGeckoAdapter, mapMarketsRow, PLANNED_ENDPOINTS } from "../src/adapters/coingecko.mjs";
import { SolanaMockAdapter, SolanaLiveAdapter, buildRpcRequest } from "../src/adapters/solana.mjs";
import { generateDataset } from "../src/mockData.mjs";

test("CoinGecko adapter refuses to run without key or helper (no network)", async () => {
  let fetchCalled = false;
  const adapter = new CoinGeckoAdapter({
    apiKey: undefined,
    helperPath: null,
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error("must not be called");
    },
  });
  await assert.rejects(() => adapter.getTokens(), /COINGECKO_API_KEY/);
  assert.equal(fetchCalled, false);
  assert.ok(PLANNED_ENDPOINTS.length >= 3);
});

test("CoinGecko markets mapping produces our token shape", () => {
  const t = mapMarketsRow({
    id: "demo-coin",
    name: "Demo Coin",
    symbol: "demo",
    current_price: 0.5,
    market_cap: 1_000_000,
    fully_diluted_valuation: 2_000_000,
    total_volume: 50_000,
    circulating_supply: 2_000_000,
    total_supply: 4_000_000,
    platforms: { solana: "DEMO111" },
    sparkline_in_7d: { price: [0.4, 0.45, 0.5] },
  });
  assert.equal(t.symbol, "DEMO");
  assert.equal(t.mint, "DEMO111");
  assert.equal(t.fdv, 2_000_000);
  assert.equal(t.series.length, 3);
});

test("Solana mock adapter: supply matches token, RPC builder is well-formed", () => {
  const token = generateDataset().tokens[0];
  const solana = new SolanaMockAdapter();
  const supply = solana.getTokenSupply(token);
  assert.equal(supply.value.uiAmount, token.totalSupply);
  const largest = solana.getTokenLargestAccounts(token);
  assert.ok(largest.top10Share > 0 && largest.top10Share < 1);
  const req = buildRpcRequest("getTokenSupply", [token.mint]);
  assert.deepEqual(req, { jsonrpc: "2.0", id: 1, method: "getTokenSupply", params: [token.mint] });
});

test("Solana live adapter defaults to mainnet RPC and degrades on failure", async () => {
  const live = new SolanaLiveAdapter({
    fetchImpl: async () => {
      throw new Error("network down");
    },
    minIntervalMs: 0,
    sleep: async () => {},
  });
  assert.match(live.rpcUrl, /api\.mainnet-beta\.solana\.com/);
  const supply = await live.getTokenSupply("DEMO1111111111111111111111111111111111111");
  assert.equal(supply.available, false);
  assert.match(supply.reason, /network down/);
  const noMint = await live.getTokenSupply({ mint: null });
  assert.equal(noMint.available, false);
});
