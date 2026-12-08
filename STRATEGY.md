# Strategy: confirmed-trend holder with a portfolio drawdown breaker

## How the bot decides

The bot trades ETH, SOL and RAY against BTC on 15-minute candles, starting
with 1 BTC of paper money. It answers one decision per candle line, for that
line's asset only.

**Entry — confirmed uptrend only.** For each asset it keeps the log of its
BTC-quoted closes. It buys only when the 48-candle (12-hour) log return of
that asset's close is above +1.5%. The buy is 33% of total holdings, capped
at the BTC actually spendable (balance less the spends of buys still waiting
to fill, with a 1% safety haircut), and never below the 20% minimum trade
size. It never buys an asset it already holds.

**Holding — through small pullbacks.** Once in, it holds. It does not react
to single candles: the one-candle momentum baseline in the kit scores 0.62
on the practice window (440 trades, fees eat it alive), so chasing every
candle is a losing game here.

**Exit — the portfolio drawdown breaker.** The bot tracks total holdings
(BTC plus every position at its latest close) against their running peak.
If holdings fall more than 3% below the peak, it sells every held asset in
full (100%) on its next line. After the exit completes and the book is flat,
the peak resets to current holdings, so a fresh position gets a fresh
drawdown budget instead of being sold again the moment it is bought.

**Re-entry — fresh confirmation only.** After an exit, an asset may be
bought again only when its 48-candle return is again above +1.5%. There is
no timer-based re-entry: re-buying on a clock into a persistent downtrend
is what turns a 3% loss into a 10%+ loss in backtests.

**Late probe — the eligibility bar.** An entry needs at least one filled
trade of its own. If nothing has filled by step 240, the bot buys 20% of
the asset with the strongest 48-candle return, so the entry always clears
that bar.

## Why this shape

The practice window (Dec 1–4, 2026, 288 steps) is a steady alt/BTC
uptrend: ETH/BTC +9.5%, SOL/BTC +7.1%, RAY/BTC +9.9% from first to last
close, with shallow pullbacks. Buy-and-hold of all three scores 1.054
(final 1.081 BTC, worst drawdown 2.45%). The final window (Dec 11–14) is
recorded after entries close, so it is a different regime — it could be
another uptrend, flat, or a reversal. The strategy is therefore built to
capture most of a buy-and-hold uptrend while capping the loss if the
regime flips:

- In an uptrend it behaves almost like buy-and-hold (it enters 12 hours
  in, which in the practice window actually helps: the first half of the
  window is flat-to-down, and waiting avoids it).
- In a downtrend the confirmation step means it often never enters at all,
  and the breaker caps the loss near 3% when it does enter on a bounce.

## Backtests (exact replay of the house ledger, BigInt arithmetic)

| Window | This bot | Buy-and-hold | 1-candle momentum |
|---|---|---|---|
| Practice, full (Dec 1–4) | **1.0504** (final 1.071, DD 2.46%*) | 1.0544 | 0.6209 |
| Practice, first half | 0.9899 | 0.9750 | — |
| Practice, second half | 1.0449 | 1.0534 | — |
| Time-reversed practice | 0.9740 | 0.8216 | — |
| Inverted practice (alts fall vs BTC) | 0.9403 | 0.8231 | — |

Scores are final BTC × (1 − worst drawdown), in BTC. \*The full-window
drawdown of this bot is 2.46% because the breaker never fires on the
practice window — the strategy rides the uptrend like buy-and-hold, minus
the 12-hour confirmation lag. The breaker and the confirmation are what
buy the downside protection in the reversed/inverted windows.

Alternatives tested and rejected: fast/slow EMA crossovers (score ~0.95–
0.97, shaken out by pullbacks); 24-candle confirmation (reversed-window
score 0.76, 104 trades — far too twitchy); exit on trend reversal instead
of the breaker (full-window score 1.027, exits too early); re-entry on a
timer after a breaker exit (repeated 3% losses in a persistent downtrend).

## Ledger tracking

The bot mirrors the replay's arithmetic exactly (BigInt pBTC, floor
division). It tracks its BTC balance, each position's quantity, each
asset's latest close, and each pending order. An order fills at the open
of its asset's next candle, so a pending order is resolved when that
asset's next line arrives at exactly t + 15 minutes; a later line means
the fill was rejected and nothing changed. Buy sizes are capped at
spendable BTC so a buy can never be rejected for insufficient funds.

## Determinism and limits

No randomness, no clock, no network, no stderr output, one decision line
per input line, hold on any unreadable line, exit on end of input. The
same candles always give the same decisions, so the grader's two
executions agree. It runs in a single Node file with no imports.
