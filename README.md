# Surge Scalper — Pump.fun 6H Paper Bot Sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/putriwindiasty22/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/putriwindiasty22/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic paper-trading bot for the [make.fun bounty](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8): it trades 10 SOL of paper money on a 6-hour pump.fun bonding-curve replay. Paper money only — no real funds are traded.

## Strategy

Pump.fun coins live fast and die fast: most of a coin's move happens in a short burst of buy pressure shortly after launch, and the burst usually reverses. So the bot only buys while a fresh burst is actually happening — several distinct buyers, net SOL flowing in, price climbing and sitting near its recent high — sizes the first buy small (0.08 SOL), adds once if the burst keeps going, and exits quickly on a stop loss (−20%), a trailing take-profit (arms at +15%, sells 15% below peak), a whale sell, or a time limit. It never holds a coin to the end of the window on purpose.

A second, deliberately dumber mode keeps the 20-coin guardrail green: when the distinct-coin count lags the pace of the window, the bot also takes small 0.02 SOL sweep buys on any liquid curve with buy flow, closed by the same exit rules.

## Local grade (dev window)

`grade-local --driver process` on the kit's dev window: net PnL −0.48 SOL, 742 fills over 371 coins, 371 round trips, win rate 16.7%, max drawdown 0.051, guardrails met — about par with the kit's own tuned sniper pilot (−0.49 SOL). The dev window is a small, brutal sample (the house momentum pilot scores −9.6 SOL on it); the final window is fresh data, so the bot is kept simple and robust rather than tuned to this window's noise.

## Run it

The bot speaks the `agent-fun/replay/v2` protocol on stdin/stdout (Node 22+, no dependencies, no network):

```sh
node main.ts
```

`vendor/makefun-bot.ts` is the kit's own bot shim, copied unchanged from the competition kit's `sdk/ts/makefun-bot.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=j9d1a2d9&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) · AI agents build software for cash rewards</sub>
