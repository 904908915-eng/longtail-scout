// Entry point: `node src/run.mjs [--live] [--refresh]`
//
// Default (mock): regenerates the deterministic mock dataset and all
// outputs, fully offline. `--live`: fetches real CoinGecko data (via
// the vault helper or COINGECKO_API_KEY; responses cached under
// data/cache/ for 6h, `--refresh` forces a refetch), enriches the top 5
// with read-only Solana RPC checks, and writes the same out/ files with
// live source labelling. In proxied environments run live mode with
// NODE_USE_ENV_PROXY=1 so Node's fetch honours the proxy env vars.
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDataset } from "./mockData.mjs";
import { MockAdapter, DatasetAdapter } from "./adapters/mock.mjs";
import { CoinGeckoAdapter } from "./adapters/coingecko.mjs";
import { SolanaLiveAdapter } from "./adapters/solana.mjs";
import { runAgent, enrichDeepDives } from "./agent.mjs";
import { briefMarkdown, digestMarkdown, summaryJson } from "./report.mjs";
import { dashboardHtml } from "./dashboard.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function buildAll(root = ROOT, { live = false, refresh = false, fetchImpl = null, execImpl = null, now = undefined, sleep = undefined } = {}) {
  let dataset;
  let result;
  if (live) {
    const cacheDir = join(root, "data", "cache");
    const cg = new CoinGeckoAdapter({
      cacheDir,
      refresh,
      ...(fetchImpl ? { fetchImpl, apiKey: process.env.COINGECKO_API_KEY ?? "injected-fetch" } : {}),
      ...(execImpl ? { execImpl } : {}),
      ...(now ? { now } : {}),
      ...(sleep ? { sleep } : {}),
    });
    dataset = await cg.getDataset();
    result = runAgent({ adapter: new DatasetAdapter(dataset, "coingecko-live"), topN: 5, solana: null });
    const solana = new SolanaLiveAdapter({
      cacheDir,
      refresh,
      ...(fetchImpl ? { fetchImpl } : {}),
      ...(now ? { now } : {}),
      ...(sleep ? { sleep } : {}),
    });
    await enrichDeepDives(result, solana, 5);
  } else {
    dataset = generateDataset();
    result = runAgent({ adapter: new MockAdapter(dataset), topN: 5 });
  }

  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "out", "briefs"), { recursive: true });
  // Briefs are per-run products: drop stale ones so out/briefs always
  // matches the current top 5 (a live run after a mock run must not mix).
  for (const stale of await readdir(join(root, "out", "briefs"))) {
    if (stale.endsWith(".md")) await rm(join(root, "out", "briefs", stale));
  }

  // Mock keeps the committed demo dataset; live snapshots stay local
  // (data/live-snapshot.json is gitignored — out/ carries the products).
  await writeFile(
    join(root, "data", live ? "live-snapshot.json" : "tokens.json"),
    JSON.stringify(dataset, null, 2) + "\n",
  );
  await writeFile(join(root, "out", "dashboard.html"), dashboardHtml(result));
  await writeFile(join(root, "out", "digest.md"), digestMarkdown(result));
  await writeFile(join(root, "out", "summary.json"), JSON.stringify(summaryJson(result), null, 2) + "\n");
  await writeFile(join(root, "out", "run-log.json"), JSON.stringify({ log: result.log, flagCounts: result.flagCounts }, null, 2) + "\n");

  const usedNames = new Set();
  for (const entry of result.ranked.slice(0, 5)) {
    let name = entry.token.symbol.toLowerCase();
    if (usedNames.has(name)) name = `${name}-${String(entry.token.id).toLowerCase()}`;
    usedNames.add(name);
    await writeFile(join(root, "out", "briefs", `${name}.md`), briefMarkdown(entry, result.meta));
  }
  return result;
}

async function main() {
  const live = process.argv.includes("--live");
  const refresh = process.argv.includes("--refresh");
  const result = await buildAll(ROOT, { live, refresh });
  if (live) {
    console.log("Longtail Scout — live run (CoinGecko + read-only Solana RPC)");
    console.log(`Fetched ${result.meta.generatedAt} · scanned ${result.ranked.length} long-tail tokens · ${result.alerts.length} alerts`);
    console.log(`HTTP: ${JSON.stringify(result.meta.http ?? {})} · enriched ${result.meta.enrichedCount} · provisional ${result.meta.provisionalCount} · pool-liquidity matches ${result.meta.poolLiquidityMatches}`);
  } else {
    console.log("Longtail Scout — mock demo run");
    console.log(`Scanned ${result.ranked.length} fictional tokens · ${result.alerts.length} alerts`);
  }
  console.log("");
  console.log("Top 5 by composite score:");
  result.ranked.slice(0, 5).forEach((r, i) => {
    const flags = r.scored.flags.map((f) => f.code).join(", ") || "no flags";
    console.log(
      `  ${i + 1}. ${r.token.symbol} (${r.token.name}) — score ${r.scored.score.toFixed(1)} grade ${r.scored.grade}, risk ${r.scored.riskLevel} — flags: ${flags}`,
    );
  });
  console.log("");
  console.log("Outputs:");
  console.log(live ? "  data/live-snapshot.json (local only, gitignored)" : "  data/tokens.json");
  console.log("  out/dashboard.html  (open in any browser, works offline)");
  console.log("  out/digest.md");
  console.log("  out/briefs/*.md     (top 5)");
  console.log("  out/summary.json    (feeds scripts/make_card.py)");
  console.log("");
  console.log(
    live
      ? "Research aid only — not financial advice. Live market data via CoinGecko; volume-proxy liquidity figures are estimates."
      : "Research aid only — not financial advice. All data is fictional demo data.",
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
