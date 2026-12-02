# btc-race-24h-1800-v2

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Francis-G-Liu/btc-race-24h-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Francis-G-Liu/btc-race-24h-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A regime-riding cbBTC bot for the make.fun 24-hour race on 1-minute bars. A main lot buys trend pullbacks (EMA30 above EMA120, close pulled back under EMA30 with a recovery tick) and dip reversion (close 25+ bps under EMA30, deeper dips sized larger), entering in three tranches and riding trends up to 900 bars until the regime breaks (EMA gap under -6 bps or close 60 bps under EMA30), with armed trailing stops, staged partial profits and three-tranche winner exits; dip trades that turn into trends switch to the trend exit profile, and winning trades may pyramid on pullbacks. A smaller fast lot trades snap dips and EMA10/30 cross-ups. Two $100 pace lots keep the fill rate safely above the 20-trade guardrail over the 24-hour window: on dip signals they trade like small dip lots with a long trailing exit, otherwise they churn a few bars at a time, topping the trailing-240-bar fill count up to 14. Main-lot buys reserve cash so the pace lots can always enter, and pace lots are sold first when a main entry needs the cash. Sizing is an equity fraction capped near 14 bps of own price impact; drawdown brakes halve sizes at -5% and halt main entries at -9%. Indicator math is float64 in fixed order with BigInt money, no clock, network or randomness, so runs are byte-identical.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=weyfgvzj&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
