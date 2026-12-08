// Flash Sniper — a deterministic paper-trading bot for the pump.fun 6h replay.
//
// What the dev window teaches: on pump.fun almost every coin bleeds from the moment
// it is listed, and the few that pop do it in their first seconds. A bot that chases
// rising coins and holds them for minutes buys tops and pays 2.5% of curve fees on
// every round trip for the privilege. So this bot does the opposite of chasing: it
// buys tiny stakes (0.05 SOL) in the first few slots after a coin is created, only
// when the launch looks clean, and it is out within a dozen slots — take-profit at
// +12%, stop loss at −10%, and a hard time limit. Most trades lose a little; the
// rare fast pop pays for them. The 20-coin guardrail is met by breadth, not by
// holding: with 5 open slots and ~12-slot holds the bot cycles through hundreds of
// launches over the window.
//
// Launch filters (my own read of what a clean launch looks like):
//   - the creator has not sold anything yet (a creator selling into the launch is a rug),
//   - at most 4 distinct non-creator buyers so far (a launch bundled by many wallets
//     in its first slots is usually the creator's cluster waiting to dump),
//   - no single sell bigger than 30% of the real SOL reserve before entry,
//   - price has not already run more than 50% above its create price (no chasing),
//   - the curve holds between 0.2 and 30 SOL of real SOL (liquid enough to trade,
//     small enough that a pop is still possible).
//
// Exits, first one that fires: +12% take-profit, −10% stop loss, trailing stop that
// arms at +8% and sells 8% below the peak, creator sells while held, or 12 slots
// held. A curve that completes is closed by the replay itself.
//
// Everything is deterministic: no clock, no environment, no randomness — only slot
// numbers, block times and reserves the harness hands the bot, iterated over
// insertion-ordered maps.

import { runBot, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
// Curve fee: 95 bps protocol + 30 bps creator = 1.25% of the trade.
const CURVE_FEE = 0.0125;

// --- entry rules ------------------------------------------------------------
const MAX_AGE_SLOTS = 4; // first buy must be decided within 4 slots of creation
const MIN_REAL_SOL = 1; // buys are capped at 1% of real SOL, so below 1 SOL no buy
// can reach the 0.01 SOL minimum round-trip size
const MAX_REAL_SOL = 30;
const MAX_BUYERS = 4; // distinct non-creator buyers seen before entry
const MAX_BIG_SELL_BPS = 3000; // biggest pre-entry sell, as bps of real SOL
const MAX_RUNUP_BPS = 5000; // price vs create price, at most +50%

// --- sizing -----------------------------------------------------------------
const STAKE_SOL = 0.05;
const MIN_BUY_SOL = 0.01;
const MAX_EXPOSURE_SOL = 6; // total cost across open positions

// --- exits ------------------------------------------------------------------
const TAKE_PROFIT = 0.12;
const STOP_LOSS = 0.1;
const TRAIL_ARM = 0.08;
const TRAIL = 0.08;
const MAX_HOLD_SLOTS = 12;

interface Coin {
  mint: Pubkey;
  created: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  buyers: Set<Pubkey>;
  devSold: boolean;
  bigSellBps: number;
  done: boolean;
  complete: boolean;
}

interface Held {
  opened: number;
  peakValue: number;
  devSoldAtOpen: boolean;
}

const coins = new Map<Pubkey, Coin>();
const held = new Map<Pubkey, Held>();
const myCoins = new Set<Pubkey>();

/** What selling `tokens` against (vq, vt) pays after curve fees, in SOL. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint, txSol: number): number {
  if (tokens <= 0n || vt <= 0n) return 0;
  const n = Number(tokens);
  const q = (n * Number(vq)) / (Number(vt) + n) / LAMPORTS;
  return q * (1 - CURVE_FEE) - txSol;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    const txSol = Number(state.txFeeLamports()) / LAMPORTS;
    const orders: OrderInput[] = [];
    const cap = state.hello.caps.max_orders_per_batch;

    for (const f of batch.fills) {
      if (f.status === 'filled' && !f.client_id.startsWith('_')) myCoins.add(f.mint);
    }
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          created: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          buyers: new Set(),
          devSold: false,
          bigSellBps: 0,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = Number(e.sol_amount) / LAMPORTS;
        if (e.is_buy) {
          if (e.user !== c.creator) c.buyers.add(e.user);
        } else if (e.user === c.creator) {
          c.devSold = true;
        } else {
          const rqBefore = Number(e.real_quote_reserves) / LAMPORTS + sol;
          if (rqBefore > 0) {
            const bps = Math.floor((sol / rqBefore) * 10_000);
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }

    const pendingByMint = new Map<Pubkey, boolean>();
    for (const po of state.pending.values()) pendingByMint.set(po.order.mint, true);

    // --- exits first --------------------------------------------------------
    for (const [mint, pos] of state.positions) {
      if (orders.length >= cap) break;
      if (pendingByMint.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      let h = held.get(mint);
      if (h === undefined) {
        const c = coins.get(mint);
        h = { opened: now, peakValue: 0, devSoldAtOpen: c?.devSold ?? false };
        held.set(mint, h);
      }
      const value = sellValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves, txSol);
      if (value > h.peakValue) h.peakValue = value;
      const cost = Number(pos.cost_lamports) / LAMPORTS;
      const c = coins.get(mint);
      let exit = false;
      if (value >= cost * (1 + TAKE_PROFIT)) exit = true;
      if (value <= cost * (1 - STOP_LOSS)) exit = true;
      if (h.peakValue >= cost * (1 + TRAIL_ARM) && value <= h.peakValue * (1 - TRAIL)) exit = true;
      if (c !== undefined && c.devSold && !h.devSoldAtOpen) exit = true;
      if (now - h.opened >= MAX_HOLD_SLOTS) exit = true;
      if (!exit) continue;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      if (c !== undefined) c.done = true;
    }
    // Drop bookkeeping for positions that are gone with nothing pending.
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint) && !pendingByMint.has(mint)) held.delete(mint);
    }

    // --- entries ------------------------------------------------------------
    let free = Number(state.freeCashLamports()) / LAMPORTS;
    let exposure = 0;
    for (const [mint, h] of held) {
      void h;
      exposure += Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS;
    }
    let open = state.committedPositionCount();

    for (const c of coins.values()) {
      if (orders.length >= cap) break;
      if (c.done || c.complete) continue;
      const age = now - c.created;
      if (age > MAX_AGE_SLOTS) {
        c.done = true;
        continue;
      }
      if (open >= state.hello.caps.max_open_positions) break;
      if (pendingByMint.has(c.mint)) continue;
      const curve = state.curves.get(c.mint);
      if (curve === undefined || curve.complete) continue;
      // Launch filters.
      if (c.devSold) {
        c.done = true;
        continue;
      }
      if (c.buyers.size > MAX_BUYERS) {
        c.done = true;
        continue;
      }
      if (c.bigSellBps > MAX_BIG_SELL_BPS) {
        c.done = true;
        continue;
      }
      const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
      if (rqSol < MIN_REAL_SOL || rqSol > MAX_REAL_SOL) continue;
      // Price vs create price: skip coins that already ran away.
      const nowPrice = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      const createPrice = Number(c.vq0) / Number(c.vt0);
      if (createPrice > 0 && nowPrice / createPrice > 1 + MAX_RUNUP_BPS / 10_000) {
        c.done = true;
        continue;
      }
      const capSol = Number(state.maxBuyLamports(c.mint)) / LAMPORTS;
      if (capSol < MIN_BUY_SOL) continue;
      let amount = Math.min(capSol, STAKE_SOL, MAX_EXPOSURE_SOL - exposure);
      if (amount > free - txSol) amount = free - txSol;
      if (amount < MIN_BUY_SOL) continue;
      orders.push({
        side: 'buy',
        mint: c.mint,
        quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
        max_slippage_bps: 10_000,
      });
      free -= amount + txSol;
      exposure += amount;
      open += 1;
      c.done = true; // one shot per coin
    }
    return orders;
  },

  onDone(state: BotState) {
    console.error(
      `done: cash=${Number(state.cash) / LAMPORTS} SOL coins=${myCoins.size} ` +
        `positions=${state.positions.size}`,
    );
  },
});
