// Self-contained offline dashboard (inline CSS + inline SVG, zero external
// references — no fonts, scripts, images or links loaded from anywhere).
import { escHtml, fmtUsd, fmtPct } from "./format.mjs";
import { disclaimerFor, isLiveMeta } from "./report.mjs";

function sparkline(series, w = 120, h = 32) {
  const prices = series.map((d) => d.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 1;
  const pts = prices
    .map((p, i) => `${((i / (prices.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - ((p - min) / span) * (h - 4)).toFixed(1)}`)
    .join(" ");
  const up = prices[prices.length - 1] >= prices[0];
  const color = up ? "#34d399" : "#f87171";
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="30 day price sparkline"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6"/></svg>`;
}

function scoreBar(score) {
  const w = 140;
  const fill = Math.max(0, Math.min(100, score));
  const color = score >= 75 ? "#34d399" : score >= 60 ? "#a3e635" : score >= 45 ? "#fbbf24" : score >= 30 ? "#fb923c" : "#f87171";
  return `<svg width="${w}" height="12" viewBox="0 0 ${w} 12" role="img" aria-label="score ${score.toFixed(0)}"><rect width="${w}" height="12" rx="3" fill="#1f2937"/><rect width="${((fill / 100) * w).toFixed(1)}" height="12" rx="3" fill="${color}"/></svg>`;
}

function heatColor(v) {
  if (v >= 60) return "#065f46";
  if (v >= 45) return "#92400e";
  if (v >= 30) return "#9a3412";
  return "#7f1d1d";
}

function heatmap(ranked) {
  const rows = ranked.slice(0, 15);
  const cols = [
    ["liquidity", "Liq"],
    ["momentum", "Mom"],
    ["volatility", "Vol"],
    ["volume", "Volume"],
    ["age", "Age"],
    ["fdv", "FDV"],
  ];
  const cw = 52;
  const ch = 20;
  const labelW = 64;
  const headerH = 18;
  const W = labelW + cols.length * cw;
  const H = headerH + rows.length * ch;
  let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="risk heatmap">`;
  cols.forEach(([, label], j) => {
    svg += `<text x="${labelW + j * cw + cw / 2}" y="12" fill="#9ca3af" font-size="10" text-anchor="middle">${label}</text>`;
  });
  rows.forEach((r, i) => {
    const y = headerH + i * ch;
    svg += `<text x="2" y="${y + 14}" fill="#e5e7eb" font-size="11">${escHtml(r.token.symbol)}</text>`;
    cols.forEach(([key], j) => {
      const v = r.scored.components[key];
      svg += `<rect x="${labelW + j * cw + 1}" y="${y + 1}" width="${cw - 2}" height="${ch - 2}" rx="3" fill="${heatColor(v)}"><title>${escHtml(r.token.symbol)} ${key}: ${v.toFixed(0)}/100</title></rect>`;
      svg += `<text x="${labelW + j * cw + cw / 2}" y="${y + 14}" fill="#f9fafb" font-size="10" text-anchor="middle">${v.toFixed(0)}</text>`;
    });
  });
  svg += "</svg>";
  return svg;
}

export function dashboardHtml(result) {
  const { meta, ranked, alerts, flagCounts } = result;
  const top10 = ranked.slice(0, 10);
  const rows = top10
    .map(
      (r, i) => `<tr>
<td>${i + 1}</td>
<td><strong>${escHtml(r.token.symbol)}</strong><br><span class="muted">${escHtml(r.token.name)}</span></td>
<td>${sparkline(r.token.series)}</td>
<td>${scoreBar(r.scored.score)}<br><strong>${r.scored.score.toFixed(1)}</strong> <span class="muted">grade ${r.scored.grade}</span></td>
<td><span class="risk risk-${r.scored.riskLevel.toLowerCase()}">${r.scored.riskLevel}</span></td>
<td>${fmtPct(r.scored.metrics.change7d)}</td>
<td>${fmtUsd(r.token.liquidityUsd)}</td>
<td>${r.scored.flags.length ? r.scored.flags.map((f) => `<span class="flag flag-${f.severity}">${f.code}</span>`).join(" ") : '<span class="muted">—</span>'}</td>
</tr>`,
    )
    .join("\n");

  const alertItems = alerts.length
    ? alerts.map((a) => `<li><span class="flag flag-${a.severity}">${a.severity}</span> ${escHtml(a.message)}</li>`).join("\n")
    : "<li>No alerts.</li>";

  const flagSummary = Object.entries(flagCounts)
    .sort()
    .map(([k, v]) => `<span class="flag flag-warn">${k}: ${v}</span>`)
    .join(" ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Longtail Scout — Solana Long-Tail Research Dashboard (${isLiveMeta(meta) ? "Live Data" : "Mock Demo"})</title>
<style>
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #0b1220; color: #e5e7eb; margin: 0; padding: 24px; }
  h1 { font-size: 26px; margin: 0 0 4px; }
  h2 { font-size: 18px; margin: 28px 0 10px; color: #93c5fd; }
  .sub { color: #9ca3af; margin-bottom: 8px; }
  .banner { background: #451a03; border: 1px solid #92400e; color: #fde68a; padding: 10px 14px; border-radius: 8px; font-size: 13px; }
  .stats { display: flex; gap: 12px; flex-wrap: wrap; margin: 16px 0; }
  .stat { background: #111827; border: 1px solid #1f2937; border-radius: 8px; padding: 12px 16px; min-width: 130px; }
  .stat .n { font-size: 24px; font-weight: 700; }
  .stat .l { color: #9ca3af; font-size: 12px; }
  table { border-collapse: collapse; width: 100%; background: #111827; border: 1px solid #1f2937; border-radius: 8px; overflow: hidden; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #1f2937; text-align: left; font-size: 13px; vertical-align: middle; }
  th { color: #9ca3af; font-weight: 600; background: #0f172a; }
  .muted { color: #9ca3af; }
  .flag { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 11px; margin: 1px 0; }
  .flag-critical { background: #7f1d1d; color: #fecaca; }
  .flag-warn { background: #78350f; color: #fde68a; }
  .flag-info { background: #1e3a5f; color: #bfdbfe; }
  .risk { font-weight: 600; }
  .risk-low { color: #34d399; } .risk-moderate { color: #fbbf24; } .risk-high { color: #fb923c; } .risk-extreme { color: #f87171; }
  ul.alerts { background: #111827; border: 1px solid #1f2937; border-radius: 8px; padding: 14px 14px 14px 34px; }
  ul.alerts li { margin: 6px 0; font-size: 13px; }
  .panel { background: #111827; border: 1px solid #1f2937; border-radius: 8px; padding: 14px; overflow-x: auto; }
  footer { color: #6b7280; font-size: 12px; margin-top: 28px; }
</style>
</head>
<body>
<h1>Longtail Scout</h1>
<div class="sub">Solana long-tail token research agent · ${isLiveMeta(meta) ? `live CoinGecko snapshot ${escHtml(meta.snapshotDate)} · fetched ${escHtml(meta.generatedAt)} · read-only Solana RPC checks` : `mock snapshot ${escHtml(meta.snapshotDate)} · seed ${meta.seed} · offline demo`}</div>
<div class="banner">${escHtml(disclaimerFor(meta))}</div>

<div class="stats">
  <div class="stat"><div class="n">${ranked.length}</div><div class="l">tokens scanned</div></div>
  <div class="stat"><div class="n">${alerts.length}</div><div class="l">alerts raised</div></div>
  <div class="stat"><div class="n">${alerts.filter((a) => a.severity === "critical").length}</div><div class="l">critical alerts</div></div>
  <div class="stat"><div class="n">${escHtml(ranked[0]?.token.symbol ?? "—")}</div><div class="l">top ranked (${ranked[0] ? ranked[0].scored.score.toFixed(1) : "—"})</div></div>
</div>

<h2>Top 10 by composite score</h2>
<table>
<thead><tr><th>#</th><th>Token</th><th>30d price</th><th>Score</th><th>Risk</th><th>7d</th><th>Liquidity</th><th>Flags</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>

<h2>Component heatmap (top 15)</h2>
<div class="panel">${heatmap(ranked)}<div class="muted" style="font-size:12px;margin-top:6px">Green ≥60 · amber 45–59 · orange 30–44 · red &lt;30. Hover a cell for the exact component.</div></div>

<h2>Alerts</h2>
<ul class="alerts">
${alertItems}
</ul>

<h2>Flag census</h2>
<div class="panel">${flagSummary || '<span class="muted">No flags.</span>'}</div>

<footer>Longtail Scout ${isLiveMeta(meta) ? "live mode · CoinGecko + Solana RPC" : "v1 · deterministic mock adapter"} · scores are triage aids, not predictions · ${escHtml(disclaimerFor(meta))}</footer>
</body>
</html>
`;
}
