#!/usr/bin/env node

/**
 * Juice API Basics
 *
 * Walks through every API endpoint with a real example.
 * Run each section independently by passing its name, or run all at once.
 *
 * Usage:
 *   node examples/basics.js <API_KEY>                     # run all examples
 *   node examples/basics.js <API_KEY> list-wallets         # single example
 *   node examples/basics.js <API_KEY> create-wallet
 *   node examples/basics.js <API_KEY> edit-wallet <ID>
 *   node examples/basics.js <API_KEY> get-balances <ID>
 *   node examples/basics.js <API_KEY> get-pnl <ID>
 *   node examples/basics.js <API_KEY> sell-all <ID>
 *   node examples/basics.js <API_KEY> mint-details <MINT>
 *   node examples/basics.js <API_KEY> scouting-report
 *
 * Requirements: Node.js 18+
 */

const API_BASE = 'https://api.juiceeverything.com/api/mm-api';

// ---------------------------------------------------------------------------
// API helper
// ---------------------------------------------------------------------------

function createClient(apiKey) {
  async function request(method, path, body) {
    const url = `${API_BASE}${path}`;
    const opts = {
      method,
      headers: {
        'X-API-Key': apiKey,
        'Content-Type': 'application/json'
      }
    };
    if (body) opts.body = JSON.stringify(body);

    console.log(`\n  ${method} ${path}`);
    if (body) console.log(`  Body: ${JSON.stringify(body, null, 2)}`);

    const res = await fetch(url, opts);
    const data = await res.json().catch(() => null);

    console.log(`  Status: ${res.status}`);
    console.log(`  Response: ${JSON.stringify(data, null, 2)}`);

    return { status: res.status, data, ok: res.ok };
  }

  return { request };
}

// ---------------------------------------------------------------------------
// Examples
// ---------------------------------------------------------------------------

/**
 * GET /tokens — List all your non-archived MM wallets.
 */
async function listWallets(client) {
  console.log('\n=== List Wallets ===');
  console.log('Returns all your non-archived MM wallets with their current settings.\n');

  const { data } = await client.request('GET', '/tokens');

  if (data?.data?.length > 0) {
    const w = data.data[0];
    console.log(`\n  First wallet ID: ${w.id}`);
    console.log(`  Public key:      ${w.publicKey}`);
    console.log(`  Mint:            ${w.mint || '(none)'}`);
    console.log(`  Active:          ${w.isActive}`);
    console.log(`  Total wallets:   ${data.data.length}`);
  }

  return data?.data || [];
}

/**
 * POST /tokens — Create a new MM wallet.
 *
 * The server generates a Solana keypair. The private key is returned ONCE.
 * You can optionally assign a mint and strategy at creation time.
 */
async function createWallet(client) {
  console.log('\n=== Create Wallet ===');
  console.log('Creates a new wallet with a server-generated keypair.');
  console.log('The private key is only shown once — save it immediately.\n');

  const { data } = await client.request('POST', '/tokens', {
    // Both fields are optional:
    // mint: '2LzLh5pHg3nDQz6goTLAvDXfDbSBgAR8qem3bdXdpump',
    // strategyId: 'default'
  });

  if (data?.data) {
    console.log(`\n  Wallet ID:    ${data.data.id}`);
    console.log(`  Public key:   ${data.data.publicKey}`);
    console.log(`  Private key:  ${data.data.privateKey}  ← SAVE THIS`);
  }

  return data?.data || null;
}

/**
 * PUT /tokens/:id — Edit a wallet's settings.
 *
 * This is the most versatile endpoint. Use it to:
 *   - Assign a token (mint)
 *   - Start/stop market making (isActive)
 *   - Set stop-loss and take-profit prices
 *   - Toggle tpOnly, accumulation, lowSpeed modes
 *   - Place an immediate buy (placeBuy)
 */
async function editWallet(client, walletId) {
  console.log('\n=== Edit Wallet ===');
  console.log('Updates wallet settings. All fields are optional.\n');

  // Example: assign a mint with SL/TP and start market making
  const { data } = await client.request('PUT', `/tokens/${walletId}`, {
    // mint: '2LzLh5pHg3nDQz6goTLAvDXfDbSBgAR8qem3bdXdpump',
    // isActive: true,
    // stopLossPrice: 0.0008,
    // takeProfitPrice: 0.002,
    // tpOnly: false,        // only sell, never buy
    // accumulation: false,  // only buy, never sell
    // lowSpeed: false,      // wider swing ranges
    // placeBuy: false,      // swap 10% of SOL into the token immediately
    isActive: false          // safe default: just deactivate
  });

  return data?.data || null;
}

/**
 * GET /tokens/:id/balances — On-chain SOL and token balances.
 */
async function getBalances(client, walletId) {
  console.log('\n=== Get Balances ===');
  console.log('Returns on-chain SOL and token balances for a wallet.\n');

  const { data } = await client.request('GET', `/tokens/${walletId}/balances`);

  if (data?.data) {
    console.log(`\n  SOL balance:   ${data.data.solBalance}`);
    if (data.data.tokenBalances?.length > 0) {
      const tb = data.data.tokenBalances[0];
      console.log(`  Token mint:    ${tb.mint}`);
      console.log(`  Token balance: ${tb.balance}`);
    } else {
      console.log('  Token balance: (none)');
    }
  }

  return data?.data || null;
}

/**
 * GET /tokens/:id/pnl — Profit and loss from BirdEye.
 *
 * Includes realized gains (completed trades) and unrealized gains (tokens held).
 * The key field for profit tracking is pnl.totalUsd.
 *
 * Note: PNL is cumulative per wallet+mint pair. If a wallet re-enters the same
 * token, old PNL carries over. The auto-trader avoids this by never reusing
 * a wallet for a mint it has previously traded.
 */
async function getPnl(client, walletId) {
  console.log('\n=== Get PNL ===');
  console.log('Fetches profit/loss data from BirdEye for a wallet.\n');

  const { data } = await client.request('GET', `/tokens/${walletId}/pnl`);

  if (data?.data?.pnl) {
    const p = data.data.pnl;
    console.log(`\n  Realized:    $${p.realizedUsd?.toFixed(2)} (${p.realizedPercent?.toFixed(1)}%)`);
    console.log(`  Unrealized:  $${p.unrealizedUsd?.toFixed(2)} (${p.unrealizedPercent?.toFixed(1)}%)`);
    console.log(`  Total:       $${p.totalUsd?.toFixed(2)} (${p.totalPercent?.toFixed(1)}%)`);
  }

  return data?.data || null;
}

/**
 * POST /tokens/:id/sell-all — Sell entire token balance via Jupiter.
 *
 * Executes a real on-chain swap. Output can be "SOL" or "USDC".
 * The wallet needs at least 0.01 SOL for transaction fees.
 */
async function sellAll(client, walletId) {
  console.log('\n=== Sell All ===');
  console.log('Sells the entire token balance to SOL via Jupiter.\n');
  console.log('  ⚠  This executes a real on-chain transaction!\n');

  const { data } = await client.request('POST', `/tokens/${walletId}/sell-all`, {
    outputMint: 'SOL'  // or 'USDC'
  });

  if (data?.data) {
    console.log(`\n  Amount sold: ${data.data.amountSold}`);
    console.log(`  Tx:          ${data.data.solscanUrl}`);
  }

  return data?.data || null;
}

/**
 * POST /tokens/:id/buy — Buy a specific SOL amount into the token.
 *
 * Executes a real on-chain swap via Jupiter. The buy amount is capped by
 * the wallet's available SOL (minus 0.02 gas reserve) and the market cap
 * tier limit — whichever is lower.
 *
 * Market cap tiers:
 *   < $100K     → max 0.9 SOL
 *   $100K–$500K → max 4.5 SOL
 *   $500K–$1M   → max 9 SOL
 *   $1M–$5M     → max 15 SOL
 *   $5M–$20M    → max 30 SOL
 *   $20M–$50M   → max 150 SOL
 *   > $50M      → max 300 SOL
 */
async function placeBuy(client, walletId, solAmount) {
  console.log('\n=== Place Buy ===');
  console.log('Buys a specified SOL amount into the wallet\'s assigned token.\n');
  console.log('  ⚠  This executes a real on-chain transaction!\n');

  const amount = parseFloat(solAmount) || 1.0;

  const { data } = await client.request('POST', `/tokens/${walletId}/buy`, {
    solAmount: amount
  });

  if (data?.buy) {
    if (data.buy.executed) {
      console.log(`\n  SOL spent:   ${data.buy.solSpent}`);
      console.log(`  Max buy:     ${data.buy.maxBuySOL} SOL (mcap tier)`);
      console.log(`  Market cap:  $${data.buy.marketCap?.toLocaleString()}`);
      console.log(`  Tx:          ${data.buy.solscanUrl}`);
    } else {
      console.log(`\n  Buy failed:  ${data.buy.reason}`);
    }
  }

  return data || null;
}

/**
 * GET /mints/:mint — Platform-wide data for a token.
 *
 * Shows how many Juice wallets are trading it, total positions,
 * liquidity, market cap, and an overcrowding score (0-1).
 *
 * Overcrowding levels:
 *   0.00 - 0.10  Plenty of room
 *   0.10 - 0.35  Moderate activity
 *   0.35 - 0.55  Getting crowded
 *   0.55+        Heavily saturated
 */
async function getMintDetails(client, mint) {
  console.log('\n=== Get Mint Details ===');
  console.log('Returns platform-wide data and overcrowding score for a token.\n');

  const { data } = await client.request('GET', `/mints/${mint}`);

  if (data?.data) {
    const d = data.data;
    console.log(`\n  Wallets trading:    ${d.wallets}`);
    console.log(`  Total position:     $${d.totalPositionUsd?.toFixed(2)}`);
    console.log(`  Liquidity:          $${d.liquidity?.toLocaleString()}`);
    console.log(`  Market cap:         $${d.marketCap?.toLocaleString()}`);
    console.log(`  Overcrowding:       ${(d.overcrowdingLevel * 100).toFixed(0)}%`);
  }

  return data?.data || null;
}

/**
 * GET /scouting-report — Latest volume scanner report.
 *
 * Returns tokens scored and graded for market-making viability.
 * Only tokens graded B (70-89) or A (90+) appear. Reports are
 * generated every ~10 minutes; returns 404 if none is fresh.
 *
 * Scoring (100 points total):
 *   Price Action  40 pts  (trend, volatility, volume consistency)
 *   Security      20 pts  (freeze auth, mutable metadata, holder concentration)
 *   Liquidity     40 pts  (pool depth, liq/mcap ratio, 24h volume health)
 */
async function getScoutingReport(client) {
  console.log('\n=== Get Scouting Report ===');
  console.log('Returns the latest scored token report (refreshed every ~10 min).\n');

  const { data, status } = await client.request('GET', '/scouting-report');

  if (status === 404) {
    console.log('\n  No fresh report available (>10 min old).');
    return null;
  }

  if (data?.data?.tokens) {
    console.log(`\n  Tokens:    ${data.data.tokenCount}`);
    console.log(`  Scanned:   ${data.data.scannedAt}`);
    for (const t of data.data.tokens.slice(0, 5)) {
      console.log(`  ${t.grade} ${t.score}/100  ${(t.symbol || '').padEnd(10)} $${t.price?.toPrecision(4)}`);
    }
    if (data.data.tokens.length > 5) {
      console.log(`  ... and ${data.data.tokens.length - 5} more`);
    }
  }

  return data?.data || null;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const EXAMPLES = {
  'list-wallets':     { fn: listWallets,      args: 0 },
  'create-wallet':    { fn: createWallet,      args: 0 },
  'edit-wallet':      { fn: editWallet,        args: 1, argName: 'WALLET_ID' },
  'get-balances':     { fn: getBalances,       args: 1, argName: 'WALLET_ID' },
  'get-pnl':          { fn: getPnl,            args: 1, argName: 'WALLET_ID' },
  'sell-all':         { fn: sellAll,           args: 1, argName: 'WALLET_ID' },
  'place-buy':        { fn: placeBuy,          args: 2, argName: 'WALLET_ID> <SOL_AMOUNT' },
  'mint-details':     { fn: getMintDetails,    args: 1, argName: 'MINT_ADDRESS' },
  'scouting-report':  { fn: getScoutingReport, args: 0 }
};

async function main() {
  const [apiKey, example, ...rest] = process.argv.slice(2);

  if (!apiKey) {
    console.log('Juice API Basics — examples for every endpoint\n');
    console.log('Usage:');
    console.log('  node examples/basics.js <API_KEY>                      Run all read-only examples');
    console.log('  node examples/basics.js <API_KEY> <example> [args]     Run a single example\n');
    console.log('Examples:');
    for (const [name, { argName }] of Object.entries(EXAMPLES)) {
      const arg = argName ? ` <${argName}>` : '';
      console.log(`  ${name}${arg}`);
    }
    process.exit(1);
  }

  const client = createClient(apiKey);

  // Single example mode
  if (example) {
    const entry = EXAMPLES[example];
    if (!entry) {
      console.error(`Unknown example: ${example}`);
      console.error(`Available: ${Object.keys(EXAMPLES).join(', ')}`);
      process.exit(1);
    }
    if (entry.args > 0 && rest.length < entry.args) {
      console.error(`Usage: node examples/basics.js <API_KEY> ${example} <${entry.argName}>`);
      process.exit(1);
    }
    await entry.fn(client, ...rest);
    return;
  }

  // Run all read-only examples
  console.log('Juice API Basics — running all read-only examples\n');
  console.log('Skipping write operations (create-wallet, edit-wallet, sell-all).');
  console.log('Run those individually when ready.\n');

  const wallets = await listWallets(client);
  await getScoutingReport(client);

  if (wallets.length > 0) {
    const w = wallets[0];
    await getBalances(client, w.id);

    if (w.mint) {
      await getPnl(client, w.id);
      await getMintDetails(client, w.mint);
    }
  } else {
    console.log('\n  No wallets found. Create one first:');
    console.log('  node examples/basics.js YOUR_API_KEY create-wallet');
  }

  console.log('\n\nDone. To run write operations:');
  console.log('  node examples/basics.js YOUR_API_KEY create-wallet');
  console.log('  node examples/basics.js YOUR_API_KEY edit-wallet <WALLET_ID>');
  console.log('  node examples/basics.js YOUR_API_KEY sell-all <WALLET_ID>');
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
