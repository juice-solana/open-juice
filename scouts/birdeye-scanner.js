#!/usr/bin/env node

/**
 * BirdEye Scouting Report Generator
 *
 * Scans Solana tokens via the BirdEye API, scores them for market-making
 * viability, and outputs a JSON file compatible with the auto-trader's
 * --report-file format.
 *
 * Usage:
 *   node scouts/birdeye-scanner.js <BIRDEYE_API_KEY> [options]
 *
 * Options:
 *   --out PATH         Output file path (default: ./scouting-report.json)
 *   --min-mcap N       Minimum market cap in USD (default: 100000)
 *   --max-mcap N       Maximum market cap in USD (default: 50000000)
 *   --min-liquidity N  Minimum liquidity in USD (default: 50000)
 *   --min-volume N     Minimum 24h volume in USD (default: 100000)
 *   --min-holders N    Minimum holder count (default: 500)
 *   --limit N          Max tokens to return in report (default: 20)
 *   --scan-limit N     How many tokens to pull from BirdEye trending (default: 50)
 *
 * Output format (array of scored tokens):
 *   [
 *     {
 *       "mint": "...",
 *       "symbol": "HODL",
 *       "name": "HODL Token",
 *       "price": 0.001234,
 *       "marketCap": 1800000,
 *       "liquidity": 221000,
 *       "volume24hUsd": 520000,
 *       "holder": 4500,
 *       "score": 82,
 *       "maxScore": 100,
 *       "grade": "B",
 *       "momentumSignal": 6,
 *       "priceAction": { "avgATRPercent": 4.5, "trend": "up", ... },
 *       "security": { "score": 18, "maxScore": 20, "flags": [], ... },
 *       "liquidityAnalysis": { "score": 28, "maxScore": 40, ... }
 *     }
 *   ]
 *
 * Requirements: Node.js 18+ (uses built-in fetch)
 * BirdEye API key: https://birdeye.so (free tier available)
 */

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs() {
  const args = process.argv.slice(2);

  const opts = {
    apiKey: null,
    out: path.resolve(process.cwd(), 'scouting-report.json'),
    minMcap: 100_000,
    maxMcap: 50_000_000,
    minLiquidity: 50_000,
    minVolume: 100_000,
    minHolders: 500,
    limit: 20,
    scanLimit: 50
  };

  let positionalIdx = 0;
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--out': opts.out = path.resolve(args[++i]); break;
      case '--min-mcap': opts.minMcap = parseFloat(args[++i]) || opts.minMcap; break;
      case '--max-mcap': opts.maxMcap = parseFloat(args[++i]) || opts.maxMcap; break;
      case '--min-liquidity': opts.minLiquidity = parseFloat(args[++i]) || opts.minLiquidity; break;
      case '--min-volume': opts.minVolume = parseFloat(args[++i]) || opts.minVolume; break;
      case '--min-holders': opts.minHolders = parseInt(args[++i]) || opts.minHolders; break;
      case '--limit': opts.limit = parseInt(args[++i]) || opts.limit; break;
      case '--scan-limit': opts.scanLimit = parseInt(args[++i]) || opts.scanLimit; break;
      default:
        if (!args[i].startsWith('--')) {
          if (positionalIdx === 0) opts.apiKey = args[i];
          positionalIdx++;
        }
    }
  }

  if (!opts.apiKey) {
    console.error('Usage: node scouts/birdeye-scanner.js <BIRDEYE_API_KEY> [options]');
    console.error('');
    console.error('Options:');
    console.error('  --out PATH           Output file (default: ./scouting-report.json)');
    console.error('  --min-mcap N         Min market cap USD (default: 100000)');
    console.error('  --max-mcap N         Max market cap USD (default: 50000000)');
    console.error('  --min-liquidity N    Min liquidity USD (default: 50000)');
    console.error('  --min-volume N       Min 24h volume USD (default: 100000)');
    console.error('  --min-holders N      Min holder count (default: 500)');
    console.error('  --limit N            Max tokens in report (default: 20)');
    console.error('  --scan-limit N       Tokens to pull from BirdEye (default: 50)');
    process.exit(1);
  }

  return opts;
}

// ---------------------------------------------------------------------------
// BirdEye API Client
// ---------------------------------------------------------------------------

const BIRDEYE_BASE = 'https://public-api.birdeye.so';

function createBirdEyeClient(apiKey) {
  const headers = {
    'X-API-KEY': apiKey,
    'x-chain': 'solana',
    'Accept': 'application/json'
  };

  async function request(urlPath, params = {}) {
    const qs = new URLSearchParams(params).toString();
    const url = `${BIRDEYE_BASE}${urlPath}${qs ? '?' + qs : ''}`;
    const res = await fetch(url, { headers });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, status: res.status, data: null, error: body };
    }

    const json = await res.json().catch(() => null);
    return { ok: true, status: res.status, data: json?.data ?? json };
  }

  return {
    /**
     * Trending tokens sorted by 24h volume.
     * Returns an array of tokens with basic market data.
     */
    getTrending: (opts = {}) =>
      request('/defi/token_trending', {
        sort_by: opts.sortBy || 'volume24hUSD',
        sort_type: 'desc',
        offset: opts.offset || 0,
        limit: Math.min(opts.limit || 20, 20) // BirdEye caps at 20 per request
      }),

    /**
     * Detailed overview for a single token.
     * Includes price, volume, mcap, liquidity, holders, price changes.
     */
    getTokenOverview: (mint) =>
      request('/defi/token_overview', { address: mint }),

    /**
     * Hourly OHLCV candles — used to calculate ATR (volatility).
     */
    getOHLCV: (mint, opts = {}) =>
      request('/defi/ohlcv', {
        address: mint,
        type: opts.type || '1H',
        time_from: opts.timeFrom || Math.floor(Date.now() / 1000) - 86400,
        time_to: opts.timeTo || Math.floor(Date.now() / 1000)
      }),

    /**
     * Token security data — freeze authority, mutable metadata, top holders, etc.
     */
    getTokenSecurity: (mint) =>
      request('/defi/token_security', { address: mint })
  };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Calculate ATR% from hourly OHLCV candles.
 * ATR = average of (high - low) / close for each candle, as a percentage.
 */
function calculateATR(candles) {
  if (!candles || candles.length < 2) return 5; // default if insufficient data

  const trueRanges = candles.map(c => {
    if (!c.h || !c.l || !c.c || c.c === 0) return 0;
    return ((c.h - c.l) / c.c) * 100;
  }).filter(tr => tr > 0);

  if (trueRanges.length === 0) return 5;
  return trueRanges.reduce((sum, tr) => sum + tr, 0) / trueRanges.length;
}

/**
 * Determine price trend from recent candles.
 * Compares first-half average close to second-half average close.
 */
function analyzeTrend(candles) {
  if (!candles || candles.length < 4) {
    return { trend: 'neutral', trendChangePct: 0 };
  }

  const mid = Math.floor(candles.length / 2);
  const firstHalf = candles.slice(0, mid);
  const secondHalf = candles.slice(mid);

  const avgFirst = firstHalf.reduce((s, c) => s + (c.c || 0), 0) / firstHalf.length;
  const avgSecond = secondHalf.reduce((s, c) => s + (c.c || 0), 0) / secondHalf.length;

  if (avgFirst === 0) return { trend: 'neutral', trendChangePct: 0 };

  const changePct = ((avgSecond - avgFirst) / avgFirst) * 100;

  let trend;
  if (changePct > 10) trend = 'strong_up';
  else if (changePct > 3) trend = 'up';
  else if (changePct > -3) trend = 'neutral';
  else if (changePct > -10) trend = 'down';
  else trend = 'strong_down';

  return { trend, trendChangePct: parseFloat(changePct.toFixed(2)) };
}

/**
 * Classify volume consistency from hourly candles.
 * Checks if volume is spread across candles or concentrated in spikes.
 */
function analyzeVolumeConsistency(candles) {
  if (!candles || candles.length < 4) return 'unknown';

  const volumes = candles.map(c => c.v || 0).filter(v => v > 0);
  if (volumes.length < 4) return 'unknown';

  const avg = volumes.reduce((s, v) => s + v, 0) / volumes.length;
  if (avg === 0) return 'low';

  // Coefficient of variation: stddev / mean
  const variance = volumes.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / volumes.length;
  const cv = Math.sqrt(variance) / avg;

  if (cv < 0.5) return 'consistent';
  if (cv < 1.0) return 'moderate';
  return 'spiky';
}

/**
 * Score price action (max 40 points).
 *
 *   Trend direction:      0-14 pts
 *   Volatility (ATR):     0-13 pts
 *   Volume consistency:   0-13 pts
 */
function scorePriceAction(candles) {
  const atr = calculateATR(candles);
  const { trend, trendChangePct } = analyzeTrend(candles);
  const volumeTrend = analyzeVolumeConsistency(candles);

  // Trend score (14 pts) — uptrends score higher
  let trendScore = 7; // neutral baseline
  if (trend === 'strong_up') trendScore = 14;
  else if (trend === 'up') trendScore = 11;
  else if (trend === 'down') trendScore = 4;
  else if (trend === 'strong_down') trendScore = 0;

  // Volatility score (13 pts) — moderate is best for MM, extremes are worse
  let volScore;
  if (atr >= 2 && atr <= 6) volScore = 13;       // sweet spot
  else if (atr > 6 && atr <= 10) volScore = 9;    // high but workable
  else if (atr > 10) volScore = 5;                 // extreme
  else volScore = 7;                                // very low — less opportunity

  // Volume consistency score (13 pts)
  let volConsistencyScore;
  if (volumeTrend === 'consistent') volConsistencyScore = 13;
  else if (volumeTrend === 'moderate') volConsistencyScore = 9;
  else if (volumeTrend === 'spiky') volConsistencyScore = 4;
  else volConsistencyScore = 6;

  const score = trendScore + volScore + volConsistencyScore;

  return {
    score,
    maxScore: 40,
    trend,
    trendChangePct,
    volatility: atr >= 8 ? 'extreme' : atr >= 5 ? 'high' : atr >= 3 ? 'moderate' : 'low',
    avgATRPercent: parseFloat(atr.toFixed(2)),
    volumeTrend,
    summary: `${trend} trend (${trendChangePct > 0 ? '+' : ''}${trendChangePct}%), ${atr >= 8 ? 'extreme' : atr >= 5 ? 'high' : atr >= 3 ? 'moderate' : 'low'} volatility (${atr.toFixed(1)}% ATR), ${volumeTrend} volume`
  };
}

/**
 * Score security (max 20 points).
 *
 * Deductions for:
 *   - Freeze authority enabled:    -8
 *   - Mutable metadata:            -4
 *   - Top 10 holders > 50%:        -4
 *   - Creator holds > 10%:         -4
 */
function scoreSecurity(securityData) {
  let score = 20;
  const flags = [];

  if (!securityData) {
    return { score: 10, maxScore: 20, flags: ['no_data'], summary: 'Security data unavailable' };
  }

  if (securityData.freezeAuthority) {
    score -= 8;
    flags.push('freeze_authority');
  }

  if (securityData.isMutable) {
    score -= 4;
    flags.push('mutable_metadata');
  }

  const top10Pct = securityData.top10HolderPercent || 0;
  if (top10Pct > 50) {
    score -= 4;
    flags.push(`top10_holders_${top10Pct.toFixed(0)}pct`);
  }

  const creatorPct = securityData.creatorPercentage || securityData.ownerPercentage || 0;
  if (creatorPct > 10) {
    score -= 4;
    flags.push(`creator_holds_${creatorPct.toFixed(0)}pct`);
  }

  return {
    score: Math.max(score, 0),
    maxScore: 20,
    flags,
    summary: flags.length === 0 ? 'No security concerns detected' : `Flags: ${flags.join(', ')}`
  };
}

/**
 * Score liquidity (max 40 points).
 *
 *   Pool depth:                0-20 pts
 *   Liquidity-to-mcap ratio:  0-10 pts
 *   24h volume health:        0-10 pts
 */
function scoreLiquidity(overview) {
  const liquidity = overview.liquidity || 0;
  const mcap = overview.mc || overview.marketCap || 0;
  const volume24h = overview.v24hUSD || overview.volume24hUsd || 0;

  // Pool depth (20 pts)
  let depthScore;
  if (liquidity >= 500_000) depthScore = 20;
  else if (liquidity >= 200_000) depthScore = 16;
  else if (liquidity >= 100_000) depthScore = 12;
  else if (liquidity >= 50_000) depthScore = 8;
  else depthScore = 4;

  // Liquidity-to-mcap ratio (10 pts) — higher = healthier
  let ratioScore = 0;
  if (mcap > 0) {
    const ratio = liquidity / mcap;
    if (ratio >= 0.15) ratioScore = 10;
    else if (ratio >= 0.10) ratioScore = 8;
    else if (ratio >= 0.05) ratioScore = 6;
    else if (ratio >= 0.02) ratioScore = 4;
    else ratioScore = 2;
  }

  // Volume health (10 pts) — volume relative to liquidity
  let volumeScore = 0;
  if (liquidity > 0) {
    const volToLiq = volume24h / liquidity;
    if (volToLiq >= 2.0) volumeScore = 10;
    else if (volToLiq >= 1.0) volumeScore = 8;
    else if (volToLiq >= 0.5) volumeScore = 6;
    else if (volToLiq >= 0.2) volumeScore = 4;
    else volumeScore = 2;
  }

  const score = depthScore + ratioScore + volumeScore;

  return {
    score,
    maxScore: 40,
    liquidityUsd: liquidity,
    marketCapUsd: mcap,
    volume24hUsd: volume24h,
    liquidityToMcapRatio: mcap > 0 ? parseFloat((liquidity / mcap).toFixed(4)) : 0,
    summary: `Liquidity: $${fmtK(liquidity)}, MCap: $${fmtK(mcap)}, 24h Vol: $${fmtK(volume24h)}`
  };
}

/**
 * Calculate momentum signal (0-9) from price changes.
 *
 *   Uses 1h and 24h price change to gauge short-term momentum.
 *   Higher = stronger upward momentum.
 */
function calculateMomentum(overview) {
  const change1h = overview.priceChange1hPercent || overview.v1hChangePercent || 0;
  const change24h = overview.priceChange24hPercent || overview.v24hChangePercent || 0;

  // Simple weighted score: 60% short-term (1h), 40% medium-term (24h)
  // Map each to 0-9 range
  const shortTermScore = Math.min(9, Math.max(0, Math.round((change1h + 10) / 3)));
  const medTermScore = Math.min(9, Math.max(0, Math.round((change24h + 20) / 6)));

  return Math.min(9, Math.round(shortTermScore * 0.6 + medTermScore * 0.4));
}

function fmtK(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toFixed(0);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs();

  console.log('BirdEye Scouting Report Generator');
  console.log(`  Key:           ${opts.apiKey.substring(0, 8)}...`);
  console.log(`  Output:        ${opts.out}`);
  console.log(`  MCap range:    $${fmtK(opts.minMcap)} – $${fmtK(opts.maxMcap)}`);
  console.log(`  Min liquidity: $${fmtK(opts.minLiquidity)}`);
  console.log(`  Min volume:    $${fmtK(opts.minVolume)}`);
  console.log(`  Min holders:   ${opts.minHolders}`);
  console.log(`  Scan limit:    ${opts.scanLimit}`);
  console.log(`  Report limit:  ${opts.limit}`);
  console.log('');

  const bird = createBirdEyeClient(opts.apiKey);

  // -------------------------------------------------------------------------
  // Step 1: Fetch trending tokens by 24h volume
  // -------------------------------------------------------------------------
  console.log('Step 1: Fetching trending tokens...');

  const PAGE_SIZE = 20; // BirdEye max per request
  const trending = [];

  for (let offset = 0; offset < opts.scanLimit; offset += PAGE_SIZE) {
    const limit = Math.min(PAGE_SIZE, opts.scanLimit - offset);
    const { ok, data, error } = await bird.getTrending({ offset, limit });

    if (!ok || !data) {
      if (offset === 0) {
        console.error(`  Failed to fetch trending tokens: ${error || 'unknown error'}`);
        console.error('  Check your BirdEye API key and try again.');
        process.exit(1);
      }
      console.log(`  Page at offset ${offset} failed, continuing with ${trending.length} tokens`);
      break;
    }

    const page = Array.isArray(data) ? data : (data.tokens || data.items || []);
    trending.push(...page);
    console.log(`  Fetched ${page.length} tokens (offset ${offset}, total ${trending.length})`);

    if (page.length < limit) break; // no more results
    if (trending.length >= opts.scanLimit) break;
    await sleep(200);
  }

  if (trending.length === 0) {
    console.error('  No tokens returned. The API response may have changed — check BirdEye docs.');
    process.exit(1);
  }

  // -------------------------------------------------------------------------
  // Step 2: Fetch detailed data for each token, apply basic filters
  // -------------------------------------------------------------------------
  console.log('Step 2: Fetching token details and filtering...');

  const candidates = [];

  for (const token of trending) {
    const mint = token.address || token.mint;
    if (!mint) continue;

    const sym = token.symbol || mint.slice(0, 8);

    // Fetch overview
    const { ok: ovOk, data: overview } = await bird.getTokenOverview(mint);
    if (!ovOk || !overview) {
      console.log(`  ${sym.padEnd(10)} skip — no overview data`);
      await sleep(200);
      continue;
    }

    // Basic filters
    const mcap = overview.mc || overview.marketCap || 0;
    const liquidity = overview.liquidity || 0;
    const volume24h = overview.v24hUSD || overview.volume24hUsd || 0;
    const holders = overview.holder || 0;

    if (mcap < opts.minMcap || mcap > opts.maxMcap) {
      console.log(`  ${sym.padEnd(10)} skip — mcap $${fmtK(mcap)} outside range`);
      await sleep(200);
      continue;
    }
    if (liquidity < opts.minLiquidity) {
      console.log(`  ${sym.padEnd(10)} skip — liquidity $${fmtK(liquidity)} too low`);
      await sleep(200);
      continue;
    }
    if (volume24h < opts.minVolume) {
      console.log(`  ${sym.padEnd(10)} skip — volume $${fmtK(volume24h)} too low`);
      await sleep(200);
      continue;
    }
    if (holders < opts.minHolders) {
      console.log(`  ${sym.padEnd(10)} skip — ${holders} holders too few`);
      await sleep(200);
      continue;
    }

    candidates.push({ mint, sym, overview });
    console.log(`  ${sym.padEnd(10)} pass — mcap $${fmtK(mcap)}, liq $${fmtK(liquidity)}, vol $${fmtK(volume24h)}, ${holders} holders`);
    await sleep(200);
  }

  console.log(`  ${candidates.length} tokens passed filters`);

  if (candidates.length === 0) {
    console.log('\nNo tokens passed filters. Try relaxing --min-mcap, --min-liquidity, or --min-volume.');
    process.exit(0);
  }

  // -------------------------------------------------------------------------
  // Step 3: Score each candidate (OHLCV for price action, security check)
  // -------------------------------------------------------------------------
  console.log('Step 3: Scoring candidates...');

  const scored = [];

  for (const { mint, sym, overview } of candidates) {
    // Fetch OHLCV (hourly, last 24h)
    const { ok: ohlcvOk, data: ohlcvData } = await bird.getOHLCV(mint);
    const candles = ohlcvOk ? (Array.isArray(ohlcvData) ? ohlcvData : (ohlcvData?.items || [])) : [];

    // Fetch security
    const { ok: secOk, data: secData } = await bird.getTokenSecurity(mint);

    // Score each category
    const priceAction = scorePriceAction(candles);
    const security = scoreSecurity(secOk ? secData : null);
    const liquidityAnalysis = scoreLiquidity(overview);
    const momentumSignal = calculateMomentum(overview);

    const totalScore = priceAction.score + security.score + liquidityAnalysis.score;
    const maxScore = 100;

    let grade;
    if (totalScore >= 90) grade = 'A';
    else if (totalScore >= 70) grade = 'B';
    else if (totalScore >= 50) grade = 'C';
    else grade = 'D';

    console.log(`  ${sym.padEnd(10)} score: ${totalScore}/100 (${grade}) — PA:${priceAction.score}/40  Sec:${security.score}/20  Liq:${liquidityAnalysis.score}/40  Mom:${momentumSignal}`);

    scored.push({
      mint,
      symbol: overview.symbol || sym,
      name: overview.name || sym,
      logoURI: overview.logoURI || null,
      decimals: overview.decimals || 9,
      price: overview.price || 0,
      marketCap: overview.mc || overview.marketCap || 0,
      liquidity: overview.liquidity || 0,
      holder: overview.holder || 0,
      volume24hUsd: overview.v24hUSD || overview.volume24hUsd || 0,
      score: totalScore,
      maxScore,
      grade,
      momentumSignal,
      priceAction,
      security,
      liquidityAnalysis
    });

    await sleep(300);
  }

  // -------------------------------------------------------------------------
  // Step 4: Filter to B+ grades, sort by score, write output
  // -------------------------------------------------------------------------
  console.log('Step 4: Building report...');

  const report = scored
    .filter(t => t.score >= 70)               // B grade or higher
    .sort((a, b) => b.score - a.score)         // best first
    .slice(0, opts.limit);

  if (report.length === 0) {
    console.log('\nNo tokens scored B or higher. Try relaxing filters or scanning more tokens (--scan-limit).');

    // Still write all scored tokens so the user can inspect scores
    const allOut = opts.out.replace('.json', '-all.json');
    fs.writeFileSync(allOut, JSON.stringify(scored, null, 2));
    console.log(`  All ${scored.length} scored tokens written to ${allOut} for inspection.`);
    process.exit(0);
  }

  fs.writeFileSync(opts.out, JSON.stringify(report, null, 2));

  console.log(`\nReport: ${report.length} tokens written to ${opts.out}`);
  console.log('──────────────────────────────────────────');
  for (const t of report) {
    console.log(`  ${t.grade} ${t.score.toString().padStart(3)}/100  ${t.symbol.padEnd(10)} $${t.price.toPrecision(4).padEnd(10)} mcap:$${fmtK(t.marketCap).padEnd(6)} liq:$${fmtK(t.liquidity).padEnd(6)} mom:${t.momentumSignal}`);
  }
  console.log('──────────────────────────────────────────');
  console.log(`\nUse with auto-trader:`);
  console.log(`  node examples/auto-trader.js YOUR_JUICE_API_KEY --report-file ${opts.out}`);
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
