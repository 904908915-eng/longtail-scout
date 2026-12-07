# Longtail Scout — Daily Digest (2026-12-07)

> Research aid only — not financial advice. Scores are rule-based triage signals, not predictions. All tokens and numbers in this v1 prototype are fictional demo data.
> Data source: deterministic mock snapshot (seed 20261207) — fictional demo data.

Scanned **40 fictional Solana long-tail tokens** (mock snapshot, seed 20261207). The agent ranked them by a 0-100 composite of liquidity, momentum, volatility, volume health, age and FDV discipline, deep-dived the top 5, and raised **17 alerts**.

## Top 10 by composite score

| # | Symbol | Name | Score | Grade | Risk | 7d | Liquidity | Flags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | LUNE | LunaVerse | 87.6 | A | Low | +5.1% | $3.00M | — |
| 2 | DRID | DriftGrid | 85.8 | A | Low | +1.2% | $2.37M | — |
| 3 | NOVT | NovaNest | 85.3 | A | Low | +4.8% | $11.01M | — |
| 4 | ORBS | OrbitWorks | 83.0 | A | Low | +39.4% | $604.0k | — |
| 5 | HALS | HaloWorks | 80.7 | A | Low | +5.0% | $1.88M | — |
| 6 | SABP | SableLoop | 80.2 | A | Low | +20.7% | $4.10M | — |
| 7 | CI6T | CinderMint | 79.9 | A | Low | +10.4% | $475.3k | — |
| 8 | ONYD | OnyxGrid | 79.1 | A | Low | -2.5% | $2.63M | — |
| 9 | QU8T | QuantaNest | 78.5 | A | Low | -23.1% | $5.34M | — |
| 10 | PIXS | PixelWorks | 76.3 | A | Low | +12.3% | $158.2k | — |

## Biggest 7-day movers

- **SOLS** +47.3% (score 67.1, liquidity $437.6k)
- **ORBS** +39.4% (score 83.0, liquidity $604.0k)
- **SABP** +20.7% (score 80.2, liquidity $4.10M)

## Alerts

- [critical] CINT: Liquidity fell -100.0% in 7 days.
- [critical] CINT: Liquidity is zero — exits may be impossible.
- [critical] ONYI: FDV is 18.0x market cap — heavy future unlock dilution.
- [warn] KITT: 24h volume is 12.7x the 30-day median.
- [info] CI6T scored 79.9 (grade A) — crossed the research shortlist threshold.
- [info] DRID scored 85.8 (grade A) — crossed the research shortlist threshold.
- [info] HALS scored 80.7 (grade A) — crossed the research shortlist threshold.
- [info] LUNE scored 87.6 (grade A) — crossed the research shortlist threshold.
- [info] MANT scored 75.5 (grade A) — crossed the research shortlist threshold.
- [info] NOVT scored 85.3 (grade A) — crossed the research shortlist threshold.
- [info] ONYD scored 79.1 (grade A) — crossed the research shortlist threshold.
- [info] ORBS scored 83.0 (grade A) — crossed the research shortlist threshold.
- [info] PIXP scored 75.1 (grade A) — crossed the research shortlist threshold.
- [info] PIXS scored 76.3 (grade A) — crossed the research shortlist threshold.
- [info] QU8T scored 78.5 (grade A) — crossed the research shortlist threshold.
- [info] SABP scored 80.2 (grade A) — crossed the research shortlist threshold.
- [info] VANI scored 75.2 (grade A) — crossed the research shortlist threshold.

## Flag census

EXTREME_FDV_RATIO: 4 · FEW_HOLDERS: 1 · LIQUIDITY_DROP: 2 · LOW_LIQUIDITY: 1 · NO_LIQUIDITY: 1 · PRICE_CRASH_7D: 1 · THIN_VOLUME: 1 · VERY_YOUNG_TOKEN: 1 · VOLUME_SPIKE: 1

## How to read this

- A high score means "worth a human's research time first", not "likely to go up".
- Critical flags (zero liquidity, severe liquidity drain, extreme FDV ratio) override scores — always read them.
- Briefs for the top 5 are in `out/briefs/`. The visual dashboard is `out/dashboard.html` (offline, self-contained).

## Run log

```
[scan] snapshot 2026-12-07: 40 tokens from adapter "mock"
[score] scored 40 tokens (liquidity/momentum/volatility/volume/age/fdv)
[rank] top: LUNE 87.6, DRID 85.8, NOVT 85.3
[deep-dive] enriched top 5 with drawdown, supply check and holder concentration (mock Solana RPC)
[alerts] 17 alerts (3 critical)
[flags] EXTREME_FDV_RATIO=4, FEW_HOLDERS=1, LIQUIDITY_DROP=2, LOW_LIQUIDITY=1, NO_LIQUIDITY=1, PRICE_CRASH_7D=1, THIN_VOLUME=1, VERY_YOUNG_TOKEN=1, VOLUME_SPIKE=1
```
