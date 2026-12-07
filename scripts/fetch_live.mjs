// Cache-warming fetch: pulls live CoinGecko responses into data/cache/
// (via the vault helper or COINGECKO_API_KEY) and writes the mapped
// dataset to data/live-snapshot.json, without regenerating reports.
// `node src/run.mjs --live` does this plus the full report pipeline;
// this script exists so the fetch step can be run/inspected on its own.
//
// Usage: NODE_USE_ENV_PROXY=1 node scripts/fetch_live.mjs [--refresh]
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CoinGeckoAdapter } from "../src/adapters/coingecko.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const refresh = process.argv.includes("--refresh");
  const cg = new CoinGeckoAdapter({ cacheDir: join(ROOT, "data", "cache"), refresh });
  const dataset = await cg.getDataset();
  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(join(ROOT, "data", "live-snapshot.json"), JSON.stringify(dataset, null, 2) + "\n");
  const m = dataset.meta;
  console.log(`Fetched ${m.generatedAt} via ${m.transport}`);
  console.log(`Universe: ${m.tokenCount} tokens (${m.universe.fetchedRows} rows fetched, ${m.universe.stablecoinsExcluded} stablecoins excluded, top ${m.universe.skippedTop} skipped)`);
  console.log(`Enriched finalists: ${m.enrichedCount} · provisional: ${m.provisionalCount} · pool-liquidity matches: ${m.poolLiquidityMatches}`);
  console.log(`HTTP: ${JSON.stringify(m.http)}`);
  console.log("Wrote data/live-snapshot.json (cache under data/cache/, both gitignored)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
