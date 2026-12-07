// Demo entry point: `node src/run.mjs`
// Regenerates the deterministic mock dataset and all outputs, then prints
// the top 5 tokens with scores and flags. Fully offline; mock adapter only.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDataset } from "./mockData.mjs";
import { MockAdapter } from "./adapters/mock.mjs";
import { runAgent } from "./agent.mjs";
import { briefMarkdown, digestMarkdown, summaryJson } from "./report.mjs";
import { dashboardHtml } from "./dashboard.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function buildAll(root = ROOT) {
  const dataset = generateDataset();
  const adapter = new MockAdapter(dataset);
  const result = runAgent({ adapter, topN: 5 });

  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "out", "briefs"), { recursive: true });

  await writeFile(join(root, "data", "tokens.json"), JSON.stringify(dataset, null, 2) + "\n");
  await writeFile(join(root, "out", "dashboard.html"), dashboardHtml(result));
  await writeFile(join(root, "out", "digest.md"), digestMarkdown(result));
  await writeFile(join(root, "out", "summary.json"), JSON.stringify(summaryJson(result), null, 2) + "\n");
  await writeFile(join(root, "out", "run-log.json"), JSON.stringify({ log: result.log, flagCounts: result.flagCounts }, null, 2) + "\n");

  for (const entry of result.ranked.slice(0, 5)) {
    const file = join(root, "out", "briefs", `${entry.token.symbol.toLowerCase()}.md`);
    await writeFile(file, briefMarkdown(entry, result.meta));
  }
  return result;
}

async function main() {
  const result = await buildAll();
  console.log("Longtail Scout — mock demo run");
  console.log(`Scanned ${result.ranked.length} fictional tokens · ${result.alerts.length} alerts`);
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
  console.log("  data/tokens.json");
  console.log("  out/dashboard.html  (open in any browser, works offline)");
  console.log("  out/digest.md");
  console.log("  out/briefs/*.md     (top 5)");
  console.log("  out/summary.json    (feeds scripts/make_card.py)");
  console.log("");
  console.log("Research aid only — not financial advice. All data is fictional demo data.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
