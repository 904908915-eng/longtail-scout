#!/usr/bin/env python3
"""Render out/summary-card.png (1200x675) from out/summary.json via PIL.

Demo image only: shows the top-5 mock tokens, scores and flags.
Run after `node src/run.mjs`.
"""
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SUMMARY = ROOT / "out" / "summary.json"
OUT = ROOT / "out" / "summary-card.png"

W, H = 1200, 675
BG = (11, 18, 32)
PANEL = (17, 24, 39)
TEXT = (229, 231, 235)
MUTED = (156, 163, 175)
ACCENT = (147, 197, 253)
GREEN = (52, 211, 153)
AMBER = (251, 191, 36)
RED = (248, 113, 113)


def font(size, bold=False):
    name = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
    path = f"/usr/share/fonts/truetype/dejavu/{name}"
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


def score_color(score):
    if score >= 75:
        return GREEN
    if score >= 45:
        return AMBER
    return RED


def main():
    data = json.loads(SUMMARY.read_text(encoding="utf-8"))
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)

    d.text((48, 36), "Longtail Scout", font=font(44, bold=True), fill=TEXT)
    live = data.get("source") == "coingecko-live"
    subtitle = (
        f"Solana long-tail research agent · live CoinGecko data {data['snapshotDate']} · {data['scanned']} tokens scanned"
        if live
        else f"Solana long-tail research agent · mock snapshot {data['snapshotDate']} · {data['scanned']} fictional tokens scanned"
    )
    d.text(
        (48, 92),
        subtitle,
        font=font(20),
        fill=MUTED,
    )
    d.text(
        (48, 122),
        f"{data['alerts']} alerts ({data['criticalAlerts']} critical) · research aid only — not financial advice",
        font=font(20),
        fill=ACCENT,
    )

    y = 176
    for i, t in enumerate(data["top"], start=1):
        d.rounded_rectangle([48, y, W - 48, y + 78], radius=10, fill=PANEL)
        d.text((68, y + 10), f"{i}. {t['symbol']}", font=font(26, bold=True), fill=TEXT)
        d.text((68, y + 44), t["name"], font=font(18), fill=MUTED)
        # score bar
        bar_x, bar_y, bar_w = 430, y + 30, 320
        d.rounded_rectangle([bar_x, bar_y, bar_x + bar_w, bar_y + 18], radius=5, fill=(31, 41, 55))
        fill_w = max(6, int(bar_w * t["score"] / 100))
        d.rounded_rectangle([bar_x, bar_y, bar_x + fill_w, bar_y + 18], radius=5, fill=score_color(t["score"]))
        d.text((bar_x + bar_w + 16, y + 22), f"{t['score']:.1f} · {t['grade']}", font=font(24, bold=True), fill=TEXT)
        flags = ", ".join(t["flags"]) if t["flags"] else "no flags"
        d.text((bar_x, y + 54), f"risk {t['riskLevel']} · 7d {t['change7d'] * 100:+.1f}% · {flags}", font=font(16), fill=MUTED)
        y += 92

    footer = (
        f"Live market data via CoinGecko, fetched {data.get('fetchedAt', data['snapshotDate'])}. Scores are triage aids, not predictions."
        if live
        else "All tokens and numbers are fictional demo data. Scores are triage aids, not predictions."
    )
    d.text(
        (48, H - 44),
        footer,
        font=font(17),
        fill=MUTED,
    )
    img.save(OUT)
    print(f"Wrote {OUT} ({W}x{H})")


if __name__ == "__main__":
    main()
