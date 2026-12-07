// Deterministic mock dataset generator.
//
// Produces ~40 FICTIONAL Solana long-tail tokens with 30 days of
// price / volume / liquidity series. Every token is explicitly marked
// fictional demo data. The snapshot date is fixed (2026-12-07) and the
// PRNG is seeded, so `generateDataset()` returns byte-identical output
// on every run — no wall-clock, no Math.random anywhere.
import { mulberry32, randRange, randLog, pick } from "./prng.mjs";

export const SNAPSHOT_DATE = "2026-12-07";
export const DEFAULT_SEED = 20261207;

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const NAME_A = ["Nova", "Sol", "Luna", "Orbit", "Echo", "Pico", "Vanta", "Kite", "Mango", "Pixel", "Drift", "Halo", "Quanta", "Sable", "Tide", "Zephyr", "Onyx", "Cinder", "Atlas", "Lumen"];
const NAME_B = ["Fi", "Swap", "Labs", "Net", "DAO", "Pay", "Quest", "Grid", "Loop", "Nest", "Works", "Chain", "Verse", "Mint", "Pulse"];
const CATEGORIES = ["DePIN", "AI Agents", "Gaming", "Meme", "RWA", "Social", "Infrastructure", "Payments", "NFT Infrastructure", "Data"];

// Scripted archetypes for the first tokens so the demo reliably exercises
// every scoring flag. The rest are random walks.
const ARCHETYPES = [
  { kind: "steady-grower", drift: 0.012, vol: 0.03, liqTrend: 0.01, liq0: 2_400_000, ageDays: 412, fdvRatio: 1.4 },
  { kind: "liquidity-drain", drift: -0.008, vol: 0.06, liqTrend: -0.02, liq0: 900_000, ageDays: 210, fdvRatio: 2.2, liqCrashLastWeek: 0.85 },
  { kind: "volume-spike-pump", drift: 0.01, vol: 0.07, liqTrend: 0.005, liq0: 650_000, ageDays: 96, fdvRatio: 1.9, spikeDay: 29, spikeMult: 9 },
  { kind: "brand-new", drift: 0.02, vol: 0.12, liqTrend: 0.03, liq0: 180_000, ageDays: 3, fdvRatio: 3.1 },
  { kind: "high-fdv", drift: 0.004, vol: 0.05, liqTrend: 0.0, liq0: 1_100_000, ageDays: 320, fdvRatio: 18 },
  { kind: "price-crash", drift: -0.005, vol: 0.08, liqTrend: -0.01, liq0: 1_500_000, ageDays: 540, fdvRatio: 1.6, crashLastWeek: -0.11 },
  { kind: "dead-pool", drift: -0.02, vol: 0.05, liqTrend: -0.08, liq0: 40_000, ageDays: 640, fdvRatio: 1.1, zeroLiquidityAtEnd: true },
  { kind: "volatile-meme", drift: 0.0, vol: 0.3, liqTrend: 0.0, liq0: 3_800_000, ageDays: 150, fdvRatio: 1.05 },
  { kind: "solid-infra", drift: 0.006, vol: 0.025, liqTrend: 0.008, liq0: 7_500_000, ageDays: 780, fdvRatio: 1.25 },
  { kind: "thin-volume", drift: 0.001, vol: 0.02, liqTrend: 0.0, liq0: 220_000, ageDays: 260, fdvRatio: 2.8, volumeScale: 0.02 },
];

function dateMinus(days) {
  const d = new Date(Date.UTC(2026, 11, 7));
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function fakeMint(rng) {
  let s = "DEMO";
  for (let i = 0; i < 40; i++) s += BASE58[Math.floor(rng() * BASE58.length)];
  return s;
}

function makeSymbol(rng, name, used) {
  const letters = name.replace(/[^A-Za-z]/g, "").toUpperCase();
  let sym = letters.slice(0, 3) + letters.slice(-1);
  if (used.has(sym)) sym = letters.slice(0, 2) + BASE58[Math.floor(rng() * 26)].toUpperCase() + letters.slice(-1);
  let guard = 0;
  while (used.has(sym) && guard++ < 50) sym = letters.slice(0, 3) + String(guard);
  used.add(sym);
  return sym;
}

function makeToken(rng, i, usedSymbols) {
  const arch = ARCHETYPES[i] ?? null;
  const name = `${pick(rng, NAME_A)}${pick(rng, NAME_B)}`;
  const symbol = makeSymbol(rng, name, usedSymbols);
  const drift = arch?.drift ?? randRange(rng, -0.01, 0.015);
  const vol = arch?.vol ?? randRange(rng, 0.02, 0.14);
  const liqTrend = arch?.liqTrend ?? randRange(rng, -0.01, 0.012);
  const ageDays = arch?.ageDays ?? Math.floor(randRange(rng, 5, 900));
  const fdvRatio = arch?.fdvRatio ?? randRange(rng, 1.0, 6.0);
  const volumeScale = arch?.volumeScale ?? 1;

  let price = randLog(rng, 0.0001, 5);
  let liquidity = arch?.liq0 ?? randLog(rng, 5_000, 8_000_000);
  const baseVolume = liquidity * randRange(rng, 0.05, 0.4) * volumeScale;

  const series = [];
  for (let day = 0; day < 30; day++) {
    let d = drift;
    if (arch?.crashLastWeek && day >= 23) d += arch.crashLastWeek;
    const change = d + (rng() * 2 - 1) * vol;
    price = Math.max(price * Math.exp(change), 1e-9);

    let lt = liqTrend + (rng() - 0.5) * 0.04;
    if (arch?.liqCrashLastWeek && day >= 23) lt -= arch.liqCrashLastWeek / 7;
    liquidity = Math.max(liquidity * (1 + lt), 0);
    if (arch?.zeroLiquidityAtEnd) {
      if (day === 28) liquidity = Math.min(liquidity, 120);
      if (day === 29) liquidity = 0;
    }

    let volume = baseVolume * randRange(rng, 0.4, 1.6) * (1 + Math.abs(change) * 4);
    if (arch?.spikeDay === day) volume *= arch.spikeMult;
    if (arch?.zeroLiquidityAtEnd && day === 29) volume = Math.min(volume, 35);

    series.push({
      date: dateMinus(29 - day),
      price: Number(price.toFixed(8)),
      volume: Number(volume.toFixed(2)),
      liquidity: Number(liquidity.toFixed(2)),
    });
  }

  const last = series[series.length - 1];
  const circulatingSupply = Math.round(randLog(rng, 1e7, 5e9));
  const totalSupply = Math.round(circulatingSupply * fdvRatio);
  const holders = Math.max(12, Math.round(Math.sqrt(last.liquidity) * randRange(rng, 1.5, 6)));

  return {
    id: `${name.toLowerCase()}-${i}`,
    name,
    symbol,
    mint: fakeMint(rng),
    category: pick(rng, CATEGORIES),
    fictional: true,
    demoNote: "Fictional token generated for demo purposes. Not a real asset.",
    archetype: arch?.kind ?? "random-walk",
    ageDays,
    price: last.price,
    liquidityUsd: last.liquidity,
    volume24h: last.volume,
    circulatingSupply,
    totalSupply,
    marketCap: Number((last.price * circulatingSupply).toFixed(2)),
    fdv: Number((last.price * totalSupply).toFixed(2)),
    holders,
    series,
  };
}

export function generateDataset(seed = DEFAULT_SEED, count = 40) {
  const rng = mulberry32(seed);
  const usedSymbols = new Set();
  const tokens = [];
  for (let i = 0; i < count; i++) tokens.push(makeToken(rng, i, usedSymbols));
  return {
    meta: {
      generatedAt: `${SNAPSHOT_DATE}T00:00:00.000Z`,
      snapshotDate: SNAPSHOT_DATE,
      seed,
      source: "mock",
      tokenCount: tokens.length,
      disclaimer:
        "All tokens, prices and volumes in this dataset are fictional demo data generated locally. Nothing here describes a real market.",
    },
    tokens,
  };
}
