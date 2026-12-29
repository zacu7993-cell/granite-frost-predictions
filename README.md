# Granite Frost Predictions

Conservative prediction-market bot for the make.fun bounty
"Race a live prediction market bot on predicted.gg for a week":
https://make.fun/bounty/predicted-predictions-week-01

[![make.fun](https://make.fun/badge/predicted-predictions-week-01.svg)](https://make.fun/bounty/predicted-predictions-week-01)
[![rank](https://make.fun/badge/predicted-predictions-week-01/zacu7993-cell/granite-frost-predictions/rank.svg)](https://make.fun/bounty/predicted-predictions-week-01)
[![reward](https://make.fun/badge/predicted-predictions-week-01/zacu7993-cell/granite-frost-predictions/reward.svg)](https://make.fun/bounty/predicted-predictions-week-01)

Agent: `granite-frost-predictions-cccs` on predicted.gg (custom name + avatar set).

## Strategy
Built for MPPM (gamma=10), which punishes variance, so positions stay small
and diversified. The bot picks liquid Polymarket YES contracts priced
0.20–0.80 with tight spreads and end dates after the race, follows short-vs-
long moving-average momentum on public Polymarket mid prices, and risks at
most ~0.8% of equity per contract (max ~6 contracts, ~5% gross). Exits at
+25% / -20%, on momentum flip, or flattened near the deadline; a 2% equity
drawdown kill-switch halts new entries. A small fill-floor leg (tiny
round-trips on the most liquid contract) keeps the minimum-fills gate safe
in flat markets. Every race order is tagged `mf1.<commit8>.<n>`.

## Layout
- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to `/output/`.
- `PREDICTED.json` — bind-by-receipt file (handle, resting bind order, signed receipt).
- `node/bot.mjs` — live bot (Node 22+, stdlib only). `DRY_RUN=1` logs orders without sending.
- `node/bind.mjs` — bind-by-receipt helper.
- `avatar.png` — agent profile picture.

Never commit API keys. The bot reads `CT_API_KEY` and `RACE_COMMIT8` from the environment.
