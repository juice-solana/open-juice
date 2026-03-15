# MM API — Scout Endpoints Client Guide

Two token discovery endpoints available on the MM API. Both require API key authentication via the `X-API-Key` header.

**Base URL:** `https://api.juiceeverything.com/api/mm-api`

---

## Authentication

All requests require a valid MM API key passed as a header:

```
X-API-Key: <your_api_key>
```

API keys are generated via `POST /keys/generate` (requires JWT auth + 100 USDC payment). Keys are valid for 30 days.

---

# 1. Studio Scout

Token discovery powered by Pump Studio. Returns up to 10 candidate tokens within a market cap range, enriched with volatility analysis, price inflections, market-making recommendations, overcrowding data, and social scores.

## Endpoint

```
POST /studio-scout
```

### Request Body

```json
{
  "minMcap": 50000,
  "maxMcap": 5000000
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `minMcap` | number | Yes | Minimum market cap in USD (must be > 0) |
| `maxMcap` | number | Yes | Maximum market cap in USD (max 1,000,000,000) |

`minMcap` must be less than `maxMcap`.

### Example Requests

```js
// Micro caps
POST /studio-scout  { "minMcap": 50000, "maxMcap": 500000 }

// Mid caps
POST /studio-scout  { "minMcap": 1000000, "maxMcap": 10000000 }

// Wide range
POST /studio-scout  { "minMcap": 100000, "maxMcap": 50000000 }
```

### Response

```json
{
  "success": true,
  "data": [
    {
      "mint": "EPuZ1X6pPzac3ELPsT59LStmgaSr4kBJvaAbL15Fpump",
      "name": "Distorted Face",
      "symbol": "Distorted",
      "logoURI": "https://ipfs.launchblitz.ai/async/8de3b09f-...",
      "priceUsd": 0.00386,
      "mcapUsd": 3862062.01,
      "scoutScore": 72.5,
      "socialScore": 45.0,
      "socialComponents": {
        "community": 12.5,
        "engagement": 8.3,
        "follower": 15.0,
        "mention": 6.2,
        "volumeOverlap": 3.0
      },
      "consensusScore": 68.0,
      "consensusCount": 4,
      "dataQuality": "good",
      "candleCount": 240,
      "tokenAgeDays": 14,
      "isGraduated": true,
      "priceChange24h": -5.2,
      "volume24h": 1250000,
      "liquidity": 450000,

      "volatility": {
        "annualized": 3.45,
        "perPeriod": 0.18,
        "method": "yang_zhang",
        "n": 240,
        "k": 0.34,
        "components": {
          "closeToClose": 0.12,
          "overnight": 0.08,
          "rogersSatchell": 0.15
        }
      },

      "inflections": [
        {
          "price": 0.0052,
          "timestamp": 1773300000,
          "type": "peak",
          "zScore": 2.1,
          "volumeContext": [
            { "price": 0.005, "t": 1773299700, "v": 85000 },
            { "price": 0.0052, "t": 1773300000, "v": 120000 }
          ]
        },
        {
          "price": 0.0031,
          "timestamp": 1773350000,
          "type": "trough",
          "zScore": -1.8,
          "volumeContext": []
        }
      ],

      "mmRecommendedSettings": {
        "stopLossPrice": 0.00298,
        "takeProfitPrice": 0.00474,
        "stopLossPct": 22.8,
        "takeProfitPct": 22.8,
        "dailyVolatility": 18.05,
        "initialBuyPercentage": 0.15,
        "capped": false,
        "peaks": [0.0052],
        "troughs": [0.0031]
      },

      "overcrowding": {
        "wallets": 3,
        "totalSolBalance": 12.5432,
        "totalSolValueUsd": 1879.48,
        "totalTokenBalance": 250000.0,
        "totalTokenValueUsd": 965.0,
        "totalPositionUsd": 2844.48,
        "positionToLiquidity": 0.0063,
        "walletMultiplier": 1.2,
        "overcrowdingLevel": 0.02
      }
    }
  ],
  "meta": {
    "totalCandidates": 45,
    "enriched": 10,
    "mcapRange": [50000, 5000000],
    "scannedAt": 1773471771000,
    "solPriceUsd": 150.25
  }
}
```

---

### Studio Scout Field Reference

#### Core Token Fields

| Field | Type | Description |
|-------|------|-------------|
| `mint` | string | Solana token mint address |
| `name` | string | Token name |
| `symbol` | string | Token ticker symbol |
| `logoURI` | string\|null | Token logo URL |
| `priceUsd` | float | Current price in USD |
| `mcapUsd` | float | Market cap in USD |
| `scoutScore` | float | Overall scout quality score (0-100) |
| `socialScore` | float | Composite social score (0-100) |
| `consensusScore` | float | Agreement across data sources (0-100) |
| `consensusCount` | int | Number of sources in agreement |
| `dataQuality` | string | Data quality level: `good`, `fair`, `poor`, `unknown` |
| `candleCount` | int | Number of price candles analyzed |
| `tokenAgeDays` | int | Token age in days |
| `isGraduated` | bool | Whether token has graduated from pump.fun |
| `priceChange24h` | float | 24h price change (%) |
| `volume24h` | float | 24h trading volume in USD |
| `liquidity` | float | Liquidity in USD |

#### `socialComponents`

Breakdown of the social score. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `community` | float | Community size/activity score |
| `engagement` | float | Engagement rate score |
| `follower` | float | Follower quality score |
| `mention` | float | Mention frequency score |
| `volumeOverlap` | float | Correlation between social activity and volume |

#### `volatility`

Price volatility analysis used for market-making parameter recommendations.

| Field | Type | Description |
|-------|------|-------------|
| `annualized` | float | Annualized volatility (e.g. 3.45 = 345%) |
| `perPeriod` | float | Per-candle volatility |
| `method` | string | Calculation method (e.g. `yang_zhang`, `close_to_close`) |
| `n` | int | Number of data points used |
| `k` | float\|undefined | Yang-Zhang weighting factor (only for `yang_zhang`) |

##### `volatility.components`

| Field | Type | Description |
|-------|------|-------------|
| `closeToClose` | float | Close-to-close volatility component |
| `overnight` | float | Overnight/gap volatility component |
| `rogersSatchell` | float | Rogers-Satchell volatility component |

#### `inflections[]`

Detected price peaks and troughs — key support/resistance levels.

| Field | Type | Description |
|-------|------|-------------|
| `price` | float | Price at the inflection point |
| `timestamp` | int | Unix timestamp of the inflection |
| `type` | string | `peak` or `trough` |
| `zScore` | float | Statistical significance (positive = peak, negative = trough) |

##### `inflections[].volumeContext[]`

| Field | Type | Description |
|-------|------|-------------|
| `price` | float | Price at this candle |
| `t` | int | Unix timestamp |
| `v` | float | Volume in USD |

#### `mmRecommendedSettings`

Auto-generated market-making parameters based on volatility and price position.

| Field | Type | Description |
|-------|------|-------------|
| `stopLossPrice` | float | Recommended stop-loss price |
| `takeProfitPrice` | float | Recommended take-profit price |
| `stopLossPct` | float | Stop-loss as % below current price |
| `takeProfitPct` | float | Take-profit as % above current price |
| `dailyVolatility` | float | Daily volatility (%) used for calculation |
| `initialBuyPercentage` | float | Suggested initial position size (0-0.25) |
| `capped` | bool | `true` if SL/TP were capped at 50% max |
| `peaks` | float[] | Detected peak prices |
| `troughs` | float[] | Detected trough prices |

**How `initialBuyPercentage` works:** Based on where current price sits between average peaks and troughs. Closer to troughs = higher buy percentage (up to 25%). Closer to peaks = lower buy percentage (near 0%).

#### `overcrowding`

Shows how much of the token's liquidity is already occupied by your MM wallets. Returns `null` if you have no active wallets on this token.

| Field | Type | Description |
|-------|------|-------------|
| `wallets` | int | Number of your active MM wallets on this token |
| `totalSolBalance` | float | Total SOL across all wallets |
| `totalSolValueUsd` | float | SOL balance in USD |
| `totalTokenBalance` | float | Total token balance across wallets |
| `totalTokenValueUsd` | float | Token balance in USD |
| `totalPositionUsd` | float | Total position value (SOL + token) in USD |
| `positionToLiquidity` | float | Your position as ratio of total liquidity |
| `walletMultiplier` | float | Multi-wallet adjustment factor (1.0-2.0) |
| `overcrowdingLevel` | float | Overcrowding score (0-1, higher = more crowded) |

**Overcrowding thresholds:**

| Level | Meaning |
|-------|---------|
| 0.0-0.1 | Low — plenty of room |
| 0.1-0.3 | Moderate — position noticeable in pool |
| 0.3-0.6 | High — significant portion of liquidity |
| 0.6-1.0 | Critical — dominating the pool |

#### Studio Scout Meta Object

| Field | Type | Description |
|-------|------|-------------|
| `totalCandidates` | int | Total tokens scanned by Pump Studio |
| `enriched` | int | Number of tokens enriched with full data |
| `mcapRange` | [float, float] | The mcap range used `[minMcap, maxMcap]` |
| `scannedAt` | int | Unix timestamp of scan |
| `solPriceUsd` | float | SOL price at time of scan |

---

# 2. Juice Scout

Real-time token discovery powered by SolNous. Returns tracked Solana pump.fun tokens ranked by opportunity, social activity, or risk — enriched with security, social signals, score breakdowns, wallet intelligence, and market microstructure data.

## Endpoint

```
GET /juice-scout
```

### Query Parameters

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `limit` | int | 50 | Max tokens to return (1-200) |
| `offset` | int | 0 | Pagination offset |
| `sort` | string | opportunity | Sort by: `opportunity`, `social`, `organic_attention`, `fake_attention` |
| `state` | string | all | Filter by state: `active`, `cooling`, `dormant` |
| `minMcap` | float | — | Minimum market cap in USD |
| `maxMcap` | float | — | Maximum market cap in USD |

### Example Requests

```
GET /juice-scout
GET /juice-scout?limit=20&sort=social
GET /juice-scout?minMcap=100000&maxMcap=5000000
GET /juice-scout?limit=10&sort=opportunity&state=active
GET /juice-scout?limit=50&offset=50
```

### Response

```json
{
  "success": true,
  "data": [
    {
      "mint": "9QSjVAg5rDfBZPhvKwZcB63St3r6bqohP3Adurkjpump",
      "symbol": "Rosie",
      "name": "Rosie",
      "logoURI": "https://cf-ipfs.com/ipfs/Qm...",
      "status": "hot",
      "activityTier": "hot",
      "websiteUrl": null,
      "xUrl": null,
      "telegramUrl": null,
      "price": 0.00175,
      "marketCap": 1749973.68,
      "liquidity": 353167.39,
      "volume24h": 7311198.61,
      "holderCount": 2682,
      "socialScore": 43.57,
      "opportunityScore": 50.28,
      "riskScore": 19.39,
      "updatedAt": 1773535646,

      "security": {
        "mintAuthorityRevoked": true,
        "freezeAuthorityRevoked": true,
        "lpLocked": false,
        "top10HolderPct": 32.5
      },

      "market": {
        "volume1h": 485000,
        "priceChange1h": 3.2,
        "priceChange24h": -5.1,
        "buys1h": 142,
        "sells1h": 98,
        "txCount1h": 240,
        "volumeChange1hPct": 15.3,
        "volumeChange24hPct": -8.7,
        "fdv": 1750000
      },

      "social": {
        "mentions1h": 12,
        "uniqueAuthors1h": 8,
        "weightedSentiment1h": 0.65,
        "burstScore1h": 2.3,
        "persistenceScore24h": 0.72,
        "credibilityScore1h": 0.81,
        "organicScore1h": 0.68,
        "fakeAttentionScore1h": 0.12
      },

      "scores": {
        "social": 43.57,
        "attention": 38.2,
        "sentiment": 65.0,
        "credibility": 72.5,
        "marketMomentum": 55.3,
        "holderQuality": 61.0,
        "risk": 19.39,
        "organic": 68.0,
        "fakeAttention": 12.0,
        "opportunity": 50.28,
        "confidence": 74.5,
        "explanation": {
          "formula": "...",
          "inputs": {},
          "temporal_signals": {},
          "reputation": {},
          "wallet_data": {}
        }
      },

      "walletIntelligence": {
        "walletIntelligenceScore": 62.0,
        "deployerScore": 55.0,
        "trackedWalletPresenceScore": 70.0,
        "trackedWalletCount": 3,
        "creatorWallet": "ABC...xyz",
        "deployerWallet": "DEF...uvw",
        "linkedWallets": ["GHI...rst"]
      },

      "socialEligibility": {
        "state": "eligible",
        "probeReason": "volume_spike",
        "eligibleNow": true
      },

      "refresh": {
        "refreshLane": "fast",
        "marketRefreshAgeSecs": 12,
        "socialRefreshAgeSecs": 45
      }
    }
  ],
  "meta": {
    "tokenCount": 20,
    "total": 131732,
    "offset": 0,
    "sort": "opportunity",
    "scannedAt": "2026-03-15T12:00:00.000Z",
    "filters": {
      "pumpFunOnly": true,
      "minMcap": 100000,
      "maxMcap": 5000000
    }
  }
}
```

---

### Juice Scout Field Reference

#### Core Token Fields

| Field | Type | Description |
|-------|------|-------------|
| `mint` | string | Solana token mint address (always ends in `pump`) |
| `symbol` | string | Token ticker symbol |
| `name` | string | Token name |
| `logoURI` | string\|null | Token logo URL |
| `status` | string | Token status: `hot`, `cooling`, `dormant` |
| `activityTier` | string | Activity level: `hot`, `warm`, `cool`, `cold` |
| `websiteUrl` | string\|null | Project website URL |
| `xUrl` | string\|null | X/Twitter URL |
| `telegramUrl` | string\|null | Telegram URL |
| `price` | float | Current price in USD |
| `marketCap` | float | Market cap in USD |
| `liquidity` | float | Liquidity in USD |
| `volume24h` | float | 24-hour trading volume in USD |
| `holderCount` | int | Total holder count |

#### Top-Level Scores

| Field | Type | Range | Description |
|-------|------|-------|-------------|
| `opportunityScore` | float | 0-100 | Overall opportunity ranking |
| `socialScore` | float | 0-100 | Composite social signal strength |
| `riskScore` | float | 0-100 | Risk assessment (lower = safer) |
| `updatedAt` | int\|null | — | Unix timestamp of last data update |

#### `security`

Token security information. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `mintAuthorityRevoked` | bool\|null | Whether mint authority has been revoked |
| `freezeAuthorityRevoked` | bool\|null | Whether freeze authority has been revoked |
| `lpLocked` | bool\|null | Whether LP tokens are locked |
| `top10HolderPct` | float\|null | Percentage held by top 10 holders |

#### `market`

Extended market microstructure data. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `volume1h` | float\|null | 1-hour trading volume in USD |
| `priceChange1h` | float\|null | 1-hour price change (%) |
| `priceChange24h` | float\|null | 24-hour price change (%) |
| `buys1h` | int\|null | Buy transactions in the last hour |
| `sells1h` | int\|null | Sell transactions in the last hour |
| `txCount1h` | int\|null | Total transactions in the last hour |
| `volumeChange1hPct` | float\|null | 1-hour volume change (%) |
| `volumeChange24hPct` | float\|null | 24-hour volume change (%) |
| `fdv` | float\|null | Fully diluted valuation in USD |

#### `social`

Granular social signal data. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `mentions1h` | int\|null | Social mentions in the last hour |
| `uniqueAuthors1h` | int\|null | Unique authors mentioning in the last hour |
| `weightedSentiment1h` | float\|null | Weighted sentiment score (-1 to 1) |
| `burstScore1h` | float\|null | Burst/spike score for social activity |
| `persistenceScore24h` | float\|null | 24-hour persistence of social activity (0-1) |
| `credibilityScore1h` | float\|null | Credibility of social sources (0-1) |
| `organicScore1h` | float\|null | Organic vs. artificial activity ratio (0-1) |
| `fakeAttentionScore1h` | float\|null | Fake/bot activity score (0-1, higher = more fake) |

#### `scores`

Full breakdown of all scoring components. Returns `null` if unavailable.

| Field | Type | Range | Description |
|-------|------|-------|-------------|
| `social` | float\|null | 0-100 | Social signal component |
| `attention` | float\|null | 0-100 | Attention level component |
| `sentiment` | float\|null | 0-100 | Sentiment component |
| `credibility` | float\|null | 0-100 | Source credibility component |
| `marketMomentum` | float\|null | 0-100 | Market momentum component |
| `holderQuality` | float\|null | 0-100 | Holder quality component |
| `risk` | float\|null | 0-100 | Risk component (lower = safer) |
| `organic` | float\|null | 0-100 | Organic activity component |
| `fakeAttention` | float\|null | 0-100 | Fake attention component |
| `opportunity` | float\|null | 0-100 | Overall opportunity score |
| `confidence` | float\|null | 0-100 | Confidence in scoring accuracy |
| `explanation` | object\|null | — | Scoring explanation with formula, inputs, temporal signals, reputation, and wallet data |

#### `walletIntelligence`

Deployer and tracked wallet analysis. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `walletIntelligenceScore` | float\|null | Overall wallet intelligence score |
| `deployerScore` | float\|null | Deployer wallet reputation score |
| `trackedWalletPresenceScore` | float\|null | Score for presence of tracked/known wallets |
| `trackedWalletCount` | int\|null | Number of tracked wallets holding this token |
| `creatorWallet` | string\|null | Token creator wallet address |
| `deployerWallet` | string\|null | Token deployer wallet address |
| `linkedWallets` | string[] | Wallets linked to the deployer |

#### `socialEligibility`

Whether the token qualifies for social monitoring. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `state` | string\|null | Eligibility state |
| `probeReason` | string\|null | Reason for social probe |
| `eligibleNow` | bool\|null | Whether currently eligible for social tracking |

#### `refresh`

Data freshness indicators. Returns `null` if unavailable.

| Field | Type | Description |
|-------|------|-------------|
| `refreshLane` | string\|null | Refresh priority lane (e.g. `fast`, `normal`, `slow`) |
| `marketRefreshAgeSecs` | int\|null | Seconds since last market data refresh |
| `socialRefreshAgeSecs` | int\|null | Seconds since last social data refresh |

#### Sort Options

| Value | Description |
|-------|-------------|
| `opportunity` | Highest overall opportunity score first (default) |
| `social` | Highest social signal strength first |
| `organic_attention` | Most organic social activity first |
| `fake_attention` | Highest fake/bot activity first (useful for finding scams) |

#### State Filter

| Value | Description |
|-------|-------------|
| `active` | Actively trading tokens |
| `cooling` | Recently active, cooling off |
| `dormant` | Low activity |

#### Juice Scout Meta Object

| Field | Type | Description |
|-------|------|-------------|
| `tokenCount` | int | Number of tokens in this response |
| `total` | int | Total matching tokens available (for pagination) |
| `offset` | int | Current pagination offset |
| `sort` | string | Sort method used |
| `scannedAt` | string | ISO timestamp of when data was fetched |
| `filters` | object | Active filters applied |

#### Pagination

Use `offset` and `limit` to paginate through results. The `meta.total` field tells you how many tokens match your filters.

```
GET /juice-scout?limit=50&offset=0    // Page 1
GET /juice-scout?limit=50&offset=50   // Page 2
GET /juice-scout?limit=50&offset=100  // Page 3
```

---

# Caching

| Endpoint | Cache TTL | Notes |
|----------|-----------|-------|
| `POST /studio-scout` | 2 minutes | Per mcap range. Identical requests return instantly. |
| `GET /juice-scout` | 30 seconds | Per query combination. Matches upstream refresh interval. |

---

# Rate Limiting

| Endpoint | Type | Limit |
|----------|------|-------|
| `POST /studio-scout` | Write | 20 requests per 5 minutes per API key |
| `GET /juice-scout` | Read | 60 requests per 5 minutes per API key |

---

# Error Responses

| Status | Meaning |
|--------|---------|
| 400 | Bad request (invalid/missing params) |
| 401 | Unauthorized (missing/invalid API key) |
| 429 | Rate limited |
| 501 | Scout service not configured on server |
| 502 | Upstream API error or no valid candidates |
| 500 | Internal server error |

---

# Quick Start (JavaScript)

```js
const API_KEY = '<your_api_key>';
const BASE = 'https://api.juiceeverything.com/api/mm-api';

// --- Studio Scout ---
const studioRes = await fetch(`${BASE}/studio-scout`, {
  method: 'POST',
  headers: {
    'X-API-Key': API_KEY,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ minMcap: 100000, maxMcap: 5000000 })
});

const studio = await studioRes.json();

for (const c of studio.data) {
  const mm = c.mmRecommendedSettings;
  const oc = c.overcrowding;
  console.log(
    `${c.symbol} | $${c.mcapUsd.toLocaleString()}`,
    `| Scout: ${c.scoutScore} | Social: ${c.socialScore}`,
    `| SL: ${mm.stopLossPct}% | TP: ${mm.takeProfitPct}%`,
    `| Overcrowding: ${oc ? oc.overcrowdingLevel : 'n/a'}`
  );
}

// --- Juice Scout ---
const juiceRes = await fetch(
  `${BASE}/juice-scout?limit=20&sort=opportunity`,
  { headers: { 'X-API-Key': API_KEY } }
);

const juice = await juiceRes.json();

for (const t of juice.data) {
  console.log(
    `${t.symbol} | Opp: ${t.opportunityScore} | Risk: ${t.riskScore}`,
    `| MCap: $${t.marketCap.toLocaleString()}`,
    `| Social: ${t.socialScore}`,
    `| Status: ${t.status}`
  );

  if (t.security) {
    console.log(
      `  Security: mint=${t.security.mintAuthorityRevoked ? 'revoked' : 'active'}`,
      `freeze=${t.security.freezeAuthorityRevoked ? 'revoked' : 'active'}`,
      `top10=${t.security.top10HolderPct}%`
    );
  }

  if (t.market) {
    console.log(
      `  Market: buys=${t.market.buys1h} sells=${t.market.sells1h}`,
      `vol1h=$${t.market.volume1h?.toLocaleString()}`
    );
  }

  if (t.walletIntelligence) {
    console.log(
      `  Wallets: score=${t.walletIntelligence.walletIntelligenceScore}`,
      `tracked=${t.walletIntelligence.trackedWalletCount}`
    );
  }
}

console.log(`Showing ${juice.meta.tokenCount} of ${juice.meta.total} tokens`);
```
