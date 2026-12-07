# Longtail Scout

**A research agent for Solana long-tail tokens.** It scans the long tail, scores every token on liquidity, momentum, volatility, volume health, age and FDV discipline, flags risks a human would otherwise miss, and writes research briefs a human can act on.

> ⚠️ **Research aid only — not financial advice.** Scores are rule-based triage signals ("what deserves your research time first"), not predictions. The agent never trades. This v1 prototype runs entirely on **fictional mock data**; nothing in the demo describes a real market.

Built for the Superteam Earn **"Long Tail: AI Agents with CoinGecko Data"** track. Submissions close **Wed 2026-12-16 07:59 CST** (2026-12-15T23:59Z).

---

## Problem

Solana's long tail has thousands of tokens. A human cannot manually check liquidity depth, FDV dilution, volume anomalies and holder concentration for all of them every day — and the riskiest tokens (draining liquidity, extreme FDV, wash-volume pumps) are exactly the ones that look exciting in a price chart. Most "AI trading agents" answer this with autonomous trading, which amplifies the risk instead of reducing it.

## Solution

Longtail Scout is a **research** agent, not a trading agent:

1. **Scan** a token universe (mock data in v1; CoinGecko Solana-ecosystem markets in live mode).
2. **Score** every token 0–100 across six transparent components, each with a human-readable explanation.
3. **Flag** risks independently of the score — a critical flag (zero liquidity, severe liquidity drain, extreme FDV ratio) can never be hidden by a high score.
4. **Deep-dive** the top 5: drawdown, liquidity trend, supply verification and holder concentration via read-only Solana RPC methods.
5. **Brief** a human: per-token markdown briefs, a daily digest, an offline dashboard and threshold alerts.

The human keeps every decision. The agent's job is to make sure the human looks at the right tokens — and sees the red flags first.

## 60-second demo

Requirements: Node ≥ 20. No dependencies, no network, no API keys.

```bash
node src/run.mjs        # regenerates data + outputs, prints top 5
open out/dashboard.html # self-contained dashboard (works offline)
cat out/digest.md       # daily digest
ls out/briefs/          # per-token briefs for the top 5
```

Optional extras:

```bash
npm test                          # 17 tests: scoring, determinism, smoke, adapters
python3 scripts/make_card.py      # renders out/summary-card.png (1200×675, needs PIL)
```

Expected console output (deterministic — identical on every run):

```
Longtail Scout — mock demo run
Scanned 40 fictional tokens · 17 alerts

Top 5 by composite score:
  1. LUNE (LunaVerse) — score 87.6 grade A, risk Low — flags: no flags
  ...
```

## Architecture

```mermaid
flowchart LR
    subgraph Adapters
        M[MockAdapter<br/>deterministic fictional data]
        C[CoinGeckoAdapter<br/>stub, key-gated]
        S[SolanaMockAdapter<br/>read-only RPC shapes]
    end
    M --> A[Agent loop]
    C -.->|live mode, after key approval| A
    S --> A
    A --> SC[Scoring engine<br/>6 components + flags]
    SC --> A
    A --> R[Report generator]
    R --> D[out/dashboard.html]
    R --> G[out/digest.md]
    R --> B[out/briefs/*.md]
    R --> J[out/summary.json]
    J --> P[scripts/make_card.py<br/>out/summary-card.png]
```

```
src/
  run.mjs              demo entry point: regenerate everything, print top 5
  mockData.mjs         seeded generator: 40 fictional tokens × 30 days
  prng.mjs             mulberry32 PRNG (determinism)
  scoring.mjs          6-component score, flags, explanations
  agent.mjs            scan → rank → deep-dive → alerts (+ run log)
  report.mjs           markdown briefs + digest + summary JSON
  dashboard.mjs        offline HTML dashboard (inline SVG charts)
  format.mjs           formatting helpers
  adapters/
    mock.mjs           default adapter (demo/tests)
    coingecko.mjs      CoinGecko stub: env-key-gated, endpoints documented
    solana.mjs         Solana read-only mock + live RPC builder (unused live)
data/tokens.json       committed generated dataset (fictional)
out/                   generated dashboard, digest, briefs, summary card
tests/                 node:test suites (17 tests)
scripts/make_card.py   PIL summary-card renderer
```

## How the agent loop works

`runAgent()` in `src/agent.mjs` runs four deterministic steps and logs each one (`out/run-log.json`):

1. **Scan** — pull the token universe from the active adapter.
2. **Score & rank** — score every token (below), sort by score with a symbol tie-break so ordering is stable.
3. **Deep-dive top N (5)** — max drawdown, 7d/30d changes, liquidity trend, a supply check (`getTokenSupply` shape) and top-10 holder concentration (`getTokenLargestAccounts` shape), plus rule-based notes.
4. **Alerts** — threshold crossings: score ≥ 75, any critical flag, volume ≥ 5× the 30-day median, 7d momentum ≥ +50%, and any flag on watchlisted symbols. Alerts are severity-sorted.

### Scoring model

| Component | Weight | What it rewards |
| --- | --- | --- |
| Liquidity | 25% | Log-scale depth ($1k→0, $10M→100) |
| Momentum | 20% | 7d/30d price trend (tanh-squashed, so one candle can't dominate) |
| Volatility | 15% | Calmer daily-return stdev scores higher |
| Volume health | 15% | 24h volume near 1.5× the 30-day median; spikes and dead volume both lose points |
| Age | 10% | Longer track record |
| FDV discipline | 15% | FDV/market-cap near 1×; heavy unlock overhang loses points |

Grades: A ≥75 · B ≥60 · C ≥45 · D ≥30 · F <30. Risk level (Low/Moderate/High/Extreme) is computed from score **and** flag severity.

**Risk flags** (independent of score): `NO_LIQUIDITY`, `LOW_LIQUIDITY`, `LIQUIDITY_DROP` (7d ≤ −40%), `VOLUME_SPIKE` (≥5× median), `THIN_VOLUME`, `EXTREME_FDV_RATIO` (>5×, critical >10×), `VERY_YOUNG_TOKEN` (<7d), `HIGH_VOLATILITY`, `PRICE_CRASH_7D`, `FEW_HOLDERS`.

## Data sources

- **v1 (this prototype):** fully local deterministic mock data — 40 fictional tokens, 30 days of price/volume/liquidity, generated from seed `20261207` with scripted archetypes (steady grower, liquidity drain, volume-spike pump, brand-new token, high-FDV, price crash, dead pool, volatile meme…) so every flag is exercised. Fake mints start with `DEMO`. No network calls.
- **Live mode (planned, key-gated):** CoinGecko API v3 — `/coins/markets` (Solana ecosystem, long-tail ordering), `/coins/{id}/market_chart` (30-day series), `/onchain/networks/solana/trending_pools` (GeckoTerminal pool liquidity). The adapter reads `COINGECKO_API_KEY` from the environment and throws before any request if it is absent.
- **Solana (read-only):** `getTokenSupply`, `getAccountInfo`, `getTokenLargestAccounts` via JSON-RPC for supply verification and holder concentration. Mock responses in v1; the live request builder is implemented but unused. No signing, no transactions, no wallet.

## AI-usage disclosure

This prototype was **built with AI assistance** (code, mock-data design, scoring rules and documentation were drafted with an AI coding assistant) and is **human-owned and human-reviewed**: a human set the constraints (no trading, no financial-advice claims, mock-data-only v1, no accounts/keys/wallets), reviewed the outputs, and owns any submission decision. The agent itself is rule-based in v1 — no LLM calls at runtime — so its behaviour is fully deterministic and auditable. If an LLM summarisation layer is added later, it will only rephrase the structured facts the rules already computed, and will be disclosed here.

## Limitations

- **Mock data is not market data.** Demo rankings say nothing about any real token.
- The scoring model is a transparent heuristic, not a validated predictor. Weights are judgement calls, documented above so judges/users can disagree with them.
- Holder concentration and supply checks are mocked in v1; live values depend on RPC data quality.
- No social/news signals yet (X, GitHub activity), no unlock-schedule parsing, no cross-DEX liquidity aggregation.
- The agent does not trade, does not size positions, and does not tell anyone what to buy or sell.

## Roadmap to Dec 16

| Date (CST) | Milestone |
| --- | --- |
| Dec 8–9 | Harden scoring edge cases; add unlock-schedule and cross-DEX liquidity inputs to the model (still mock) |
| Dec 10–11 | Live-data dry run design: CoinGecko response fixtures, rate-limit/backoff plan, cache layer |
| **Dec 13 07:59** | **Deadline to claim the free CoinGecko Analyst API key** (requires user approval — see pending steps) |
| Dec 13–14 | Switch adapter to live CoinGecko + Solana RPC reads; regenerate dashboard/briefs on real data; compare mock vs live behaviour |
| Dec 15 | Public repo, demo video, submission write-up |
| **Dec 16 07:59** | **Submission deadline** (2026-12-15T23:59Z) |

## Pending steps (require human approval — none done yet)

- [ ] **Claim CoinGecko Analyst API key by 2026-12-13 07:59 CST** — needs a CoinGecko account/email; not claimed.
- [ ] **CoinGecko regional eligibility recheck** — confirm the Analyst plan/key is available to the submitter's region before relying on it.
- [ ] **Superteam Earn account** — not registered.
- [ ] **Solana wallet for payout** — not created. (Payout only; the agent itself never needs a wallet.)
- [ ] **Public GitHub repo** — not created; this prototype is local-only.
- [ ] **Demo video** — not recorded.
- [ ] Final human review of scoring weights, disclaimers and submission text.

## License / status

Local v1 prototype for hackathon evaluation. Not financial advice. Fictional demo data throughout.
