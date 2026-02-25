#!/usr/bin/env node

/**
 * Auto-Trader — Automated MM Token Rotation Engine
 *
 * Maintains N active wallets, sells positions when they hit a PNL target,
 * and fills empty slots from the latest scouting report. Pure HTTP client —
 * talks exclusively to the MM API.
 *
 * Usage:
 *   node examples/auto-trader.js <API_KEY> [BASE_URL]
 *   node examples/auto-trader.js <API_KEY> --dry-run --once
 *   node examples/auto-trader.js <API_KEY> --wallets 3 --target 200
 *   node examples/auto-trader.js <API_KEY> --interval 5 --max-crowd 0.25
 *   node examples/auto-trader.js <API_KEY> --cooldown 60
 *   node examples/auto-trader.js <API_KEY> --state-file ./my-state.json
 */

const fs = require('fs');
const path = require('path');

// CLI Parsing

function parseArgs() {
  const args = process.argv.slice(2);

  const opts = {
    apiKey: null,
    baseUrl: 'https://api.juiceeverything.com',
    wallets: 5,
    target: 150,
    interval: 3,
    maxCrowd: 0.35,
    cooldown: 30,
    slPct: null,        // null = auto from volatility, or fixed override (0-1)
    tpPct: null,        // null = auto from momentum/score, or fixed override (0-1)
    reportFile: null,   // null = use API scouting report, or path to custom JSON
    stateFile: path.resolve(process.cwd(), 'auto-trader-state.json'),
    dryRun: false,
    once: false
  };

  // First positional arg is API key, second (optional) is base URL
  let positionalIdx = 0;
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--wallets': opts.wallets = parseInt(args[++i]) || 5; break;
      case '--target': opts.target = parseFloat(args[++i]) || 150; break;
      case '--interval': opts.interval = parseInt(args[++i]) || 3; break;
      case '--max-crowd': opts.maxCrowd = parseFloat(args[++i]) || 0.35; break;
      case '--cooldown': opts.cooldown = parseInt(args[++i]) || 30; break;
      case '--sl-pct': opts.slPct = parseFloat(args[++i]) || null; break;
      case '--tp-pct': opts.tpPct = parseFloat(args[++i]) || null; break;
      case '--report-file': opts.reportFile = path.resolve(args[++i]); break;
      case '--state-file': opts.stateFile = path.resolve(args[++i]); break;
      case '--dry-run': opts.dryRun = true; break;
      case '--once': opts.once = true; break;
      default:
        if (!args[i].startsWith('--')) {
          if (positionalIdx === 0) opts.apiKey = args[i];
          else if (positionalIdx === 1) opts.baseUrl = args[i];
          positionalIdx++;
        }
    }
  }

  if (!opts.apiKey) {
    console.error('Usage: node scripts/auto-trader.js <API_KEY> [BASE_URL] [options]');
    console.error('  --wallets N       Max active wallets (default 5)');
    console.error('  --target N        PNL target in USD (default 150)');
    console.error('  --interval N      Polling interval in minutes (default 3)');
    console.error('  --max-crowd N     Max overcrowding level 0-1 (default 0.35)');
    console.error('  --cooldown N      Cooldown minutes after exit (default 30)');
    console.error('  --sl-pct N        Fixed stop-loss % as decimal, e.g. 0.40 = -40% (default: auto)');
    console.error('  --tp-pct N        Fixed take-profit % as decimal, e.g. 0.30 = +30% (default: auto)');
    console.error('  --report-file PATH Use a custom JSON report instead of the API scouting report');
    console.error('  --state-file PATH Local state file (default ./auto-trader-state.json)');
    console.error('  --dry-run         Log actions without executing');
    console.error('  --once            Single cycle, no loop');
    process.exit(1);
  }

  return opts;
}

// ---------------------------------------------------------------------------
// API Client
// ---------------------------------------------------------------------------

function createClient(apiKey, baseUrl) {
  const apiBase = `${baseUrl}/api/mm-api`;
  const headers = {
    'X-API-Key': apiKey,
    'Content-Type': 'application/json'
  };

  async function request(method, urlPath, body) {
    const url = `${apiBase}${urlPath}`;
    const fetchOpts = { method, headers };
    if (body) fetchOpts.body = JSON.stringify(body);

    const res = await fetch(url, fetchOpts);
    const data = await res.json().catch(() => null);
    return { status: res.status, data, ok: res.ok };
  }

  return {
    getTokens: () => request('GET', '/tokens'),
    createToken: (body) => request('POST', '/tokens', body),
    editToken: (id, body) => request('PUT', `/tokens/${id}`, body),
    getBalances: (id) => request('GET', `/tokens/${id}/balances`),
    getPnl: (id) => request('GET', `/tokens/${id}/pnl`),
    sellAll: (id, outputMint) => request('POST', `/tokens/${id}/sell-all`, { outputMint }),
    placeBuy: (id, solAmount) => request('POST', `/tokens/${id}/buy`, { solAmount }),
    getMintDetails: (mint) => request('GET', `/mints/${mint}`),
    getScoutingReport: () => request('GET', '/scouting-report')
  };
}

// State Management

function loadState(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (err) {
    console.error('  Warning: Could not load state file, starting fresh:', err.message);
  }
  return {
    wallets: [],
    cooldowns: {},
    exitLog: [],
    totalRealizedPnl: 0,
    cycleCount: 0
  };
}

function saveState(filePath, state) {
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2));
}

function isCoolingDown(state, mint, cooldownMinutes) {
  const expiry = state.cooldowns[mint];
  if (!expiry) return false;
  if (new Date(expiry) > new Date()) return true;
  // Expired — clean up
  delete state.cooldowns[mint];
  return false;
}

function addCooldown(state, mint, cooldownMinutes) {
  state.cooldowns[mint] = new Date(Date.now() + cooldownMinutes * 60 * 1000).toISOString();
}

// ---------------------------------------------------------------------------
// SL/TP Calculation
// ---------------------------------------------------------------------------

/**
 * Calculate SL/TP for a market-making strategy.
 *
 * Key insight: wallets start with SOL only. The MM bot buys on 2-sigma
 * dips (price drops), so the cost basis will be BELOW the current price.
 * Price dropping is the ENTRY condition, not something to stop-loss on.
 *
 * SL — Very wide. Must be below the normal accumulation zone so the bot
 *       has room to buy dips. Only triggers on true capitulation.
 *       Driven by the token's hourly ATR (volatility).
 *
 * TP — Above current price. Since the bot accumulates lower, price
 *       recovering above current = profit. Driven by momentum + score.
 */
function calculateSlTp(token, opts = {}) {
  const momentum = token.momentumSignal || 0;
  const score = token.score || 70;
  const price = token.price;
  const atr = token.priceAction?.avgATRPercent || 5;

  if (!price || price <= 0) return null;

  // SL: use fixed override if provided, otherwise auto from volatility
  let slPct;
  if (opts.slPct) {
    slPct = opts.slPct;
  } else {
    // Auto: wider for more volatile tokens
    // The bot buys 2-sigma dips, so SL must be well beyond that zone
    if (atr >= 8)      slPct = 0.50;   // extreme volatility — 50% cushion
    else if (atr >= 5) slPct = 0.40;   // high volatility
    else if (atr >= 3) slPct = 0.35;   // moderate volatility
    else               slPct = 0.25;   // low volatility
  }

  // TP: use fixed override if provided, otherwise auto from momentum + score
  let tpPct;
  if (opts.tpPct) {
    tpPct = opts.tpPct;
  } else {
    // Auto: higher momentum = more aggressive target
    // Bot's cost basis is below current, so recovery above current = profit
    if (momentum >= 7 && score >= 85)      tpPct = 0.40;
    else if (momentum >= 7)                 tpPct = 0.35;
    else if (momentum >= 4 && score >= 85)  tpPct = 0.30;
    else if (momentum >= 4)                 tpPct = 0.25;
    else                                     tpPct = 0.20;
  }

  return {
    takeProfitPrice: parseFloat((price * (1 + tpPct)).toPrecision(6)),
    stopLossPrice: parseFloat((price * (1 - slPct)).toPrecision(6)),
    tpPct,
    slPct
  };
}

// Formatting

function formatUsd(n) {
  if (n == null) return '---';
  const sign = n >= 0 ? '+' : '';
  if (Math.abs(n) >= 1000000) return `${sign}$${(n / 1000000).toFixed(1)}M`;
  if (Math.abs(n) >= 1000) return `${sign}$${(n / 1000).toFixed(1)}K`;
  return `${sign}$${n.toFixed(2)}`;
}

function formatDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// Main Cycle

async function runCycle(client, state, opts) {
  state.cycleCount++;
  const cycleTime = new Date();
  console.log(`\n[${cycleTime.toISOString()}] Cycle #${state.cycleCount}${opts.dryRun ? ' (DRY RUN)' : ''}`);

  // -----------------------------------------------------------------------
  // Phase 1: Fetch wallets from API
  // -----------------------------------------------------------------------
  const { data: tokensRes, ok: tokensOk } = await client.getTokens();
  if (!tokensOk || !tokensRes?.data) {
    console.error('  Failed to fetch wallets:', tokensRes?.message);
    return;
  }

  const apiWallets = tokensRes.data;

  // Sync state with API — add any wallets from API not in local state
  for (const w of apiWallets) {
    if (!state.wallets.find(sw => sw.id === w.id)) {
      state.wallets.push({
        id: w.id,
        publicKey: w.publicKey,
        mint: w.mint || null,
        symbol: w.symbol || null,
        enteredAt: w.mint && w.isActive ? w.createdAt : null,
        entryPrice: null,
        stopLossPrice: w.stopLossPrice || null,
        takeProfitPrice: w.takeProfitPrice || null,
        status: w.isActive && w.mint ? 'active' : 'idle',
        mintHistory: w.mint ? [w.mint] : []
      });
    } else {
      // Update status from API (in case MM bot triggered SL)
      const sw = state.wallets.find(s => s.id === w.id);
      if (!w.isActive && sw.status === 'active') {
        // Bot deactivated this wallet (SL/TP triggered externally)
        console.log(`  ${(sw.symbol || sw.mint || '').padEnd(10)} deactivated externally (${w.deactivationReason || 'unknown'})`);
        if (!sw.mintHistory) sw.mintHistory = [];
        if (sw.mint && !sw.mintHistory.includes(sw.mint)) sw.mintHistory.push(sw.mint);
        sw.status = 'idle';
        sw.mint = null;
        sw.symbol = null;
      }
    }
  }

  // Remove state entries for wallets no longer in API (archived)
  state.wallets = state.wallets.filter(sw => apiWallets.some(aw => aw.id === sw.id));

  // Create new wallets if needed
  const walletsNeeded = opts.wallets - state.wallets.length;
  if (walletsNeeded > 0) {
    for (let i = 0; i < walletsNeeded; i++) {
      if (opts.dryRun) {
        console.log(`  [DRY RUN] Would create wallet ${i + 1}/${walletsNeeded}`);
        continue;
      }

      const { data: createRes, ok: createOk } = await client.createToken({});
      if (!createOk || !createRes?.data) {
        console.error('  Failed to create wallet:', createRes?.message);
        continue;
      }

      const w = createRes.data;
      console.log(`  Created wallet: ${w.publicKey}`);

      state.wallets.push({
        id: w.id,
        publicKey: w.publicKey,
        privateKey: w.privateKey, // One-time — saved to state file
        mint: null,
        symbol: null,
        enteredAt: null,
        entryPrice: null,
        stopLossPrice: null,
        takeProfitPrice: null,
        status: 'idle',
        mintHistory: []
      });

      saveState(opts.stateFile, state);
      await sleep(500);
    }
  }

  // Phase 2: Check PNL on active wallets
  const activeWallets = state.wallets.filter(w => w.status === 'active' && w.mint);
  const pnlResults = [];

  for (const wallet of activeWallets) {
    const { data: pnlRes, ok: pnlOk } = await client.getPnl(wallet.id);
    if (pnlOk && pnlRes?.data) {
      pnlResults.push({ wallet, pnl: pnlRes.data });
    } else {
      pnlResults.push({ wallet, pnl: null });
    }
    await sleep(500);
  }

  // Phase 3: Sell winners (PNL >= target)
  const sellTargets = pnlResults.filter(
    r => r.pnl && r.pnl.pnl.totalUsd >= opts.target
  );

  for (const { wallet, pnl } of sellTargets) {
    const pnlUsd = pnl.pnl.totalUsd;
    const sym = wallet.symbol || wallet.mint?.slice(0, 8) || '???';

    if (opts.dryRun) {
      console.log(`  [DRY RUN] Would sell ${sym} — PNL: ${formatUsd(pnlUsd)} >= target ${formatUsd(opts.target)}`);
      continue;
    }

    console.log(`  Selling ${sym} — PNL: ${formatUsd(pnlUsd)} (target hit)`);

    const { data: sellRes, ok: sellOk } = await client.sellAll(wallet.id, 'SOL');
    if (!sellOk) {
      console.error(`    Sell failed: ${sellRes?.message}`);
      continue;
    }

    console.log(`    Sold → SOL (tx: ${sellRes.data?.txSignature?.slice(0, 16)}...)`);

    // Deactivate
    await client.editToken(wallet.id, { isActive: false });

    // Update state
    wallet.status = 'idle';
    const exitedMint = wallet.mint;
    const exitedSymbol = wallet.symbol;
    if (!wallet.mintHistory) wallet.mintHistory = [];
    if (!wallet.mintHistory.includes(exitedMint)) wallet.mintHistory.push(exitedMint);
    wallet.mint = null;
    wallet.symbol = null;
    wallet.enteredAt = null;
    wallet.entryPrice = null;
    wallet.stopLossPrice = null;
    wallet.takeProfitPrice = null;

    // Log exit
    state.exitLog.push({
      mint: exitedMint,
      symbol: exitedSymbol,
      pnlUsd: parseFloat(pnlUsd.toFixed(2)),
      exitedAt: new Date().toISOString(),
      reason: 'target-pnl'
    });
    state.totalRealizedPnl += pnlUsd;

    // Cooldown
    addCooldown(state, exitedMint, opts.cooldown);

    saveState(opts.stateFile, state);
    await sleep(1000); // Rate limit: sell-all is Tier 3
  }

  // Phase 4: Fetch scouting report (API or custom file)
  const idleWallets = state.wallets.filter(w => w.status === 'idle');
  if (idleWallets.length === 0) {
    printSummary(state, pnlResults, sellTargets, [], opts);
    saveState(opts.stateFile, state);
    return;
  }

  let report;

  if (opts.reportFile) {
    // Load custom report from local JSON file
    try {
      const raw = JSON.parse(fs.readFileSync(opts.reportFile, 'utf-8'));
      // Support both { tokens: [...] } and bare array [...]
      const tokens = Array.isArray(raw) ? raw : (raw.tokens || []);
      report = { tokens, tokenCount: tokens.length, scannedAt: raw.scannedAt || new Date().toISOString() };
      console.log(`  Report: ${report.tokenCount} tokens from ${opts.reportFile}`);
    } catch (err) {
      console.error(`  Failed to load report file: ${err.message}`);
      printSummary(state, pnlResults, sellTargets, [], opts);
      saveState(opts.stateFile, state);
      return;
    }
  } else {
    // Fetch from API
    const { data: reportRes, ok: reportOk, status: reportStatus } = await client.getScoutingReport();
    if (!reportOk || !reportRes?.data) {
      if (reportStatus === 404) {
        console.log('  No fresh scouting report (>10 min old). Skipping entries.');
      } else {
        console.error('  Failed to fetch scouting report:', reportRes?.message);
      }
      printSummary(state, pnlResults, sellTargets, [], opts);
      saveState(opts.stateFile, state);
      return;
    }
    report = reportRes.data;
    console.log(`  Report: ${report.tokenCount} tokens (${new Date(report.scannedAt).toISOString()})`);
  }

  // Phase 5: Filter candidates
  const activeMints = new Set(state.wallets.filter(w => w.mint).map(w => w.mint));

  let candidates = report.tokens
    .filter(t => !activeMints.has(t.mint))
    .filter(t => !isCoolingDown(state, t.mint, opts.cooldown))
    .sort((a, b) => b.score - a.score);

  // Check overcrowding for top candidates (only as many as we need)
  const slotsToFill = idleWallets.length;
  const approvedCandidates = [];

  for (const token of candidates) {
    if (approvedCandidates.length >= slotsToFill) break;

    const { data: mintRes, ok: mintOk } = await client.getMintDetails(token.mint);
    if (!mintOk) {
      console.log(`    Skip ${token.symbol || token.mint.slice(0, 8)}: mint details unavailable`);
      continue;
    }

    const crowd = mintRes.data?.overcrowdingLevel || 0;
    if (crowd > opts.maxCrowd) {
      console.log(`    Skip ${token.symbol || token.mint.slice(0, 8)}: overcrowded (${(crowd * 100).toFixed(0)}%)`);
      continue;
    }

    approvedCandidates.push(token);
    await sleep(500);
  }

  // Phase 6: Fill empty slots
  // Match candidates to wallets that have never traded that mint (avoids stale BirdEye PNL).
  // If no clean wallet exists, create a new one (up to 25 wallet API limit).
  const entries = [];
  const usedWalletIds = new Set();

  for (const token of approvedCandidates) {
    let assignWallet;

    // Find an idle wallet that has never traded this mint
    const wallet = idleWallets.find(w =>
      !usedWalletIds.has(w.id) &&
      !(w.mintHistory || []).includes(token.mint)
    );

    if (!wallet) {
      // No clean wallet — try to create one if under the 25 limit
      if (state.wallets.length >= 25) {
        console.log(`    Skip ${token.symbol || token.mint.slice(0, 8)}: no clean wallet available (25 wallet limit)`);
        continue;
      }

      if (opts.dryRun) {
        console.log(`  [DRY RUN] Would create new wallet for ${token.symbol || token.mint.slice(0, 8)} (all idle wallets have traded this mint)`);
        continue;
      }

      console.log(`  Creating new wallet for ${token.symbol || token.mint.slice(0, 8)} (all idle wallets have traded this mint)`);
      const { data: createRes, ok: createOk } = await client.createToken({});
      if (!createOk || !createRes?.data) {
        console.error('    Failed to create wallet:', createRes?.message);
        continue;
      }

      const nw = createRes.data;
      console.log(`    Created wallet: ${nw.publicKey}`);

      const newWallet = {
        id: nw.id,
        publicKey: nw.publicKey,
        privateKey: nw.privateKey,
        mint: null,
        symbol: null,
        enteredAt: null,
        entryPrice: null,
        stopLossPrice: null,
        takeProfitPrice: null,
        status: 'idle',
        mintHistory: []
      };
      state.wallets.push(newWallet);
      idleWallets.push(newWallet);
      saveState(opts.stateFile, state);
      await sleep(500);

      // Use the newly created wallet
      usedWalletIds.add(newWallet.id);
      assignWallet = newWallet;
    } else {
      usedWalletIds.add(wallet.id);
      assignWallet = wallet;
    }

    const slTp = calculateSlTp(token, opts);

    if (!slTp) {
      console.log(`    Skip ${token.symbol}: no valid price for SL/TP`);
      continue;
    }

    const sym = token.symbol || token.mint.slice(0, 8);

    if (opts.dryRun) {
      console.log(`  [DRY RUN] Would enter ${sym} (score:${token.score}, mom:${token.momentumSignal}) SL:$${slTp.stopLossPrice} TP:$${slTp.takeProfitPrice}`);
      entries.push({ symbol: sym, score: token.score });
      continue;
    }

    console.log(`  Entering ${sym} (score:${token.score}, mom:${token.momentumSignal})`);

    const { data: editRes, ok: editOk } = await client.editToken(assignWallet.id, {
      mint: token.mint,
      isActive: true,
      stopLossPrice: slTp.stopLossPrice,
      takeProfitPrice: slTp.takeProfitPrice,
      placeBuy: true
    });

    if (!editOk) {
      console.error(`    Failed to assign ${sym}: ${editRes?.message}`);
      continue;
    }

    // Log buy result
    if (editRes?.buy) {
      if (editRes.buy.executed) {
        console.log(`    Initial buy: ${editRes.buy.solSpent.toFixed(4)} SOL (mcap: $${(editRes.buy.marketCap / 1e6).toFixed(2)}M, cap: ${editRes.buy.maxBuySOL} SOL)`);
      } else {
        console.log(`    Initial buy skipped: ${editRes.buy.reason}`);
      }
    }

    // Update state
    assignWallet.mint = token.mint;
    assignWallet.symbol = sym;
    assignWallet.enteredAt = new Date().toISOString();
    assignWallet.entryPrice = token.price;
    assignWallet.stopLossPrice = slTp.stopLossPrice;
    assignWallet.takeProfitPrice = slTp.takeProfitPrice;
    assignWallet.status = 'active';

    entries.push({ symbol: sym, score: token.score });
    console.log(`    Assigned ${sym} → wallet ${assignWallet.publicKey.slice(0, 8)}... SL:$${slTp.stopLossPrice} TP:$${slTp.takeProfitPrice}`);

    saveState(opts.stateFile, state);
    await sleep(500);
  }

  printSummary(state, pnlResults, sellTargets, entries, opts);
  saveState(opts.stateFile, state);
}

// Summary

function printSummary(state, pnlResults, sellTargets, entries, opts) {
  console.log('  ──────────────────────────────────────────');

  for (const wallet of state.wallets) {
    const sym = (wallet.symbol || '(idle)').padEnd(10);

    if (wallet.status === 'idle') {
      console.log(`  ${sym} ---`);
      continue;
    }

    const pnlEntry = pnlResults.find(r => r.wallet.id === wallet.id);
    const pnlUsd = pnlEntry?.pnl?.pnl?.totalUsd;
    const pnlStr = formatUsd(pnlUsd).padEnd(12);

    const sold = sellTargets.find(s => s.wallet.id === wallet.id);
    if (sold) {
      console.log(`  ${sym} ${pnlStr} SOLD → SOL (target hit)`);
      continue;
    }

    const duration = wallet.enteredAt ? formatDuration(Date.now() - new Date(wallet.enteredAt).getTime()) : '?';
    const slStr = wallet.stopLossPrice ? `SL:$${wallet.stopLossPrice}` : '';
    const tpStr = wallet.takeProfitPrice ? `TP:$${wallet.takeProfitPrice}` : '';
    console.log(`  ${sym} ${pnlStr} active ${duration.padEnd(6)} ${slStr}  ${tpStr}`);
  }

  const activeCount = state.wallets.filter(w => w.status === 'active').length;
  const todayExits = state.exitLog.filter(e => {
    const d = new Date(e.exitedAt);
    const now = new Date();
    return d.toDateString() === now.toDateString();
  }).length;

  console.log(`  Realized: ${formatUsd(state.totalRealizedPnl)} | Active: ${activeCount}/${opts.wallets} | Exits today: ${todayExits}`);
}

// Entry

async function main() {
  const opts = parseArgs();

  console.log('Auto-Trader');
  console.log(`  API:      ${opts.baseUrl}`);
  console.log(`  Key:      ${opts.apiKey.substring(0, 8)}...`);
  console.log(`  Wallets:  ${opts.wallets}`);
  console.log(`  Target:   $${opts.target}`);
  console.log(`  Interval: ${opts.interval}m`);
  console.log(`  Crowd:    ${(opts.maxCrowd * 100).toFixed(0)}%`);
  console.log(`  Cooldown: ${opts.cooldown}m`);
  console.log(`  SL:       ${opts.slPct ? `-${(opts.slPct * 100).toFixed(0)}% (fixed)` : 'auto (from volatility)'}`);
  console.log(`  TP:       ${opts.tpPct ? `+${(opts.tpPct * 100).toFixed(0)}% (fixed)` : 'auto (from momentum)'}`);
  console.log(`  Report:   ${opts.reportFile || 'API scouting report'}`);
  console.log(`  State:    ${opts.stateFile}`);
  if (opts.dryRun) console.log('  Mode:     DRY RUN');

  const client = createClient(opts.apiKey, opts.baseUrl);
  const state = loadState(opts.stateFile);

  // Validate API key
  const { ok, data } = await client.getTokens();
  if (!ok) {
    console.error(`\nAPI key validation failed: ${data?.message || 'Unknown error'}`);
    process.exit(1);
  }
  console.log(`  Wallets:  ${data.data?.length || 0} existing`);

  await runCycle(client, state, opts);

  if (opts.once) return;

  const intervalMs = opts.interval * 60 * 1000;
  console.log(`\nRunning every ${opts.interval}m. Ctrl+C to stop.`);

  setInterval(async () => {
    try {
      await runCycle(client, state, opts);
    } catch (err) {
      console.error('Cycle error:', err.message);
    }
  }, intervalMs);
}

process.on('SIGINT', () => {
  console.log('\nShutting down...');
  process.exit(0);
});

main().catch(err => {
  console.error(err);
  process.exit(1);
});
