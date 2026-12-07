# Longtail Scout

**A research agent for Solana long-tail tokens.** It scans the long tail, scores every token on liquidity, momentum, volatility, volume health, age and FDV discipline, flags risks a human would otherwise miss, and writes research briefs a human can act on.

> ⚠️ **Research aid only — not financial advice.** Scores are rule-based triage signals ("what deserves your research time first"), not predictions. The agent never trades. The default demo runs on **fictional mock data**; `--live` mode fetches real CoinGecko market data plus read-only Solana RPC checks and labels every output with its source and fetch time.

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
npm test                          # 32 tests: scoring, determinism, smoke, adapters, live fixtures
python3 scripts/make_card.py      # renders out/summary-card.png (1200×675, needs PIL)
```

## Live mode

```bash
NODE_USE_ENV_PROXY=1 node src/run.mjs --live            # real data -> same out/ files, live-labelled
NODE_USE_ENV_PROXY=1 node src/run.mjs --live --refresh  # bypass the 6h cache
NODE_USE_ENV_PROXY=1 node scripts/fetch_live.mjs        # only warm the cache + snapshot, no reports
```

- **CoinGecko access.** Responses are fetched into `data/cache/` (6h TTL) either through a vault-backed helper (`CG_HELPER`, default `~/workspace/custom-connectors/custom.coingecko/bin/cg_get.py` — credentials are injected by the vault, this code never sees a key) or, for external users, direct fetch with `COINGECKO_API_KEY` in the environment (Analyst plan, `x-cg-pro-api-key` header, pro-api host). With neither available the adapter refuses before any request.
- **Proxy.** In proxied environments Node's fetch only honours proxy env vars with `NODE_USE_ENV_PROXY=1` (shown above). Solana RPC needs no key; `SOLANA_RPC_URL` can override the public mainnet endpoint.
- **Universe.** Solana-ecosystem markets by market cap; stablecoins excluded (pegged prices carry no signal), top 30 majors skipped, next 120 scanned.
- **Two-stage enrichment.** Every token starts with a *provisional* 30d series interpolated from CoinGecko's reported 7d/30d changes (labelled as such). The top 15 by provisional score get real `market_chart` series, mint + genesis date from `/coins/{id}`, and real pool liquidity. Non-finalists keep provisional series — rankings among them are approximate by design.
- **Liquidity口径.** `geckoterminal-pool`: summed GeckoTerminal pool reserves (`reserve_in_usd`) for pools based on the token's mint. `volume-proxy`: documented estimate = 2× 24h turnover capped at market cap, used only when no pool matches. Daily series liquidity scales the current figure by the token's market-cap path. Every brief states which source its liquidity number came from.
- **Call budget.** One full live run ≈ **32 CoinGecko calls** (1 markets page + 1 trending-pools + 15 market_chart + 15 coin detail) and **15 Solana RPC calls** (top 5 × supply/largest-accounts/account-info). Requests are spaced ≥600ms with exponential backoff on 429/5xx (3 retries). A warm-cache rerun makes **0 network calls**; raw responses and the mapped snapshot stay local (`data/cache/`, `data/live-snapshot.json` are gitignored — `out/` carries the products).
- **Degradation.** Solana RPC failures never abort a run: affected checks are marked unavailable in the briefs. Unknown token age (no genesis date) scores a neutral 50 instead of being treated as brand-new; holder counts are reported as n/a (CoinGecko markets data does not provide them).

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
        C[CoinGeckoAdapter<br/>live, cache-backed]
        S[Solana adapters<br/>mock + live read-only RPC]
        H[HttpClient<br/>cache · rate limit · backoff]
    end
    M --> A[Agent loop]
    C -->|live mode| A
    C --> H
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
  run.mjs              entry point: mock demo, or --live real-data run
  mockData.mjs         seeded generator: 40 fictional tokens × 30 days
  prng.mjs             mulberry32 PRNG (determinism)
  scoring.mjs          6-component score, flags, explanations
  agent.mjs            scan → rank → deep-dive → alerts (+ live Solana enrichment)
  report.mjs           markdown briefs + digest + summary JSON (source-aware)
  dashboard.mjs        offline HTML dashboard (inline SVG charts)
  format.mjs           formatting helpers
  adapters/
    mock.mjs           mock + static dataset adapters (demo/tests/live wrap)
    coingecko.mjs      live CoinGecko: universe, provisional series, finalist enrichment
    solana.mjs         Solana read-only mock + live JSON-RPC (degrades, never throws)
    http.mjs           shared client: 6h file cache, ≥600ms spacing, 429 backoff
data/tokens.json       committed generated dataset (fictional)
data/cache/            live API cache (gitignored)
out/                   generated dashboard, digest, briefs, summary card
tests/                 node:test suites (32 tests, live ones fixture-based/offline)
scripts/make_card.py   PIL summary-card renderer
scripts/fetch_live.mjs cache-warming live fetch (no reports)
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

- **Mock (default demo):** fully local deterministic mock data — 40 fictional tokens, 30 days of price/volume/liquidity, generated from seed `20261207` with scripted archetypes (steady grower, liquidity drain, volume-spike pump, brand-new token, high-FDV, price crash, dead pool, volatile meme…) so every flag is exercised. Fake mints start with `DEMO`. No network calls.
- **Live mode (`--live`):** CoinGecko API v3 (pro-api host) — `/coins/markets` (Solana ecosystem by market cap, 7d/30d changes), `/coins/{id}/market_chart` (30-day series, finalists), `/coins/{id}` (mint + genesis date, finalists), `/onchain/networks/solana/trending_pools` (GeckoTerminal pool liquidity). Fetched via the vault helper or `COINGECKO_API_KEY`, cached 6h under `data/cache/`; see "Live mode" above for the universe rules, liquidity口径 and call budget.
- **Solana (read-only):** `getTokenSupply`, `getAccountInfo`, `getTokenLargestAccounts` via JSON-RPC for supply verification, mint-authority checks and holder concentration. Live in `--live` mode (failures degrade to "unavailable" notes); deterministic mock shapes in the demo. No signing, no transactions, no wallet.

## AI-usage disclosure

This prototype was **built with AI assistance** (code, mock-data design, scoring rules and documentation were drafted with an AI coding assistant) and is **human-owned and human-reviewed**: a human set the constraints (no trading, no financial-advice claims, mock-data-only v1, no accounts/keys/wallets), reviewed the outputs, and owns any submission decision. The agent itself is rule-based in v1 — no LLM calls at runtime — so its behaviour is fully deterministic and auditable. If an LLM summarisation layer is added later, it will only rephrase the structured facts the rules already computed, and will be disclosed here.

## Limitations

- **Mock data is not market data.** Demo rankings say nothing about any real token.
- The scoring model is a transparent heuristic, not a validated predictor. Weights are judgement calls, documented above so judges/users can disagree with them.
- In live mode, non-finalist tokens are scored on provisional series interpolated from reported 7d/30d changes, and liquidity falls back to a labelled volume proxy when no GeckoTerminal pool matches — treat those rows as screening-grade, not measurement-grade.
- Holder counts are unavailable from CoinGecko markets data (reported as n/a); holder concentration comes from Solana `getTokenLargestAccounts` for the top 5 only.
- No social/news signals yet (X, GitHub activity), no unlock-schedule parsing, no cross-DEX liquidity aggregation.
- The agent does not trade, does not size positions, and does not tell anyone what to buy or sell.

## Roadmap to Dec 16

| Date (CST) | Milestone |
| --- | --- |
| Dec 8–9 | Harden scoring edge cases; add unlock-schedule and cross-DEX liquidity inputs to the model (still mock) |
| Dec 10–11 | Live-data dry run design: CoinGecko response fixtures, rate-limit/backoff plan, cache layer |
| **Dec 13 07:59** | **Deadline to claim the free CoinGecko Analyst API key** (requires user approval — see pending steps) |
| Dec 13–14 | Live adapter implemented and fixture-tested; run `--live` on real data, regenerate dashboard/briefs, compare mock vs live behaviour |
| Dec 15 | Public repo, demo video, submission write-up |
| **Dec 16 07:59** | **Submission deadline** (2026-12-15T23:59Z) |

## Status and pending steps

- [x] **Public GitHub repo** — live: https://github.com/904908915-eng/longtail-scout
- [x] **CoinGecko regional eligibility** — verified 2026-12-07: the submitter's country is not on CoinGecko's excluded-countries list.
- [x] **Solana wallet for payout** — created. (Payout only; the agent itself never needs a wallet.)
- [x] **CoinGecko Analyst API key** — hackathon claim form submitted; the key is held in a secure vault and injected by the `cg_get.py` helper (this repo never contains it). Live adapter implemented and verified against fixtures; first real-data run pending.
- [x] **Superteam Earn account** — profile created: https://superteam.fun/earn/t/zeiou904908915
- [ ] **Demo video** — not recorded yet.
- [ ] Final human review of scoring weights, disclaimers and submission text.

## License / status

Hackathon prototype: deterministic mock demo by default, live CoinGecko + Solana RPC mode via `--live`. Not financial advice. Demo data is fictional; live outputs are labelled with source and fetch time.
