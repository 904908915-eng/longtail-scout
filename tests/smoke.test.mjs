import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { generateDataset } from "../src/mockData.mjs";
import { MockAdapter } from "../src/adapters/mock.mjs";
import { runAgent } from "../src/agent.mjs";
import { dashboardHtml } from "../src/dashboard.mjs";
import { briefMarkdown, digestMarkdown } from "../src/report.mjs";

function pipeline() {
  const result = runAgent({ adapter: new MockAdapter(generateDataset()), topN: 5 });
  return { result, html: dashboardHtml(result) };
}

test("dashboard contains the top-ranked token and no external URLs", () => {
  const { result, html } = pipeline();
  const top = result.ranked[0].token;
  assert.ok(html.includes(top.symbol), `dashboard should contain top token ${top.symbol}`);
  assert.ok(html.includes(top.name));
  assert.ok(!/https?:\/\//.test(html), "dashboard must not reference external URLs");
  assert.ok(!/<script[^>]+src=/.test(html), "dashboard must not load external scripts");
  assert.ok(!/<link[^>]+href=/.test(html), "dashboard must not load external stylesheets");
  assert.ok(html.includes("<svg"), "dashboard should contain inline SVG charts");
  assert.ok(html.includes("not financial advice"), "dashboard must carry the disclaimer");
});

test("briefs and digest carry disclaimers and demo labelling", () => {
  const { result } = pipeline();
  const brief = briefMarkdown(result.ranked[0], result.meta);
  assert.ok(brief.includes("not financial advice"));
  assert.ok(brief.includes("Fictional demo token"));
  assert.ok(brief.includes(result.ranked[0].token.symbol));
  const digest = digestMarkdown(result);
  assert.ok(digest.includes("fictional"));
  assert.ok(digest.includes(result.ranked[0].token.symbol));
});

test("generated out/dashboard.html on disk matches its run mode", async () => {
  const { result } = pipeline();
  let onDisk;
  try {
    onDisk = await readFile(new URL("../out/dashboard.html", import.meta.url), "utf8");
  } catch {
    return; // demo not run yet in this environment; in-memory checks above still apply
  }
  assert.ok(!/https?:\/\//.test(onDisk), "dashboard must not reference external URLs");
  assert.ok(onDisk.includes("not financial advice"), "dashboard must carry the disclaimer");
  if (/fictional/i.test(onDisk)) {
    // Mock demo output: must match the deterministic mock pipeline.
    assert.ok(onDisk.includes(result.ranked[0].token.symbol));
  } else {
    // Live output: must label its data source and fetch time instead.
    assert.ok(onDisk.includes("CoinGecko"), "live dashboard must name its data source");
    assert.ok(/Fetched|fetched/i.test(onDisk), "live dashboard must show when data was fetched");
  }
});
