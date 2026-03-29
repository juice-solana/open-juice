# Open Juice

Tools and documentation for the Juice Market Making API.

**Base URL:** `https://api.juiceeverything.com`

---

## Table of Contents

- [Getting Started](#getting-started)
- [Authentication](#authentication)
- [API Reference](#api-reference)
  - [List Wallets](#list-wallets)
  - [Create Wallet](#create-wallet)
  - [Edit Wallet](#edit-wallet)
  - [Get Balances](#get-balances)
  - [Get PNL](#get-pnl)
  - [Sell All](#sell-all)
  - [Place Buy](#place-buy)
  - [Get Mint Details](#get-mint-details)
  - [Get Scouting Report](#get-scouting-report)
  - [Withdraw to Privy Wallet](#withdraw-to-privy-wallet)
- [Rate Limits](#rate-limits)
- [Strategy and Deactivation Notes](#strategy-and-deactivation-notes)
- [Auto-Trader Script](#auto-trader-script)
  - [Quick Start](#quick-start)
  - [Configuration](#configuration)
  - [How It Works](#how-it-works)
  - [Stop-Loss & Take-Profit Strategy](#stop-loss--take-profit-strategy)
  - [Custom Scouting Report](#custom-scouting-report)
  - [State File](#state-file)
  - [Tips](#tips)
- [Custom Scouts](#custom-scouts)
  - [BirdEye Scanner](#birdeye-scanner)
  - [Signal Overlay Scout (Generic)](#signal-overlay-scout-generic)
  - [How Scoring Works](#how-scoring-works)
  - [Customizing the Scanner](#customizing-the-scanner)
  - [Writing Your Own Scout](#writing-your-own-scout)

---

## Getting Started

1. Generate an API key at [juiceeverything.com](https://juiceeverything.com) (costs 100 USDC, valid 30 days)
2. Clone this repo:
   ```bash
   git clone https://github.com/juice-solana/open-juice.git
   cd open-juice
   ```
3. Run the auto-trader:
   ```bash
   node examples/auto-trader.js YOUR_API_KEY --dry-run --once
   ```

No `npm install` needed — the script uses only built-in Node.js modules.

**Requirements:** Node.js 18+

---

## Authentication

All API endpoints require an `X-API-Key` header:

```
X-API-Key: your-api-key-here
```

API keys are 96-character hex strings. They expire after 30 days. You can generate and manage keys through the Juice web app or the key management endpoints (JWT-authenticated).

---

## API Reference

All endpoints are prefixed with `/api/mm-api`.

### List Wallets

```
GET /api/mm-api/tokens
```

Returns all of your non-archived MM wallets.

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "65f1a2b3c4d5e6f7a8b9c0d1",
      "publicKey": "7xKQ...",
      "mint": "2LzL...pump",
      "symbol": "EXAMPLE",
      "name": "Token",
      "isActive": true,
      "deactivatedAt": null,
      "deactivationReason": null,
      "deactivationPrice": null,
      "strategyId": "default",
      "stopLossPrice": 0.0008,
      "takeProfitPrice": 0.002,
      "tpOnly": false,
      "accumulation": false,
      "lowSpeed": false,
      "createdAt": "2026-02-21T08:00:00.000Z"
    }
  ]
}
```

**Deactivation reasons** (set by the MM bot when it stops a wallet):
- `stop-loss` — price hit the stop-loss level
- `take-profit` — price hit the take-profit level
- `portfolio-take-profit` — portfolio-level TP triggered
- `portfolio-stop-loss` — portfolio-level SL triggered
- `profit-lock` — profit lock mechanism triggered

---

### Create Wallet

```
POST /api/mm-api/tokens
```

Creates a new MM wallet with a server-generated Solana keypair. The private key is returned **once** — save it immediately.

**Request body:**
```json
{
  "mint": "2LzL...pump",
  "strategyId": "default"
}
```

Both fields are optional. If `mint` is omitted, the wallet starts without a token assigned.

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "65f1a2b3c4d5e6f7a8b9c0d1",
    "publicKey": "7xKQ...",
    "privateKey": "4vJ9...",
    "mint": "2LzL...pump",
    "strategyId": "default",
    "symbol": "HODL",
    "name": "HODL Token",
    "logoURI": "https://...",
    "isActive": true
  },
  "message": "MM token created. Save your private key — it will not be shown again."
}
```

**Limits:** Maximum 25 active (non-archived) wallets per account.

---

### Edit Wallet

```
PUT /api/mm-api/tokens/:id
```

Updates a wallet's settings. This is how you assign a token, start/stop market making, and set stop-loss/take-profit.

**Request body (all fields optional):**
```json
{
  "mint": "2LzL...pump",
  "isActive": true,
  "stopLossPrice": 0.0008,
  "takeProfitPrice": 0.002,
  "tpOnly": false,
  "accumulation": false,
  "lowSpeed": false,
  "strategyId": "default",
  "placeBuy": false
}
```

| Field | Type | Description |
|-------|------|-------------|
| `mint` | string | Solana mint address to trade. Changing the mint archives previous trade history. |
| `isActive` | boolean | `true` starts market making, `false` stops it |
| `stopLossPrice` | number | Sell everything if price drops to this level |
| `takeProfitPrice` | number | Sell everything if price rises to this level |
| `tpOnly` | boolean | Take-profit only mode — the bot only sells, never buys |
| `accumulation` | boolean | Accumulation mode — the bot only buys, never sells |
| `lowSpeed` | boolean | Uses larger swing ranges for slower, wider trading |
| `strategyId` | string | Trading strategy ID (must exist in the strategy collection) |
| `placeBuy` | boolean | Immediately swap 10% of wallet SOL into the target token (capped by market cap tier) |

**`placeBuy` details:**

When `true`, the API swaps 10% of the wallet's SOL balance into the assigned token via Jupiter. The buy size is capped by market cap to prevent oversized buys on low-liquidity tokens:

| Market Cap | Max Buy (SOL) |
|-----------|---------------|
| < $100K | 0.3 |
| $100K–$500K | 1.5 |
| $500K–$1M | 3 |
| $1M–$5M | 5 |
| $5M–$20M | 10 |
| $20M–$50M | 50 |
| > $50M | 100 |

The wallet must have a mint assigned and at least 0.02 SOL (gas reserve). If the buy fails, the token update still succeeds — the `buy` object in the response indicates what happened.

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "65f1a2b3c4d5e6f7a8b9c0d1",
    "publicKey": "7xKQ...",
    "mint": "2LzL...pump",
    "strategyId": "default",
    "isActive": true,
    "stopLossPrice": 0.0008,
    "takeProfitPrice": 0.002,
    "tpOnly": false,
    "accumulation": false,
    "lowSpeed": false,
    "deactivatedAt": null,
    "deactivationReason": null,
    "deactivationPrice": null
  },
  "message": "Token updated successfully"
}
```

**Response with `placeBuy: true`:**
```json
{
  "success": true,
  "data": {
    "id": "65f1a2b3c4d5e6f7a8b9c0d1",
    "publicKey": "7xKQ...",
    "mint": "2LzL...pump",
    "isActive": true,
    "stopLossPrice": 0.0008,
    "takeProfitPrice": 0.002
  },
  "buy": {
    "executed": true,
    "solSpent": 0.15,
    "txSignature": "3xY7...",
    "solscanUrl": "https://solscan.io/tx/3xY7...",
    "maxBuySOL": 1.5,
    "marketCap": 350000
  },
  "message": "Token updated successfully. Initial buy executed."
}
```

---

### Get Balances

```
GET /api/mm-api/tokens/:id/balances
```

Returns the on-chain SOL and token balances for a wallet.

**Response:**
```json
{
  "success": true,
  "data": {
    "mmTokenId": "65f1a2b3c4d5e6f7a8b9c0d1",
    "publicKey": "7xKQ...",
    "mint": "2LzL...pump",
    "solBalance": 1.234,
    "tokenBalances": [
      {
        "mint": "2LzL...pump",
        "balance": 150000.5,
        "decimals": 9
      }
    ]
  }
}
```

---

### Get PNL

```
GET /api/mm-api/tokens/:id/pnl
```

Fetches profit and loss data for a wallet from BirdEye. Includes realized gains from completed trades and unrealized gains from tokens still held.

**Response:**
```json
{
  "success": true,
  "data": {
    "mmTokenId": "65f1a2b3c4d5e6f7a8b9c0d1",
    "mint": "2LzL...pump",
    "symbol": "HODL",
    "walletAddress": "7xKQ...",
    "trades": {
      "total": 24,
      "buys": 15,
      "sells": 9
    },
    "quantity": {
      "totalBought": 500000,
      "totalSold": 200000,
      "holding": 300000
    },
    "cashflow": {
      "totalInvestedUsd": 450.00,
      "totalSoldUsd": 320.00,
      "currentValueUsd": 480.00,
      "costOfQuantitySoldUsd": 180.00
    },
    "pnl": {
      "realizedUsd": 140.00,
      "realizedPercent": 77.78,
      "unrealizedUsd": 30.00,
      "unrealizedPercent": 6.67,
      "totalUsd": 170.00,
      "totalPercent": 37.78,
      "avgProfitPerTradeUsd": 7.08
    },
    "pricing": {
      "currentPrice": 0.0016,
      "avgBuyCost": 0.0009,
      "avgSellCost": 0.0016
    },
    "source": "birdeye",
    "fetchedAt": "2026-02-21T12:00:00.000Z"
  }
}
```

The key field for profit tracking is `pnl.totalUsd` — this is the combined realized + unrealized profit in USD.

---

### Sell All

```
POST /api/mm-api/tokens/:id/sell-all
```

Sells the entire token balance via Jupiter swap. This executes a real on-chain transaction.

**Request body:**
```json
{
  "outputMint": "SOL"
}
```

`outputMint` must be `"SOL"` or `"USDC"`.

**Response:**
```json
{
  "success": true,
  "data": {
    "mmTokenId": "65f1a2b3c4d5e6f7a8b9c0d1",
    "inputMint": "2LzL...pump",
    "outputMint": "So11111111111111111111111111111111111111112",
    "outputChoice": "SOL",
    "amountSold": 300000.5,
    "txSignature": "5KtP...",
    "solscanUrl": "https://solscan.io/tx/5KtP..."
  },
  "message": "Successfully sold all HODL to SOL"
}
```

**Note:** If selling to USDC, the wallet needs at least 0.01 SOL for transaction fees.

---

### Place Buy

```
POST /api/mm-api/tokens/:id/buy
```

Executes an immediate buy of a specified SOL amount into the wallet's assigned token via Jupiter swap. This is a real on-chain transaction.

**Request body:**
```json
{
  "solAmount": 2.5
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `solAmount` | number | Yes | Amount of SOL to spend on the buy. Must be a positive number. |

The actual buy amount is capped by both the wallet's available SOL balance (minus 0.02 SOL gas reserve) and the market cap tier limit — whichever is lower.

**Market cap tiers:**

| Market Cap | Max Buy (SOL) |
|-----------|---------------|
| < $100K | 0.9 |
| $100K–$500K | 4.5 |
| $500K–$1M | 9 |
| $1M–$5M | 15 |
| $5M–$20M | 30 |
| $20M–$50M | 150 |
| > $50M | 300 |

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "64f1a2b3c4d5e6f7a8b9c0d1",
    "publicKey": "Abc123...",
    "mint": "TokenMintAddress..."
  },
  "buy": {
    "executed": true,
    "solSpent": 2.5,
    "txSignature": "3xY7...",
    "solscanUrl": "https://solscan.io/tx/3xY7...",
    "maxBuySOL": 15,
    "marketCap": 3500000
  },
  "message": "Buy executed: 2.500000 SOL → PUNCH"
}
```

**Error responses:**

| Status | Condition |
|--------|-----------|
| 400 | `solAmount` missing, not a number, or not positive |
| 400 | No mint assigned to the wallet |
| 400 | Insufficient SOL balance (< 0.02 SOL for gas) |
| 400 | Buy amount too small (< 1000 lamports after caps) |
| 404 | Token not found or not owned by the authenticated user |
| 500 | Wallet decryption failure or swap execution error |

**Error response shape:**
```json
{
  "success": false,
  "buy": { "executed": false, "reason": "Error message" },
  "message": "Buy failed"
}
```

**Note:** The wallet must have a mint assigned before calling this endpoint. Rate limit: 5 requests per 5 minutes (transaction tier).

---

### Get Mint Details

```
GET /api/mm-api/mints/:mint
```

Returns platform-wide data for a token — how many wallets are trading it, total positions, liquidity, and an overcrowding score.

**Response:**
```json
{
  "success": true,
  "data": {
    "mint": "2LzL...pump",
    "wallets": 3,
    "totalSolBalance": 4.5,
    "totalSolValueUsd": 675.00,
    "totalTokenBalance": 1500000,
    "totalTokenValueUsd": 2400.00,
    "totalPositionUsd": 3075.00,
    "tokenPrice": 0.0016,
    "solPrice": 150.00,
    "liquidity": 220000,
    "marketCap": 1800000,
    "volume24h": 520000,
    "positionToLiquidity": 0.014,
    "walletMultiplier": 1.2,
    "overcrowdingLevel": 0.12
  }
}
```

**Overcrowding level** (0 to 1) measures how saturated a pool is with MM wallets:

| Level | Pool Saturation | Meaning |
|-------|-----------------|---------|
| 0.00 - 0.10 | ~1% | Plenty of room |
| 0.10 - 0.35 | 1-5% | Moderate activity |
| 0.35 - 0.55 | 5-10% | Getting crowded |
| 0.55+ | 10%+ | Heavily saturated |

---

### Get Scouting Report

```
GET /api/mm-api/scouting-report
```

> **Note:** This endpoint is only available to API users inside the Juice Terminal. Scouting reports are powered by STUDIO decentralized agents.

Returns the most recent volume scanner report, if one exists within the last 10 minutes. The scouting report contains tokens that have been analyzed and scored for market-making viability.

**Response (200):**
```json
{
  "success": true,
  "data": {
    "tokens": [
      {
        "mint": "2LzL...pump",
        "symbol": "EXAMPLE",
        "name": "Token",
        "logoURI": "https://...",
        "decimals": 9,
        "price": 0.001234,
        "marketCap": 1800000,
        "liquidity": 221000,
        "holder": 4500,
        "volume1hUsd": 89000,
        "volume1hChangePercent": 45.2,
        "volume24hUsd": 520000,
        "volume24hChangePercent": 12.8,
        "priceChange1hPercent": 8.3,
        "priceChange24hPercent": 22.1,
        "trade1hCount": 340,
        "trade24hCount": 2100,
        "score": 78,
        "maxScore": 100,
        "grade": "B",
        "priceAction": {
          "score": 32,
          "maxScore": 40,
          "trend": "strong_up",
          "trendChangePct": 14.2,
          "volatility": "moderate",
          "avgATRPercent": 3.8,
          "volumeTrend": "consistent",
          "summary": "strong_up trend (+14.2%), moderate volatility (3.8% ATR), consistent volume"
        },
        "security": {
          "score": 18,
          "maxScore": 20,
          "flags": [],
          "summary": "No security concerns detected"
        },
        "liquidityAnalysis": {
          "score": 28,
          "maxScore": 40,
          "liquidityUsd": 221000,
          "marketCapUsd": 1800000,
          "volume24hUsd": 520000,
          "liquidityToMcapRatio": 0.1228,
          "summary": "Liquidity: $221,000, MCap: $1,800,000, 24h Vol: $520,000"
        },
        "momentumSignal": 6
      }
    ],
    "tokenCount": 8,
    "scannedAt": "2026-02-21T08:11:03.689Z"
  }
}
```

**Response (404):** No fresh report available.
```json
{
  "success": false,
  "message": "No scouting report found within the last 10 minutes"
}
```

Only tokens graded B (score 70-89) or A (score 90+) appear in the report. Tokens are pre-filtered for pump.fun graduated tokens and rug detection.

**Scoring breakdown (100 points):**

| Category | Max Points | What It Measures |
|----------|-----------|------------------|
| Price Action | 40 | Trend direction (14), volatility (13), volume consistency (13) |
| Security | 20 | Freeze authority, transfer fees, holder concentration, owner % |
| Liquidity | 40 | Pool depth (20), liquidity-to-mcap ratio (10), 24h volume health (10) |

---

### Withdraw to Privy Wallet

```
POST /api/mm-api/tokens/:id/withdraw-to-privy
```

Withdraws SOL from an MM wallet to the authenticated user's Privy embedded wallet.

**Request body:**
```json
{
  "amount": 0.5
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `amount` | number | Yes | Amount of SOL to withdraw |

**Notes:**
- Backend resolves the destination Privy wallet automatically
- Keep at least 0.01 SOL in the MM wallet for fees
- Response includes `txSignature` and `solscanUrl`

---

## Rate Limits

| Tier | Applies To | Limit |
|------|-----------|-------|
| Tier 1 (Read) | All GET endpoints | 60 requests / 5 minutes |
| Tier 2 (Write) | POST, PUT endpoints | 20 requests / 5 minutes |
| Tier 3 (Transaction) | sell-all, buy, withdraw-to-privy | 5 requests / 5 minutes |

Rate limits are per API key. When exceeded, the API returns `429 Too Many Requests`.

---

## Strategy and Deactivation Notes

`strategyId` currently supports:
- `default` — standard MM behavior with optional wallet-level stop-loss and take-profit
- `agent` — includes additional portfolio-level protections and profit-lock behavior

When the engine deactivates a wallet, `deactivationReason` can include:
- `stop-loss`
- `take-profit`
- `portfolio-take-profit`
- `portfolio-stop-loss`
- `profit-lock`

Use `GET /api/mm-api/tokens` as the primary polling endpoint for status and deactivation state.

---

## Auto-Trader Script

The auto-trader automatically rotates your wallets between high-scoring tokens. It monitors your positions for profit, sells winners, and enters new tokens from the scouting report.

### Quick Start

```bash
git clone https://github.com/juice-solana/open-juice.git
cd open-juice

# 1. Test with a dry run first (no real trades)
node examples/auto-trader.js YOUR_API_KEY --dry-run --once

# 2. Run a single live cycle
node examples/auto-trader.js YOUR_API_KEY --once

# 3. Start the full loop
node examples/auto-trader.js YOUR_API_KEY
```

### Configuration

```bash
node examples/auto-trader.js <API_KEY> [options]
```

| Option | Default | Description |
|--------|---------|-------------|
| `--wallets N` | 5 | How many wallets to run simultaneously |
| `--target N` | $150 | Sell a position when its profit reaches this amount (USD) |
| `--interval N` | 3 min | How often to check positions and look for new entries |
| `--max-crowd N` | 0.35 | Skip tokens where the pool overcrowding exceeds this level (0-1) |
| `--cooldown N` | 30 min | After selling a token, wait this long before re-entering it |
| `--sl-pct N` | auto | Fixed stop-loss as a decimal (e.g. `0.40` = -40%). Overrides auto-calculation. |
| `--tp-pct N` | auto | Fixed take-profit as a decimal (e.g. `0.30` = +30%). Overrides auto-calculation. |
| `--report-file PATH` | API | Use a custom JSON file instead of the API scouting report |
| `--state-file PATH` | `./auto-trader-state.json` | Where to save wallet info and trade history |
| `--dry-run` | off | See what the script would do without making real trades |
| `--once` | off | Run one cycle and stop (instead of looping) |

**Examples:**

```bash
# Conservative: 3 wallets, $200 target, check every 5 minutes
node examples/auto-trader.js YOUR_API_KEY --wallets 3 --target 200 --interval 5

# Aggressive: 5 wallets, $100 target, lower overcrowding tolerance
node examples/auto-trader.js YOUR_API_KEY --target 100 --max-crowd 0.20

# Fixed SL/TP: -40% stop-loss, +30% take-profit on all entries
node examples/auto-trader.js YOUR_API_KEY --sl-pct 0.40 --tp-pct 0.30

# Use your own token list
node examples/auto-trader.js YOUR_API_KEY --report-file ./my-tokens.json
```

### How It Works

The script runs a cycle every `--interval` minutes:

**1. Check your wallets** — Pulls your wallet list from the API. Creates new wallets if you have fewer than `--wallets`. Detects if the MM bot stopped any wallets externally (e.g. stop-loss triggered).

**2. Check profit** — For each active wallet, fetches PNL from the API. This is the combined realized + unrealized profit in USD.

**3. Sell winners** — When a position's PNL reaches `--target`, the script sells the entire token balance to SOL and deactivates the wallet. Selling to SOL (not USDC) keeps the wallet ready to enter the next token without an extra swap. The exited token goes on a cooldown to prevent re-entry.

**4. Find new tokens** — If any wallets are idle, the script pulls the latest scouting report from the API. The report must be less than 10 minutes old.

**5. Filter candidates** — Removes tokens you're already trading, tokens on cooldown, and tokens where the pool is overcrowded. The remaining tokens are ranked by score (highest first).

**6. Enter positions** — For each idle wallet, assigns the best available token with calculated stop-loss and take-profit, then activates market making.

**7. Print dashboard** — Shows every wallet's status, current PNL, and running totals:

```
[2026-02-21T12:00:00Z] Cycle #42
  ──────────────────────────────��───────────
  HODL       +$87.30      active 2h     SL:$0.0012  TP:$0.0019
  (idle)     ---
  BOME       +$152.40     SOLD → SOL (target hit)
  POPCAT     +$23.10      active 45m    SL:$0.85    TP:$1.35
  WIF        -$12.50      active 1h     SL:$1.20    TP:$2.10
  Realized: +$1,247.80 | Active: 3/5 | Exits today: 7
```

### Stop-Loss & Take-Profit Strategy

The MM bot's strategy is based on accumulation. Wallets start with SOL only — the bot buys tokens when the price dips .This means price dropping is the **entry condition**, not something to panic about.

**Stop-loss** must be set wide enough that the bot has room to buy dips without getting stopped out. It should only trigger on true capitulation — the token is dead, not just dipping.

**Take-profit** is set above the current price. Since the bot buys on dips, its average cost basis will be lower than the current price. When the price recovers and goes above the TP level, the position is sold for profit.

#### Auto Mode (default)

When `--sl-pct` and `--tp-pct` are not set, the script calculates them from each token's scouting data:

**Stop-loss** — based on the token's volatility (ATR = Average True Range):

| Volatility | SL Distance | Why |
|-----------|-------------|-----|
| Extreme (8%+ hourly ATR) | -50% | Very volatile — big swings are normal |
| High (5-8%) | -40% | Typical meme coin volatility |
| Moderate (3-5%) | -35% | Normal swings |
| Low (<3%) | -25% | Tighter, but still room for accumulation dips |

**Take-profit** — based on momentum signal (0-9) and Juice score (70-100):

| Momentum | Score | TP Distance | Why |
|----------|-------|-------------|-----|
| 7-9 | 85+ | +40% | Strong momentum + high quality |
| 7-9 | 70-84 | +35% | Strong momentum |
| 4-6 | 85+ | +30% | Quality token, moderate momentum |
| 4-6 | 70-84 | +25% | Moderate all around |
| 1-3 | any | +20% | Conservative target |

#### Fixed Mode

Override the auto-calculation with your own values:

```bash
# Set -40% stop-loss and +30% take-profit for all entries
node examples/auto-trader.js YOUR_API_KEY --sl-pct 0.40 --tp-pct 0.30

# Override just one — the other stays auto
node examples/auto-trader.js YOUR_API_KEY --sl-pct 0.50
node examples/auto-trader.js YOUR_API_KEY --tp-pct 0.25
```

### Custom Scouting Report

Instead of using the API's scouting report, you can provide your own token list as a JSON file:

```bash
node examples/auto-trader.js YOUR_API_KEY --report-file ./my-tokens.json
```

The file can be a bare array or an object with a `tokens` key. Each token needs at minimum `mint` and `price`:

```json
[
  {
    "mint": "2LzLh5pHg3nDQz6goTLAvDXfDbSBgAR8qem3bdXdpump",
    "symbol": "JUICE",
    "price": 0.001234,
    "score": 82,
    "momentumSignal": 6,
    "priceAction": { "avgATRPercent": 4.5 }
  }
]
```

If `score`, `momentumSignal`, or `priceAction` are omitted, defaults are used (score 70, momentum 0, ATR 5%). When using `--report-file`, the 10-minute freshness check is skipped — the file is reloaded every cycle, so you can update it while the script runs.

### State File

The script saves all state to a local JSON file (`auto-trader-state.json` by default). This means it picks up where it left off if you restart it.

The state file contains:
- **Wallet info** — IDs, public keys, and private keys (for wallets the script created)
- **Active positions** — which token each wallet is trading, entry price, SL/TP
- **Cooldowns** — tokens recently exited that shouldn't be re-entered yet
- **Exit history** — every sell with the profit amount and timestamp
- **Running totals** — cumulative realized PNL across all sessions

**Keep this file secure** — it contains wallet private keys if wallets were created by the script.

### Tips

- **Always start with `--dry-run`** to see what the script would do before using real funds
- **Fund wallets with SOL** before starting — the script creates wallets but doesn't fund them. Each wallet needs SOL to trade.
- **Lower `--max-crowd` for less competition** — the default 35% is moderate. Setting it to 20% means you only enter pools with very little MM activity.
- **Adjust `--target` based on wallet size** — $150 target makes sense for wallets with ~ 5 SOL. Scale up or down accordingly.
- **Check your state file** to review exit history and running PNL totals

### Stopping the Script

Press `Ctrl+C` to stop. Your state is saved after every action, so you can restart at any time. Active wallets will continue trading via the MM bot even while the script is stopped — the script just won't be checking PNL or rotating tokens until you restart it.

---

## Custom Scouts

The `scouts/` folder contains scripts that generate scouting reports from external data sources. These produce JSON files you feed into the auto-trader with `--report-file`, replacing the built-in Juice scouting report with your own token selection logic.

### BirdEye Scanner

The included `scouts/birdeye-scanner.js` pulls trending tokens from the [BirdEye API](https://birdeye.so), scores them for market-making viability, and outputs a report compatible with the auto-trader.

**Requirements:** Node.js 18+, a BirdEye API key (free tier available at [birdeye.so](https://birdeye.so))

```bash
# Basic scan — outputs scouting-report.json
node scouts/birdeye-scanner.js YOUR_BIRDEYE_KEY

# Custom output path
node scouts/birdeye-scanner.js YOUR_BIRDEYE_KEY --out ./my-report.json

# Feed the report into the auto-trader
node examples/auto-trader.js YOUR_JUICE_KEY --report-file ./my-report.json
```

**Options:**

| Option | Default | Description |
|--------|---------|-------------|
| `--out PATH` | `./scouting-report.json` | Output file path |
| `--min-mcap N` | 100,000 | Minimum market cap (USD) |
| `--max-mcap N` | 50,000,000 | Maximum market cap (USD) |
| `--min-liquidity N` | 50,000 | Minimum pool liquidity (USD) |
| `--min-volume N` | 100,000 | Minimum 24h volume (USD) |
| `--min-holders N` | 500 | Minimum holder count |
| `--limit N` | 20 | Max tokens in the output report |
| `--scan-limit N` | 50 | How many trending tokens to pull from BirdEye |

### Signal Overlay Scout (Generic)

`scouts/signal-overlay-scout.js` post-processes a base report with optional external signals and writes an auto-trader-compatible report.

```bash
# Pass-through mode (no external signal service)
node scouts/signal-overlay-scout.js \
  --report-file ./scouting-report.json \
  --out ./signal-report.json

# External signal mode
node scouts/signal-overlay-scout.js \
  --report-file ./scouting-report.json \
  --signal-url http://127.0.0.1:8080 \
  --out ./signal-report.json

# Or pull base report directly from Juice API
node scouts/signal-overlay-scout.js \
  --juice-key YOUR_JUICE_API_KEY \
  --signal-url http://127.0.0.1:8080 \
  --out ./signal-report.json
```

**Options:**

| Option | Default | Description |
|--------|---------|-------------|
| `--report-file PATH` | none | Input report file (`[]` or `{ tokens: [] }`) |
| `--juice-key KEY` | none | Fetches base report from Juice API when no file is provided |
| `--base-url URL` | `https://api.juiceeverything.com` | Juice API base URL |
| `--out PATH` | `./signal-report.json` | Output report path |
| `--signal-url URL` | off | External signal service base URL |
| `--signal-api-key KEY` | env `SIGNAL_API_KEY` or none | API key for signal service (`x-api-key`) |
| `--signal-retries N` | `1` | Retries for transient failures (`429`, `5xx`, network) |
| `--allow-insecure-http` | off | Allow non-HTTPS signal URL outside localhost |
| `--subject-mode MODE` | `mint` | `mint` or `field` |
| `--subject-field NAME` | `signalSubject` | Field used for `subject-mode=field` |
| `--subject-prefix PREFIX` | `signal` | Prefix for field subjects (`signal:<value>`) |
| `--timeout-ms N` | `3000` | Timeout for HTTP calls |

Signal service contract:
- Request: `GET <signal-url>/subjects/:subject`
- Accepted response shape A:
  - `{ "decision": "allow|review|deny", "score": 0-1000, "state": object|null }`
- Accepted response shape B:
  - `{ "evaluation": { "decision": "allow|review|deny", "score": 0-1000 }, "state": object|null }`
- `404` is treated as cold-start (`state: null`)
- `429`/`5xx`/network errors are retried up to `--signal-retries`, then degraded to base score
- Non-local HTTP URLs are rejected by default; use HTTPS or `--allow-insecure-http`

Signal behavior:
- Known `deny` decision: candidate is removed
- Known `allow`/`review`: score is blended with external score
- Cold start (`state` missing/null): neutral pass-through
- Signal outages/timeouts/5xx/429: degraded fallback to base score

Output remains `--report-file` compatible and can include:
- `baseScore`
- `signalSubject`
- `signal` metadata (`mode`, `decision`, `applied`, `error`, `evaluation`)

Use with auto-trader:

```bash
node examples/auto-trader.js YOUR_JUICE_API_KEY --report-file ./signal-report.json
```

Run local scout tests:

```bash
node --test tests/signal-overlay-scout.test.js
```

### How Scoring Works

The scanner uses a 100-point scoring system. Only tokens that score 70+ (grade B or higher) make it into the report.

| Category | Max Points | What It Measures |
|----------|-----------|------------------|
| **Price Action** | 40 | Trend direction (14), volatility via ATR (13), volume consistency (13) |
| **Security** | 20 | Freeze authority (-8), mutable metadata (-4), top-10 holder concentration (-4), creator % (-4) |
| **Liquidity** | 40 | Pool depth (20), liquidity-to-mcap ratio (10), 24h volume health (10) |

**Momentum signal** (0-9) is calculated separately from 1h and 24h price changes. The auto-trader uses this to set take-profit levels — higher momentum = wider TP targets.

### Customizing the Scanner

The scanner is designed to be forked and edited. Here are the most common changes:

**Change the filters** — adjust the CLI defaults or pass flags:

```bash
# Only look at mid-cap tokens with strong liquidity
node scouts/birdeye-scanner.js YOUR_KEY --min-mcap 1000000 --max-mcap 20000000 --min-liquidity 200000
```

**Change how tokens are discovered** — edit the `getTrending` call in Step 1 to use a different BirdEye sort or endpoint. For example, sort by price gainers instead of volume:

```js
// In createBirdEyeClient, change the sort_by parameter:
getTrending: (opts = {}) =>
  request('/defi/token_trending', {
    sort_by: 'priceChange24hPercent',  // was: 'volume24hUSD'
    sort_type: 'desc',
    offset: opts.offset || 0,
    limit: Math.min(opts.limit || 20, 20)
  }),
```

**Change the scoring weights** — edit the `scorePriceAction`, `scoreSecurity`, and `scoreLiquidity` functions. For example, if you want to penalize high volatility more aggressively:

```js
// In scorePriceAction, change the volatility scoring:
if (atr >= 2 && atr <= 4) volScore = 13;       // tighter sweet spot
else if (atr > 4 && atr <= 6) volScore = 8;     // penalize earlier
else if (atr > 6) volScore = 3;                  // harsh on high vol
else volScore = 7;
```

**Change the security rules** — edit `scoreSecurity` to add your own red flags or adjust deduction amounts:

```js
// Add a custom check for low holder count
if (holders < 1000) {
  score -= 4;
  flags.push('low_holders');
}
```

**Change the momentum calculation** — edit `calculateMomentum` to weight different timeframes or use a different formula entirely:

```js
// Weight 24h change more heavily for slower-moving strategies
const shortTermScore = Math.min(9, Math.max(0, Math.round((change1h + 10) / 3)));
const medTermScore = Math.min(9, Math.max(0, Math.round((change24h + 20) / 6)));
return Math.min(9, Math.round(shortTermScore * 0.3 + medTermScore * 0.7));  // was 0.6 / 0.4
```

**Change the minimum grade** — the scanner only outputs tokens graded B or higher (score >= 70). Lower this if you want more candidates:

```js
// In Step 4, change the filter threshold:
const report = scored
  .filter(t => t.score >= 60)    // was: 70 (now includes C+ grades)
  .sort((a, b) => b.score - a.score)
  .slice(0, opts.limit);
```

### Writing Your Own Scout

Any script that outputs the right JSON format works with `--report-file`. The minimum required fields per token are `mint` and `price`:

```json
[
  {
    "mint": "2LzLh5pHg3nDQz6goTLAvDXfDbSBgAR8qem3bdXdpump",
    "symbol": "JUICE",
    "price": 0.0035
  }
]
```

For the auto-trader to calculate SL/TP automatically, include scoring data:

```json
[
  {
    "mint": "2LzLh5pHg3nDQz6goTLAvDXfDbSBgAR8qem3bdXdpump",
    "symbol": "JUICE",
    "price": 0.0035,
    "score": 82,
    "momentumSignal": 6,
    "priceAction": { "avgATRPercent": 4.5 }
  }
]
```

| Field | Used For | Default If Omitted |
|-------|----------|-------------------|
| `mint` | Token to trade (required) | — |
| `price` | SL/TP price calculation (required) | — |
| `symbol` | Display name in logs | First 8 chars of mint |
| `score` | Candidate ranking + TP calculation | 70 |
| `momentumSignal` | TP aggressiveness (0-9) | 0 (conservative +20% TP) |
| `priceAction.avgATRPercent` | SL width based on volatility | 5% (moderate) |

You can pull token data from any source — BirdEye, DexScreener, Helius, Jupiter, on-chain programs, or your own analytics. As long as the output is a JSON array with `mint` and `price`, the auto-trader will use it.

---

## License

MIT
