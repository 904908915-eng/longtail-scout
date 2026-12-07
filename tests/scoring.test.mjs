import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreToken, computeFlags, liquidityScore, fdvScore } from "../src/scoring.mjs";

function makeSeries({ price = 1, volume = 50_000, liquidity = 500_000, drift = 0, liqDrift = 0, spikeLast = false } = {}) {
  const series = [];
  let p = price;
  let l = liquidity;
  for (let i = 0; i < 30; i++) {
    p *= 1 + drift;
    l *= 1 + liqDrift;
    series.push({
      date: `2026-11-${String(i + 1).padStart(2, "0")}`,
      price: Number(p.toFixed(8)),
      volume: spikeLast && i === 29 ? volume * 9 : volume,
      liquidity: Number(l.toFixed(2)),
    });
  }
  return series;
}

function baseToken(overrides = {}) {
  const series = overrides.series ?? makeSeries();
  const last = series[series.length - 1] ?? { price: 0, liquidity: 0, volume: 0 };
  return {
    id: "test-0",
    name: "TestToken",
    symbol: "TEST",
    mint: "DEMOtest",
    category: "Infrastructure",
    fictional: true,
    ageDays: 400,
    price: last.price,
    liquidityUsd: last.liquidity,
    volume24h: last.volume,
    circulatingSupply: 1e8,
    totalSupply: 1.2e8,
    marketCap: last.price * 1e8,
    fdv: last.price * 1.2e8,
    holders: 5000,
    series,
    ...overrides,
  };
}

test("healthy token scores well with no critical flags", () => {
  const t = baseToken({ series: makeSeries({ liquidity: 4_000_000, drift: 0.01, liqDrift: 0.005 }) });
  const s = scoreToken(t);
  assert.ok(s.score >= 65, `expected >=65, got ${s.score}`);
  assert.equal(s.flags.filter((f) => f.severity === "critical").length, 0);
  assert.ok(s.explanations.length >= 6);
  for (const v of Object.values(s.components)) assert.ok(v >= 0 && v <= 100);
});

test("zero liquidity: NO_LIQUIDITY flag, zero liquidity score, no NaN", () => {
  const t = baseToken({ liquidityUsd: 0, volume24h: 0 });
  const s = scoreToken(t);
  assert.equal(liquidityScore(t), 0);
  assert.ok(s.flags.some((f) => f.code === "NO_LIQUIDITY" && f.severity === "critical"));
  assert.ok(Number.isFinite(s.score));
  assert.equal(s.riskLevel, "Extreme");
});

test("liquidity drain triggers LIQUIDITY_DROP", () => {
  const t = baseToken({ series: makeSeries({ liquidity: 1_000_000, liqDrift: -0.12 }) });
  const flags = computeFlags(t);
  assert.ok(flags.some((f) => f.code === "LIQUIDITY_DROP"), JSON.stringify(flags));
});

test("volume spike triggers VOLUME_SPIKE", () => {
  const t = baseToken({ series: makeSeries({ spikeLast: true }) });
  const flags = computeFlags(t);
  assert.ok(flags.some((f) => f.code === "VOLUME_SPIKE"), JSON.stringify(flags));
});

test("extreme FDV ratio triggers flag and low FDV score", () => {
  const t = baseToken({ totalSupply: 2e9, fdv: 2e9 });
  const flags = computeFlags(t);
  assert.ok(flags.some((f) => f.code === "EXTREME_FDV_RATIO"));
  assert.ok(fdvScore(t) < 10);
});

test("very young token triggers VERY_YOUNG_TOKEN", () => {
  const t = baseToken({ ageDays: 2 });
  assert.ok(computeFlags(t).some((f) => f.code === "VERY_YOUNG_TOKEN"));
});

test("price crash triggers PRICE_CRASH_7D", () => {
  const t = baseToken({ series: makeSeries({ drift: -0.12 }) });
  assert.ok(computeFlags(t).some((f) => f.code === "PRICE_CRASH_7D"));
});

test("degenerate inputs never produce NaN or out-of-range scores", () => {
  const cases = [
    baseToken({ series: [], price: 0, liquidityUsd: 0, volume24h: 0, marketCap: 0, fdv: 0, ageDays: 0, holders: 0 }),
    baseToken({ price: 1e-12, liquidityUsd: 1, volume24h: 1 }),
    baseToken({ ageDays: 10000, liquidityUsd: 1e12, volume24h: 1e10 }),
  ];
  for (const t of cases) {
    const s = scoreToken(t);
    assert.ok(Number.isFinite(s.score), `score not finite for ${t.symbol}`);
    assert.ok(s.score >= 0 && s.score <= 100);
    assert.ok(["A", "B", "C", "D", "F"].includes(s.grade));
    assert.ok(["Low", "Moderate", "High", "Extreme"].includes(s.riskLevel));
  }
});
