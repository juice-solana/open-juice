#!/usr/bin/env node

/**
 * Summary & Suggestions — Wallet PNL Summary + Upside Analysis
 *
 * For each active wallet:
 *   1. Fetches PNL from the Juice API
 *   2. Pulls OHLCV chart data from BirdEye for the trading period
 *   3. Analyzes price action to assess continued upside potential
 *
 * Usage:
 *   node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY>
 *   node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY> --wallet <ID>
 *   node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY> --lookback 12
 *   node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY> --json
 *
 * Requirements: Node.js 18+
 */

const JUICE_BASE = 'https://api.juiceeverything.com/api/mm-api';
const BIRDEYE_BASE = 'https://public-api.birdeye.so';

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { juiceKey: null, birdeyeKey: null, walletId: null, lookback: 8, json: false };

  let positionalIdx = 0;
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--wallet': opts.walletId = args[++i]; break;
      case '--lookback': opts.lookback = parseFloat(args[++i]) || 8; break;
      case '--json': opts.json = true; break;
      default:
        if (!args[i].startsWith('--')) {
          if (positionalIdx === 0) opts.juiceKey = args[i];
          else if (positionalIdx === 1) opts.birdeyeKey = args[i];
          positionalIdx++;
        }
    }
  }

  if (!opts.juiceKey || !opts.birdeyeKey) {
    console.log('Summary & Suggestions — wallet PNL + upside analysis\n');
    console.log('Usage:');
    console.log('  node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY>');
    console.log('  node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY> --wallet <ID>');
    console.log('  node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY> --lookback 12');
    console.log('  node examples/summary_and_suggestions.js <JUICE_API_KEY> <BIRDEYE_API_KEY> --json\n');
    console.log('Options:');
    console.log('  --wallet <ID>       Analyze a single wallet instead of all');
    console.log('  --lookback <HOURS>  Chart lookback period in hours (default 8)');
    console.log('  --json              Output raw JSON instead of formatted text');
    process.exit(1);
  }

  return opts;
}

// ---------------------------------------------------------------------------
// Juice API Client
// ---------------------------------------------------------------------------

function createJuiceClient(apiKey) {
  async function request(method, urlPath) {
    const res = await fetch(`${JUICE_BASE}${urlPath}`, {
      method,
      headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' }
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, data };
  }

  return {
    getTokens: () => request('GET', '/tokens'),
    getPnl: (id) => request('GET', `/tokens/${id}/pnl`),
    getBalances: (id) => request('GET', `/tokens/${id}/balances`)
  };
}

// ---------------------------------------------------------------------------
// BirdEye OHLCV Client
// ---------------------------------------------------------------------------

/**
 * Pick the best candle interval for the trading period.
 * Aims for 50-200 candles to give enough resolution without flooding.
 */
function pickInterval(tradingMinutes) {
  if (tradingMinutes <= 30)    return { type: '1m',  minutes: 1 };
  if (tradingMinutes <= 120)   return { type: '5m',  minutes: 5 };
  if (tradingMinutes <= 480)   return { type: '15m', minutes: 15 };
  if (tradingMinutes <= 1440)  return { type: '1H',  minutes: 60 };
  if (tradingMinutes <= 4320)  return { type: '4H',  minutes: 240 };
  return { type: '1D', minutes: 1440 };
}

async function fetchOHLCV(birdeyeKey, mint, timeFrom, timeTo) {
  const tradingMinutes = (timeTo - timeFrom) / 60;
  const interval = pickInterval(tradingMinutes);

  const params = new URLSearchParams({
    address: mint,
    type: interval.type,
    time_from: String(timeFrom),
    time_to: String(timeTo),
    currency: 'usd'
  });

  const url = `${BIRDEYE_BASE}/defi/v3/ohlcv?${params}`;
  const res = await fetch(url, {
    headers: { 'X-API-KEY': birdeyeKey, 'x-chain': 'solana' }
  });

  const json = await res.json().catch(() => null);

  if (!json?.success || !json?.data?.items?.length) {
    return { candles: [], interval };
  }

  // BirdEye v3 returns: o, h, l, c, v, v_usd, unix_time
  const candles = json.data.items.map(item => ({
    open:   item.o,
    high:   item.h,
    low:    item.l,
    close:  item.c,
    volume: item.v,
    time:   item.unix_time
  }));

  return { candles, interval };
}

// ---------------------------------------------------------------------------
// Technical Analysis
// ---------------------------------------------------------------------------

function analyzeCandles(candles) {
  if (!candles || candles.length < 3) {
    return { trend: 'insufficient data', score: 0, signals: [] };
  }

  const signals = [];
  const closes = candles.map(c => c.close);
  const highs = candles.map(c => c.high);
  const lows = candles.map(c => c.low);
  const volumes = candles.map(c => c.volume || 0);

  const first = closes[0];
  const last = closes[closes.length - 1];
  const high = Math.max(...highs);
  const low = Math.min(...lows);

  // Overall return
  const totalReturn = (last - first) / first;

  // Trend: split candles into halves and compare
  const halfIdx = Math.floor(closes.length / 2);
  const firstHalfAvg = closes.slice(0, halfIdx).reduce((a, b) => a + b, 0) / halfIdx;
  const secondHalfAvg = closes.slice(halfIdx).reduce((a, b) => a + b, 0) / (closes.length - halfIdx);
  const trendStrength = (secondHalfAvg - firstHalfAvg) / firstHalfAvg;

  // Recent momentum: last 20% of candles vs rest
  const recentIdx = Math.max(1, Math.floor(closes.length * 0.8));
  const recentAvg = closes.slice(recentIdx).reduce((a, b) => a + b, 0) / (closes.length - recentIdx);
  const olderAvg = closes.slice(0, recentIdx).reduce((a, b) => a + b, 0) / recentIdx;
  const recentMomentum = (recentAvg - olderAvg) / olderAvg;

  // Price position: where is price relative to its range?
  const pricePosition = high === low ? 0.5 : (last - low) / (high - low);

  // Volume trend: compare recent vs early volume
  const volHalf = Math.floor(volumes.length / 2);
  const earlyVol = volumes.slice(0, volHalf).reduce((a, b) => a + b, 0) / volHalf || 1;
  const lateVol = volumes.slice(volHalf).reduce((a, b) => a + b, 0) / (volumes.length - volHalf) || 1;
  const volTrend = (lateVol - earlyVol) / earlyVol;

  // Higher lows check (bullish structure)
  let higherLows = 0;
  const chunkSize = Math.max(1, Math.floor(candles.length / 4));
  const chunkLows = [];
  for (let i = 0; i < 4; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, lows.length);
    if (start >= lows.length) break;
    chunkLows.push(Math.min(...lows.slice(start, end)));
  }
  for (let i = 1; i < chunkLows.length; i++) {
    if (chunkLows[i] > chunkLows[i - 1]) higherLows++;
  }

  // Scoring: 0-100 upside score
  let score = 50; // neutral start

  // Trend contribution (+/- 20)
  if (trendStrength > 0.10) { score += 20; signals.push('Strong uptrend'); }
  else if (trendStrength > 0.03) { score += 10; signals.push('Mild uptrend'); }
  else if (trendStrength < -0.10) { score -= 20; signals.push('Strong downtrend'); }
  else if (trendStrength < -0.03) { score -= 10; signals.push('Mild downtrend'); }
  else { signals.push('Sideways trend'); }

  // Recent momentum (+/- 15)
  if (recentMomentum > 0.05) { score += 15; signals.push('Accelerating'); }
  else if (recentMomentum > 0.01) { score += 5; signals.push('Steady momentum'); }
  else if (recentMomentum < -0.05) { score -= 15; signals.push('Decelerating'); }
  else if (recentMomentum < -0.01) { score -= 5; signals.push('Slowing momentum'); }

  // Price position (+/- 10)
  if (pricePosition > 0.75) { score += 10; signals.push('Near highs'); }
  else if (pricePosition < 0.25) { score -= 10; signals.push('Near lows'); }

  // Volume confirmation (+/- 10)
  if (volTrend > 0.3 && trendStrength > 0) { score += 10; signals.push('Volume confirms uptrend'); }
  else if (volTrend < -0.3 && trendStrength > 0) { score -= 5; signals.push('Volume fading on uptrend'); }
  else if (volTrend > 0.3 && trendStrength < 0) { score -= 5; signals.push('Volume confirms downtrend'); }

  // Higher lows structure (+/- 5)
  if (higherLows >= 2) { score += 5; signals.push('Higher lows forming'); }

  score = Math.max(0, Math.min(100, score));

  let trend;
  if (score >= 70) trend = 'bullish';
  else if (score >= 55) trend = 'lean bullish';
  else if (score >= 45) trend = 'neutral';
  else if (score >= 30) trend = 'lean bearish';
  else trend = 'bearish';

  return {
    trend,
    score,
    signals,
    stats: {
      totalReturn: (totalReturn * 100).toFixed(2) + '%',
      trendStrength: (trendStrength * 100).toFixed(2) + '%',
      recentMomentum: (recentMomentum * 100).toFixed(2) + '%',
      pricePosition: (pricePosition * 100).toFixed(0) + '%',
      volumeTrend: (volTrend * 100).toFixed(0) + '%',
      periodHigh: high,
      periodLow: low,
      currentPrice: last
    }
  };
}

function getVerdict(analysis) {
  if (analysis.trend === 'insufficient data') {
    return { verdict: 'HOLD', reason: 'Not enough chart data to analyze.' };
  }

  if (analysis.score >= 70) {
    return { verdict: 'UPSIDE', reason: 'Strong technicals — trend, momentum, and structure all favor continued upside.' };
  }
  if (analysis.score >= 55) {
    return { verdict: 'LIKELY UPSIDE', reason: 'Positive trend with some supporting signals. Moderate confidence in continued upside.' };
  }
  if (analysis.score >= 45) {
    return { verdict: 'NEUTRAL', reason: 'Mixed signals. Price action is inconclusive — could go either way.' };
  }
  if (analysis.score >= 30) {
    return { verdict: 'CAUTION', reason: 'Weakening price action. Consider tightening stop-loss or taking partial profits.' };
  }
  return { verdict: 'EXIT', reason: 'Bearish structure. Trend, momentum, and volume all point lower.' };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function formatUsd(n) {
  if (n == null) return '---';
  const sign = n >= 0 ? '+' : '';
  if (Math.abs(n) >= 1000000) return `${sign}$${(n / 1000000).toFixed(1)}M`;
  if (Math.abs(n) >= 1000) return `${sign}$${(n / 1000).toFixed(1)}K`;
  return `${sign}$${n.toFixed(2)}`;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Pretty Print
// ---------------------------------------------------------------------------

function pad(str, len, align) {
  str = String(str);
  if (str.length >= len) return str.slice(0, len);
  const diff = len - str.length;
  return align === 'right' ? ' '.repeat(diff) + str : str + ' '.repeat(diff);
}

function verdictIcon(v) {
  return { 'UPSIDE': '[+]', 'LIKELY UPSIDE': '[+]', 'NEUTRAL': '[~]', 'CAUTION': '[!]', 'EXIT': '[X]', 'HOLD': '[?]' }[v] || '[?]';
}

function printTable(results) {
  const W = 86; // total table width
  const sep = '─'.repeat(W);
  const doubSep = '═'.repeat(W);

  console.log('');
  console.log(doubSep);
  console.log(pad('  WALLET SUMMARY & SUGGESTIONS', W));
  console.log(doubSep);

  // Overview table header
  console.log('');
  console.log(
    '  ' +
    pad('Token', 12) +
    pad('PNL', 12, 'right') +
    pad('PNL %', 9, 'right') +
    pad('Price', 14, 'right') +
    pad('Score', 8, 'right') +
    pad('Trend', 14, 'right') +
    '  Verdict'
  );
  console.log('  ' + '─'.repeat(W - 4));

  for (const r of results) {
    const sym = pad(r.symbol.toUpperCase(), 12);
    const pnl = pad(r.pnl ? formatUsd(r.pnl.totalUsd) : '---', 12, 'right');
    const pnlPct = pad(r.pnl ? `${r.pnl.totalPercent?.toFixed(1)}%` : '---', 9, 'right');
    const price = pad(r.chart.currentPrice ? `$${r.chart.currentPrice.toPrecision(4)}` : '---', 14, 'right');
    const score = pad(r.analysis.score > 0 ? `${r.analysis.score}/100` : '---', 8, 'right');
    const trend = pad(r.analysis.trend.toUpperCase(), 14, 'right');
    const icon = verdictIcon(r.analysis.verdict);

    console.log(`  ${sym}${pnl}${pnlPct}${price}${score}${trend}  ${icon}`);
  }

  // Detail cards
  for (const r of results) {
    console.log('');
    console.log('  ' + sep);
    console.log(`  ${r.symbol.toUpperCase()}  ${r.mint.slice(0, 8)}...${r.mint.slice(-4)}`);
    console.log('  ' + sep);

    // Two-column layout: left = PNL & balances, right = chart stats
    const left = [];
    const right = [];

    left.push(`Wallet:   ${r.publicKey.slice(0, 8)}...${r.publicKey.slice(-4)}`);
    left.push(`Status:   ${r.isActive ? 'Active' : 'Inactive'}`);
    left.push(`Lookback: ${r.lookbackHours}h`);
    left.push('');

    if (r.pnl) {
      left.push(`PNL:        ${formatUsd(r.pnl.totalUsd)} (${r.pnl.totalPercent?.toFixed(1)}%)`);
      left.push(`  Realized:   ${formatUsd(r.pnl.realizedUsd)}`);
      left.push(`  Unrealized: ${formatUsd(r.pnl.unrealizedUsd)}`);
    } else {
      left.push('PNL:        unavailable');
    }

    if (r.balances) {
      left.push(`SOL:        ${r.balances.solBalance}`);
      left.push(`Tokens:     ${r.balances.tokenBalance}`);
    }

    right.push(`Chart: ${r.chart.candles} candles (${r.chart.interval})`);
    if (r.chart.currentPrice) {
      right.push(`Price:    $${r.chart.currentPrice.toPrecision(4)}`);
      right.push(`Range:    $${r.chart.periodLow.toPrecision(4)} – $${r.chart.periodHigh.toPrecision(4)}`);
      right.push(`Return:   ${r.chart.totalReturn}`);
      right.push(`Position: ${r.chart.pricePosition} of range`);
      right.push(`Trend:    ${r.chart.trendStrength}`);
      right.push(`Momentum: ${r.chart.recentMomentum}`);
      right.push(`Volume:   ${r.chart.volumeTrend} trend`);
    } else {
      right.push('(no chart data)');
    }

    const rows = Math.max(left.length, right.length);
    const colW = 38;
    for (let i = 0; i < rows; i++) {
      const l = pad(left[i] || '', colW);
      const rv = right[i] || '';
      console.log(`    ${l}  ${rv}`);
    }

    // Verdict box
    const icon = verdictIcon(r.analysis.verdict);
    console.log('');
    console.log(`    ${icon} ${r.analysis.verdict}`);
    if (r.analysis.signals.length > 0) {
      console.log(`        Signals: ${r.analysis.signals.join(', ')}`);
    }
    console.log(`        ${r.analysis.reason}`);
  }

  // Portfolio summary
  if (results.length > 1) {
    console.log('');
    console.log('  ' + doubSep.slice(2));
    console.log('  PORTFOLIO');
    console.log('  ' + doubSep.slice(2));

    const totalPnl = results.reduce((sum, r) => sum + (r.pnl?.totalUsd || 0), 0);
    const totalPct = results.filter(r => r.pnl).length > 0
      ? results.reduce((sum, r) => sum + (r.pnl?.totalPercent || 0), 0) / results.filter(r => r.pnl).length
      : 0;
    const upside = results.filter(r => ['UPSIDE', 'LIKELY UPSIDE'].includes(r.analysis.verdict));
    const neutral = results.filter(r => r.analysis.verdict === 'NEUTRAL');
    const caution = results.filter(r => ['CAUTION', 'EXIT'].includes(r.analysis.verdict));
    const hold = results.filter(r => r.analysis.verdict === 'HOLD');

    console.log('');
    console.log(`    Total PNL:   ${formatUsd(totalPnl)} (avg ${totalPct.toFixed(1)}%)`);
    console.log(`    Positions:   ${results.length}`);
    console.log('');

    if (upside.length > 0)
      console.log(`    [+] Upside:  ${upside.map(r => r.symbol.toUpperCase()).join(', ')}`);
    if (neutral.length > 0)
      console.log(`    [~] Neutral: ${neutral.map(r => r.symbol.toUpperCase()).join(', ')}`);
    if (caution.length > 0)
      console.log(`    [!] Caution: ${caution.map(r => r.symbol.toUpperCase()).join(', ')}`);
    if (hold.length > 0)
      console.log(`    [?] Hold:    ${hold.map(r => r.symbol.toUpperCase()).join(', ')}`);

    console.log('');
  }

  console.log(doubSep);
  console.log('');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs();
  const juice = createJuiceClient(opts.juiceKey);

  // Fetch all wallets
  const { ok, data: tokensRes } = await juice.getTokens();
  if (!ok || !tokensRes?.data) {
    console.error('Failed to fetch wallets:', tokensRes?.message || 'unknown error');
    process.exit(1);
  }

  // Filter to active wallets with a mint assigned
  let wallets = tokensRes.data.filter(w => w.mint && w.isActive);

  if (opts.walletId) {
    wallets = wallets.filter(w => w.id === opts.walletId);
    if (wallets.length === 0) {
      // Also check inactive wallets if they specified an ID
      const target = tokensRes.data.find(w => w.id === opts.walletId);
      if (target && target.mint) {
        wallets = [target];
      } else {
        console.error(`Wallet ${opts.walletId} not found or has no mint assigned.`);
        process.exit(1);
      }
    }
  }

  if (wallets.length === 0) {
    console.log('No active wallets with tokens to analyze.');
    console.log('Start the auto-trader first, or specify a wallet ID with --wallet.');
    process.exit(0);
  }

  console.log(`\nAnalyzing ${wallets.length} wallet${wallets.length > 1 ? 's' : ''}...\n`);

  const results = [];

  for (const wallet of wallets) {
    const sym = wallet.symbol || wallet.mint.slice(0, 8);

    // Fetch PNL
    const { data: pnlRes } = await juice.getPnl(wallet.id);
    const pnl = pnlRes?.data?.pnl || null;

    // Fetch balances
    const { data: balRes } = await juice.getBalances(wallet.id);
    const balances = balRes?.data || null;

    // Determine trading period using lookback
    const timeTo = Math.floor(Date.now() / 1000);
    const timeFrom = timeTo - (opts.lookback * 60 * 60);

    // Fetch OHLCV from BirdEye
    const { candles, interval } = await fetchOHLCV(opts.birdeyeKey, wallet.mint, timeFrom, timeTo);

    // Analyze
    const analysis = analyzeCandles(candles);
    const { verdict, reason } = getVerdict(analysis);

    results.push({
      walletId: wallet.id,
      publicKey: wallet.publicKey,
      mint: wallet.mint,
      symbol: sym,
      isActive: wallet.isActive,
      lookbackHours: opts.lookback,
      pnl: pnl ? {
        realizedUsd: pnl.realizedUsd,
        unrealizedUsd: pnl.unrealizedUsd,
        totalUsd: pnl.totalUsd,
        totalPercent: pnl.totalPercent
      } : null,
      balances: balances ? {
        solBalance: balances.solBalance,
        tokenBalance: balances.tokenBalances?.[0]?.balance || 0
      } : null,
      chart: {
        candles: candles.length,
        interval: interval.type,
        ...analysis.stats
      },
      analysis: {
        trend: analysis.trend,
        score: analysis.score,
        signals: analysis.signals,
        verdict,
        reason
      }
    });

    await sleep(500); // Rate limit
  }

  // Output
  if (opts.json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  // Pretty print
  printTable(results);
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
