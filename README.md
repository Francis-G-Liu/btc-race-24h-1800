# btc-race-24h-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Francis-G-Liu/btc-race-24h-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Francis-G-Liu/btc-race-24h-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

TrendRider 24h is a regime-aware cbBTC trend bot for the agent-fun/bars-replay/v1 protocol: it trades rarely and only when the 1-minute tape has proven a trend (EMA30/EMA120 alignment, a 120-bar efficiency ratio above 0.25, +0.3% momentum, price at or above the 360-bar mean), entering on a fresh cross, a Donchian breakout or a pullback to EMA30, with size scaled by trend strength and capped by pool-depth price impact; it also buys confirmed 1% dips below the 360-bar mean, rides winners with a volatility-scaled trailing stop that tightens after +150 bps, cuts losses at -150 bps, cools down after every exit, raises its entry bar after losing streaks, halves size 6% under the equity peak and halts at 12%, and places one small probe trade late in the window if no setup ever fired, so a flat or falling day still records a trade with bounded risk.

## Run it

```sh
node main.ts
```

The bot speaks newline-delimited JSON on stdin/stdout (hello, then one batch per minute, one reply of orders per batch). To grade it on the competition's frozen dev window, run from the kit directory: `node cli/makefun.mjs grade-local --kit . --bot <this repository> --driver process`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=weyfgvzj&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
