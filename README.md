# u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/a39153610b-spec/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/a39153610b-spec/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most
BTC" bounty, $50 in USDC. It starts with 1 BTC of paper money and trades
ETH, SOL and RAY against BTC on 15-minute candles, scored on the BTC it
finishes with times one minus its worst drawdown.

## How it trades

See [STRATEGY.md](STRATEGY.md). In short: enter an asset only on a
confirmed uptrend (48-candle log return above +1.5%), buy 33% of total
holdings, hold through small pullbacks, and sell everything if total
holdings fall more than 3% below their peak. Backtested on the practice
window at a score of 1.0504 BTC (buy-and-hold: 1.0544; one-candle
momentum baseline: 0.6209), with far better downside protection on
reversed and inverted windows.

## Run it

The bot is one file, `main.ts`, with no imports — Node 22 runs it as it
is. It reads candle lines on stdin and writes one decision per line on
stdout:

```sh
node main.ts < candles.ndjson
```

Each input line is one JSON object,
`{"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`,
with prices in pBTC per whole unit; each answer is
`{"action":"hold"}`, `{"action":"buy","pct":N}` or
`{"action":"sell","pct":N}` (N a whole number 20–100).

---

<sub>Entered on [make.fun](https://make.fun/?ref=xmavrhs2&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
