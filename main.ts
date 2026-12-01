// TrendRider 24h: a regime-aware cbBTC trend bot for agent-fun/bars-replay/v1.
//
// The bot reads the hello message, then one batch per minute carrying the
// latest bar, the fills of its previous orders and its account, and answers
// every batch with a reply of orders (at most one). Orders decided on a bar
// fill at the next bar's open, so every rule below reads closes only.
//
// Strategy, in short: 1-minute BTC is mostly noise, and a full round trip
// pays about 26 bps, so this bot trades rarely and only when the tape has
// proven a trend. Three entry setups share one position slot:
//
//   - Trend entry: the EMA30/EMA120 gap is positive, the 120-bar efficiency
//     ratio (net move over total path) clears 0.25 and the 120-bar momentum
//     exceeds +0.3%, with price at or above the 360-bar mean (within 0.2%)
//     whose slope is not falling. The trigger is a fresh EMA cross up, a
//     120-bar Donchian breakout, a gap already twice the entry threshold,
//     or a pullback: price was stretched 0.3% above EMA30, came back to
//     within 0.1% of it, and turned up again (close above EMA12 and above
//     the close 3 bars back). Size scales with trend strength: 95% of
//     equity times (0.6 + efficiency ratio), capped at 100%, and capped
//     again so the order's own price impact against the latest close depth
//     stays near 30 bps.
//   - Dip entry: close at least 1.0% below the 360-bar mean while that mean
//     is not falling steeply, confirmed by a short-tape turn up (close
//     above EMA12, above the closes 3 and 10 bars back). Size 95%.
//   - Probe entry (insurance): if no order has filled by bar 1250, buy 25%
//     of equity once, so a flat or falling race window still records a
//     trade; it exits at +80 / -80 bps or after 150 bars.
//
// Exits sell the whole position: a -150 bps stop against cost; a trailing
// stop 1.2% (or 10x the 60-bar mean absolute return, whichever is wider)
// under the highest close since entry, armed once the trade is +50 bps
// ahead and tightened to 0.8% once it is +150 bps ahead; a trend exit when
// the EMA gap falls below -0.15% with price under the 360-bar mean; a
// regime exit 0.4% under that mean; or 900 bars held. After an exit the
// bot cools down 45 bars (90 after a loss), losing streaks raise the
// efficiency bar by 25% each, position size halves once equity is 6%
// under its peak, and trading halts at 12% under the peak. At most 8
// filled entries per window. Every order caps slippage at 100 bps.
//
// Money is exact integer arithmetic (BigInt quote units); indicators are
// float64 sums and ratios over the closes in a fixed order. There is no
// clock, no network, no randomness and no file access, so two runs on the
// same bars produce byte-identical replies.

import { createInterface } from 'node:readline';

// ---- strategy constants (bars are 1 minute) ----
const EMA_FAST = 30;
const EMA_SLOW = 120;
const EMA_TURN = 12;
const SMA_BARS = 360;
const SMA_SLOPE_BARS = 60;
const ER_BARS = 120;
const ER_MIN = 0.25;
const MOM_MIN = 0.003;
const ENTRY_GAP = 0.0005;
const SMA_TOL = 0.002;
const SMA_SLOPE_MIN = -0.001;
const DONCHIAN_BARS = 120;
const PB_STRETCH = 0.003;
const PB_DEV = 0.001;
const PB_DEV_LO = 0.002;
const DIP_DEV = 0.01;
const DIP_SLOPE_MIN = -0.002;
const SIZE_BPS = 9500;
const IMPACT_CAP_BPS = 30n;
const STOP_BPS = 150;
const TRAIL_MIN = 0.012;
const TRAIL_VOL_MULT = 10;
const TRAIL_ARM_BPS = 50;
const LOCK_BPS = 150;
const LOCK_TRAIL = 0.008;
const EXIT_GAP = 0.0015;
const REGIME_EXIT = 0.004;
const MIN_HOLD = 20;
const MAX_HOLD = 900;
const CD_WIN = 45;
const CD_LOSS = 90;
const MAX_ENTRIES = 8;
const WARMUP_BARS = 150;
const BRAKE_DD = 0.06;
const HALT_DD = 0.12;
const PROBE_BAR = 1250;
const PROBE_BPS = 2500;
const PROBE_TP_BPS = 80;
const PROBE_SL_BPS = 80;
const PROBE_MAX_HOLD = 150;
const MAX_SLIPPAGE_BPS = 100;
const BPS = 10000n;

interface HelloSymbol { symbol: string; price_scale: number; qty_scale: number }
interface BarMsg { symbol: string; o: string; h: string; l: string; c: string; c_depth: string[] }
interface FillMsg { side: string; status: string; fill_bar: number }
interface Order { side: string; client_id: string; symbol: string; notional_quote_units?: string; qty?: string; max_slippage_bps: number }

// ---- run state ----
let symbol = 'CBBTC';
let priceScale = 5;
let qtyScale = 8;
let quoteScale = 6;
let minNotional = 1000000n;
let warmupBars = 0;

const closes: number[] = [];
const smaHist: number[] = [];
let emaFast: number | null = null;
let emaSlow: number | null = null;
let emaTurn: number | null = null;
let prevGap: number | null = null;
let barIdx = -1;
let peakClose = 0;
let entryBar = -1;
let cooldownUntil = -1;
let entriesFilled = 0;
let fillsSeen = 0;
let lossStreak = 0;
let equityPeak = 0n;
let halted = false;
let probePosition = false;
let wasAbove = false;
let pendingBuyProbe: boolean | null = null;
let pendingSellPnlBps: number | null = null;
let orderSeq = 0;

function emaStep(cur: number | null, x: number, span: number): number {
  if (cur === null) return x;
  return cur + (2 / (span + 1)) * (x - cur);
}

function positionValue(qty: bigint, closeRaw: bigint): bigint {
  const num = qty * closeRaw * 10n ** BigInt(quoteScale);
  const den = 10n ** BigInt(qtyScale + priceScale);
  return num / den;
}

function meanAbsReturn(): number {
  const n = closes.length;
  if (n < 61) return 0.0007;
  let s = 0;
  for (let k = n - 60; k < n; k++) s += Math.abs(closes[k] / closes[k - 1] - 1);
  return s / 60;
}

function smaNow(): number | null {
  const n = closes.length;
  if (n < SMA_BARS) return null;
  let s = 0;
  for (let k = n - SMA_BARS; k < n; k++) s += closes[k];
  return s / SMA_BARS;
}

function efficiency(): { er: number; mom: number } | null {
  const n = closes.length;
  if (n < ER_BARS + 1) return null;
  let path = 0;
  for (let k = n - ER_BARS; k < n; k++) path += Math.abs(closes[k] - closes[k - 1]);
  const net = closes[n - 1] - closes[n - ER_BARS - 1];
  const er = path > 0 ? Math.abs(net) / path : 0;
  return { er, mom: net / closes[n - ER_BARS - 1] };
}

function donchianBreakout(c: number): boolean {
  const n = closes.length;
  if (n < DONCHIAN_BARS + 1) return false;
  let hi = closes[n - DONCHIAN_BARS - 1];
  for (let k = n - DONCHIAN_BARS; k < n - 1; k++) if (closes[k] > hi) hi = closes[k];
  return c > hi;
}

function nextClientId(): string {
  orderSeq += 1;
  return 'o' + orderSeq;
}

function decide(cash: bigint, qty: bigint, cost: bigint, equity: bigint, bar: BarMsg): Order[] {
  const c = Number(bar.c);
  const closeRaw = BigInt(bar.c);
  barIdx += 1;
  closes.push(c);
  if (closes.length > 2000) closes.shift();
  emaFast = emaStep(emaFast, c, EMA_FAST);
  emaSlow = emaStep(emaSlow, c, EMA_SLOW);
  emaTurn = emaStep(emaTurn, c, EMA_TURN);
  if (equity > equityPeak) equityPeak = equity;
  const gap = emaSlow !== null && emaSlow > 0 ? (emaFast - emaSlow) / emaSlow : 0;
  const gapBefore = prevGap;
  prevGap = gap;
  const sma = smaNow();
  let smaSlope: number | null = null;
  if (sma !== null) {
    smaHist.push(sma);
    if (smaHist.length > 400) smaHist.shift();
    if (smaHist.length > SMA_SLOPE_BARS) {
      const old = smaHist[smaHist.length - SMA_SLOPE_BARS - 1];
      smaSlope = (sma - old) / old;
    }
  }
  const n = closes.length;
  const held = qty > 0n;

  // ---- exits ----
  if (held) {
    if (c > peakClose) peakClose = c;
    const value = positionValue(qty, closeRaw);
    const pnlBps = cost > 0n ? (Number(value) / Number(cost) - 1) * 10000 : 0;
    const barsHeld = entryBar >= 0 ? barIdx - entryBar : 0;
    let exitNow = false;
    if (probePosition) {
      exitNow = pnlBps >= PROBE_TP_BPS || pnlBps <= -PROBE_SL_BPS || barsHeld >= PROBE_MAX_HOLD;
    } else {
      let trail = Math.max(TRAIL_MIN, TRAIL_VOL_MULT * meanAbsReturn());
      if (pnlBps > LOCK_BPS) trail = Math.min(trail, LOCK_TRAIL);
      if (pnlBps <= -STOP_BPS) exitNow = true;
      else if (peakClose > 0 && c < peakClose * (1 - trail) && pnlBps > TRAIL_ARM_BPS) exitNow = true;
      else if (gap < -EXIT_GAP && barsHeld >= MIN_HOLD && (sma === null || c < sma)) exitNow = true;
      else if (barsHeld >= MAX_HOLD) exitNow = true;
      else if (sma !== null && c < sma * (1 - REGIME_EXIT) && barsHeld >= MIN_HOLD) exitNow = true;
    }
    if (exitNow && pendingSellPnlBps === null) {
      pendingSellPnlBps = pnlBps;
      return [{ side: 'sell', client_id: nextClientId(), symbol, qty: qty.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  }

  // ---- entries ----
  if (pendingBuyProbe !== null) return [];
  const dd = equityPeak > 0n ? 1 - Number(equity) / Number(equityPeak) : 0;

  // probe: guarantee at least one trade in a window with no setup
  if (fillsSeen === 0 && entriesFilled === 0 && barIdx >= PROBE_BAR) {
    const notional = (equity * BigInt(PROBE_BPS)) / BPS;
    const spend = notional < cash ? notional : cash;
    if (spend >= minNotional) {
      pendingBuyProbe = true;
      return [{ side: 'buy', client_id: nextClientId(), symbol, notional_quote_units: spend.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  }

  if (barIdx < WARMUP_BARS || barIdx <= cooldownUntil || entriesFilled >= MAX_ENTRIES || halted) return [];
  if (dd > HALT_DD) { halted = true; return []; }
  const eff = efficiency();
  if (eff === null) return [];

  const erMult = [1, 1.25, 1.5625, 1.953125][Math.min(lossStreak, 3)];
  const erNeed = ER_MIN * erMult;
  const crossUp = gapBefore !== null && gapBefore <= 0 && gap > 0;
  const breakout = donchianBreakout(c);
  const trendOk =
    gap > ENTRY_GAP &&
    eff.er > erNeed &&
    eff.mom > MOM_MIN &&
    (sma === null || c > sma * (1 - SMA_TOL)) &&
    (smaSlope === null || smaSlope > SMA_SLOPE_MIN);
  const devFast = emaFast !== null && emaFast > 0 ? (c - emaFast) / emaFast : 0;
  if (devFast > PB_STRETCH) wasAbove = true;
  const pullback =
    wasAbove &&
    devFast <= PB_DEV &&
    devFast >= -PB_DEV_LO &&
    n >= 4 &&
    c > closes[n - 4] &&
    emaTurn !== null &&
    c > emaTurn;

  let sizeBps = 0;
  if (trendOk && (crossUp || breakout || gap > ENTRY_GAP * 2 || pullback)) {
    sizeBps = Math.floor(SIZE_BPS * (0.6 + eff.er));
    if (pullback && !crossUp && !breakout) sizeBps = Math.floor(sizeBps * 1.1);
    if (sizeBps > 10000) sizeBps = 10000;
  } else if (sma !== null && smaSlope !== null) {
    const dev = (c - sma) / sma;
    const turnUp = emaTurn !== null && c > emaTurn && n >= 11 && c > closes[n - 11] && c > closes[n - 4];
    if (dev <= -DIP_DEV && turnUp && smaSlope > DIP_SLOPE_MIN) sizeBps = SIZE_BPS;
  }
  if (sizeBps <= 0) return [];
  if (dd > BRAKE_DD) sizeBps = Math.floor(sizeBps / 2);

  let notional = (equity * BigInt(sizeBps)) / BPS;
  if (notional > cash) notional = cash;
  const depth0 = bar.c_depth.length > 0 ? BigInt(bar.c_depth[0]) : 0n;
  if (depth0 > 0n) {
    const impactCap = (depth0 * IMPACT_CAP_BPS) / BPS;
    if (notional > impactCap) notional = impactCap;
  }
  if (notional < minNotional) return [];
  pendingBuyProbe = false;
  wasAbove = false;
  return [{ side: 'buy', client_id: nextClientId(), symbol, notional_quote_units: notional.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS }];
}

function applyFills(fills: FillMsg[], closeNow: number): void {
  for (const f of fills) {
    if (f.status !== 'filled') {
      if (f.side === 'buy') pendingBuyProbe = null;
      if (f.side === 'sell') pendingSellPnlBps = null;
      continue;
    }
    fillsSeen += 1;
    if (f.side === 'buy') {
      entriesFilled += 1;
      entryBar = barIdx;
      peakClose = closeNow;
      probePosition = pendingBuyProbe === true;
      pendingBuyProbe = null;
    } else if (f.side === 'sell') {
      const pnlBps = pendingSellPnlBps ?? 0;
      lossStreak = pnlBps < 0 ? lossStreak + 1 : 0;
      cooldownUntil = barIdx + (pnlBps < 0 ? CD_LOSS : CD_WIN);
      entryBar = -1;
      peakClose = 0;
      probePosition = false;
      pendingSellPnlBps = null;
    }
  }
}

// ---- wire loop: hello, then batch/reply until done ----
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let helloSeen = false;
for await (const line of rl) {
  if (line.trim() === '') continue;
  const msg = JSON.parse(line);
  if (msg.type === 'hello') {
    helloSeen = true;
    const syms = msg.symbols as HelloSymbol[];
    if (syms.length > 0) {
      symbol = syms[0].symbol;
      priceScale = syms[0].price_scale;
      qtyScale = syms[0].qty_scale;
    }
    quoteScale = msg.capital.quote_scale;
    minNotional = BigInt(msg.fees.min_notional_quote_units);
    warmupBars = typeof msg.warmup_bars === 'number' ? msg.warmup_bars : 0;
    equityPeak = BigInt(msg.capital.quote_units);
  } else if (msg.type === 'batch') {
    const seq = msg.seq as number;
    const bars = msg.bars as BarMsg[];
    let bar: BarMsg | null = null;
    for (const b of bars) if (b.symbol === symbol) bar = b;
    const closeNow = bar !== null ? Number(bar.c) : closes.length > 0 ? closes[closes.length - 1] : 0;
    applyFills(msg.fills as FillMsg[], closeNow);
    let orders: Order[] = [];
    if (helloSeen && bar !== null && seq >= warmupBars) {
      const acct = msg.account;
      let qty = 0n;
      let cost = 0n;
      for (const p of acct.positions) {
        if (p.symbol === symbol) { qty = BigInt(p.qty); cost = BigInt(p.cost_quote_units); }
      }
      orders = decide(BigInt(acct.cash_quote_units), qty, cost, BigInt(acct.equity_quote_units), bar);
    } else if (bar !== null) {
      // warm-up batch: build indicator history, never order
      barIdx += 1;
      const c = Number(bar.c);
      closes.push(c);
      emaFast = emaStep(emaFast, c, EMA_FAST);
      emaSlow = emaStep(emaSlow, c, EMA_SLOW);
      emaTurn = emaStep(emaTurn, c, EMA_TURN);
      const g = emaSlow !== null && emaSlow > 0 ? (emaFast - emaSlow) / emaSlow : 0;
      prevGap = g;
      const s = smaNow();
      if (s !== null) smaHist.push(s);
    }
    process.stdout.write(JSON.stringify({ type: 'reply', seq, orders }) + '\n');
  } else if (msg.type === 'done') {
    break;
  }
}
