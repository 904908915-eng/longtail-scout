import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { generateDataset } from "../src/mockData.mjs";
import { MockAdapter } from "../src/adapters/mock.mjs";
import { runAgent } from "../src/agent.mjs";
import { dashboardHtml } from "../src/dashboard.mjs";
import { digestMarkdown } from "../src/report.mjs";

function sha256(s) {
  return createHash("sha256").update(s).digest("hex");
}

test("dataset generation is deterministic (hash-identical)", () => {
  const a = generateDataset();
  const b = generateDataset();
  assert.equal(sha256(JSON.stringify(a)), sha256(JSON.stringify(b)));
  assert.equal(a.tokens.length, 40);
  for (const t of a.tokens) {
    assert.equal(t.fictional, true);
    assert.equal(t.series.length, 30);
    assert.ok(t.mint.startsWith("DEMO"), `mint should be clearly fake: ${t.mint}`);
  }
});

test("agent outputs are deterministic (hash-identical)", () => {
  const run = () => {
    const result = runAgent({ adapter: new MockAdapter(generateDataset()), topN: 5 });
    return { html: dashboardHtml(result), digest: digestMarkdown(result), log: result.log.join("\n") };
  };
  const a = run();
  const b = run();
  assert.equal(sha256(a.html), sha256(b.html));
  assert.equal(sha256(a.digest), sha256(b.digest));
  assert.equal(a.log, b.log);
});
