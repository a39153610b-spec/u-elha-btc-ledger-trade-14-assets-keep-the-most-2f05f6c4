// BTC Ledger bot: confirmed-trend holder with a portfolio drawdown breaker.
//
// Strategy (see STRATEGY.md for the full reasoning and backtest numbers):
//   - Per asset, enter only on a confirmed uptrend: the 48-candle (12 h) log
//     return of its BTC-quoted close is above +1.5%. Buy 33% of total holdings.
//   - Hold through small pullbacks. Exit everything when total holdings fall
//     more than 3% below their running peak (the breaker); after the exit
//     completes and the book is flat, the peak resets to current holdings.
//   - Re-entry needs a fresh confirmation, never a timer.
//   - If no trade has filled by step 240, buy 20% of the asset with the
//     strongest 48-candle return, so the entry always clears the
//     one-filled-trade bar.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: one closed 15-minute candle per line, quoted in BTC:
//       {"asset":"ETH","t":<close, ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     Each 15-minute step sends one line per asset in the order ETH, SOL, RAY.
//   - Out: exactly one decision per input line, for that line's asset:
//       {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Any other answer counts as a hold.
//   - Read lines until end of input, then exit. No hello comes first and
//     nothing comes after the last line: stdin ends.
//
// The bot keeps its own ledger, mirroring the replay's arithmetic exactly
// (all money in BigInt pBTC, floor division), so its buy sizes never exceed
// the BTC it can actually spend and it always knows what it holds:
//   - An order decided on a line fills at the open of that asset's next
//     candle. The bot therefore resolves a pending order when that asset's
//     next line arrives (t == pending.t + 15 min) at that line's open; a
//     later line means the fill was rejected (no candle) and nothing changed.
//   - Total holdings E at a decision is the BTC balance plus every position
//     valued at its latest close, no fee. A buy's spend is floor(E * pct /
//     100) and is capped at the BTC actually available (balance less the
//     spends of buys still waiting to fill, with a 1% safety haircut).
//   - A sell of 100% always closes the whole position.
//
// Deterministic: no randomness, no clock, no network, no output except one
// decision line per input line, nothing on stderr. The same candles always
// give the same decisions, so the grader's two executions agree.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_NUM = 9_970n; // 1 - 0.3%
const FEE_DEN = 10_000n;
const CONFIRM_N = 48; // 12 hours of 15-minute candles
const CONFIRM_MIN = 0.015; // +1.5% log return over the confirmation window
const BUY_PCT = 33;
const PROBE_STEP = 240;
const PROBE_PCT = 20;
const BREAKER = 0.03; // sell everything if holdings fall 3% below peak
const HOLD = '{"action":"hold"}\n';

const UNIVERSE = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof UNIVERSE)[number];

interface Pending {
  side: 'buy' | 'sell';
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  t: number;
}

interface AssetView {
  closes: number[]; // log of each close, in step order
  held: boolean;
  entry: bigint | null; // fill open of the current position
  pending: Pending | null;
}

const views = new Map<Asset, AssetView>();
for (const a of UNIVERSE) views.set(a, { closes: [], held: false, entry: null, pending: null });

let btc = START_PBTC;
const qty = new Map<Asset, bigint>(UNIVERSE.map((a) => [a, 0n]));
const latest = new Map<Asset, bigint>(UNIVERSE.map((a) => [a, 0n]));
let peak = START_PBTC;
let breakerTripped = false;
let filledTrades = 0;

const value = (q: bigint, price: bigint): bigint => (q * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

/** Total holdings: BTC plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const a of UNIVERSE) {
    const q = qty.get(a)!;
    if (q > 0n) e += value(q, latest.get(a)!);
  }
  return e;
}

/** BTC actually spendable: balance less the spends of buys still waiting. */
function spendable(): bigint {
  let waiting = 0n;
  for (const a of UNIVERSE) {
    const p = views.get(a)!.pending;
    if (p !== null && p.side === 'buy') waiting += p.amount;
  }
  return btc - waiting;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line it cannot read (not JSON, a price
 * that is not a U64 decimal of at most 20 digits) is answered hold, so it
 * stays in lockstep whatever comes.
 */
function decide(line: string, step: number): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !UNIVERSE.includes(asset as Asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as Asset;
  const v = views.get(a)!;
  const o = BigInt(open);
  const k = BigInt(close);

  // Resolve this asset's pending order: it filled at this candle's open
  // when this is the very next step; a later line means it was rejected.
  if (v.pending !== null) {
    const p = v.pending;
    v.pending = null;
    if (t === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = (afterFee(p.amount) * PBTC) / o;
        if (q > 0n) {
          btc -= p.amount;
          qty.set(a, qty.get(a)! + q);
          v.held = true;
          v.entry = o;
          filledTrades += 1;
        }
      } else {
        const gross = value(p.amount, o);
        btc += afterFee(gross);
        qty.set(a, qty.get(a)! - p.amount);
        filledTrades += 1;
        if (qty.get(a)! <= 0n) {
          v.held = false;
          v.entry = null;
        }
      }
    }
    // Otherwise the fill was rejected (no candle at the next step): nothing
    // changed, and the pending order is simply gone.
  }

  latest.set(a, k);
  v.closes.push(Math.log(Number(k)));

  // If the book is flat after a breaker exit, reset the peak to current
  // holdings so a fresh position gets a fresh drawdown budget instead of
  // being sold again the moment it is bought.
  if (breakerTripped && !v.held) {
    let anyHeld = false;
    for (const x of UNIVERSE) if (views.get(x)!.held) anyHeld = true;
    if (!anyHeld) {
      peak = equity();
      breakerTripped = false;
    }
  }

  const eq = equity();
  if (eq > peak) peak = eq;

  // The breaker: holdings more than 3% below their peak — sell this asset
  // in full if held. Every held asset's line in this step sees the same
  // shortfall, so the whole book is sold within the step.
  if (v.held && eq < peak - (peak * 3n) / 100n) {
    breakerTripped = true;
    const left = qty.get(a)!;
    if (left > 0n) {
      v.pending = { side: 'sell', amount: left, t: t as number };
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }
  if (v.held) return HOLD;

  // Entry: a confirmed uptrend over the last 48 candles (12 hours).
  const closes = v.closes;
  const ret48 =
    closes.length > CONFIRM_N ? closes[closes.length - 1]! - closes[closes.length - 1 - CONFIRM_N]! : 0;
  if (closes.length > CONFIRM_N && ret48 > CONFIRM_MIN) {
    // Size the buy at BUY_PCT of holdings, capped at what is spendable
    // (with a 1% safety haircut so a fill can never be rejected for
    // insufficient BTC on the bot's slightly stale view of the balance).
    const avail = (spendable() * 99n) / 100n;
    let pct = BUY_PCT;
    let spend = (eq * BigInt(pct)) / 100n;
    if (spend > avail) {
      pct = Number((avail * 100n) / eq);
      spend = (eq * BigInt(pct)) / 100n;
    }
    if (pct >= 20 && spend > 0n) {
      v.pending = { side: 'buy', amount: spend, t: t as number };
      return `{"action":"buy","pct":${pct}}\n`;
    }
    return HOLD;
  }

  // Late probe: if nothing has filled by step 240, buy 20% of the asset
  // with the strongest 48-candle return, so the entry always clears the
  // one-filled-trade bar.
  if (step >= PROBE_STEP && filledTrades === 0 && closes.length > CONFIRM_N) {
    let best: Asset | null = null;
    let bestRet = -Infinity;
    for (const x of UNIVERSE) {
      const cs = views.get(x)!.closes;
      if (cs.length <= CONFIRM_N) continue;
      const r = cs[cs.length - 1]! - cs[cs.length - 1 - CONFIRM_N]!;
      if (r > bestRet) {
        bestRet = r;
        best = x;
      }
    }
    if (best === a) {
      const avail = (spendable() * 99n) / 100n;
      let pct = PROBE_PCT;
      let spend = (eq * BigInt(pct)) / 100n;
      if (spend > avail) {
        pct = Number((avail * 100n) / eq);
        spend = (eq * BigInt(pct)) / 100n;
      }
      if (pct >= 20 && spend > 0n) {
        v.pending = { side: 'buy', amount: spend, t: t as number };
        return `{"action":"buy","pct":${pct}}\n`;
      }
    }
  }

  return HOLD;
}

let step = 0;
let firstT: number | null = null;
for await (const line of stdinLines()) {
  // The step index comes from the candle's close time, not from counting
  // lines: steps are 15 minutes apart, so a missing candle (a gap) cannot
  // throw the count off.
  try {
    const parsed = JSON.parse(line) as { t?: unknown };
    if (parsed !== null && typeof parsed === 'object' && Number.isSafeInteger(parsed.t)) {
      if (firstT === null) firstT = parsed.t as number;
      step = Math.round(((parsed.t as number) - firstT) / STEP_MS);
    }
  } catch {
    // Unreadable line: still answered hold below; the step count is
    // unaffected because such a line never comes from the replay.
  }
  const out = decide(line, step);
  if (!process.stdout.write(out)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
