#!/usr/bin/env node

/**
 * Signal Overlay Scout (Generic)
 *
 * Post-processes a base scouting report with an optional external signal
 * service and emits a report compatible with auto-trader --report-file.
 *
 * Usage:
 *   node scouts/signal-overlay-scout.js --report-file ./scouting-report.json
 *   node scouts/signal-overlay-scout.js --juice-key YOUR_JUICE_KEY --signal-url http://127.0.0.1:8080
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_BASE_URL = 'https://api.juiceeverything.com';
const DEFAULT_OUTPUT = 'signal-report.json';
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_SIGNAL_RETRIES = 1;

function readOptionValue(args, index, flag) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    usage(`Missing value for ${flag}`);
  }
  return value;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {
    reportFile: null,
    juiceKey: null,
    baseUrl: DEFAULT_BASE_URL,
    out: path.resolve(process.cwd(), DEFAULT_OUTPUT),
    signalUrl: null,
    signalApiKey: process.env.SIGNAL_API_KEY || null,
    signalRetries: DEFAULT_SIGNAL_RETRIES,
    allowInsecureHttp: false,
    subjectMode: 'mint',
    subjectField: 'signalSubject',
    subjectPrefix: 'signal',
    timeoutMs: DEFAULT_TIMEOUT_MS
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--report-file': {
        const value = readOptionValue(args, i, '--report-file');
        opts.reportFile = path.resolve(value);
        i++;
        break;
      }
      case '--juice-key':
        opts.juiceKey = readOptionValue(args, i, '--juice-key');
        i++;
        break;
      case '--base-url':
        opts.baseUrl = readOptionValue(args, i, '--base-url');
        i++;
        break;
      case '--out': {
        const value = readOptionValue(args, i, '--out');
        opts.out = path.resolve(value);
        i++;
        break;
      }
      case '--signal-url':
        opts.signalUrl = readOptionValue(args, i, '--signal-url');
        i++;
        break;
      case '--signal-api-key':
        opts.signalApiKey = readOptionValue(args, i, '--signal-api-key');
        i++;
        break;
      case '--signal-retries': {
        const value = parseInt(readOptionValue(args, i, '--signal-retries'), 10);
        if (!Number.isInteger(value) || value < 0 || value > 5) {
          usage('Invalid --signal-retries. Must be an integer in range 0..5.');
        }
        opts.signalRetries = value;
        i++;
        break;
      }
      case '--allow-insecure-http':
        opts.allowInsecureHttp = true;
        break;
      case '--subject-mode':
        opts.subjectMode = readOptionValue(args, i, '--subject-mode');
        i++;
        break;
      case '--subject-field':
        opts.subjectField = readOptionValue(args, i, '--subject-field');
        i++;
        break;
      case '--subject-prefix':
        opts.subjectPrefix = readOptionValue(args, i, '--subject-prefix');
        i++;
        break;
      case '--timeout-ms': {
        const value = parseInt(readOptionValue(args, i, '--timeout-ms'), 10);
        if (!Number.isFinite(value) || value <= 0) {
          usage('Invalid --timeout-ms. Must be a positive integer.');
        }
        opts.timeoutMs = value;
        i++;
        break;
      }
      default:
        break;
    }
  }

  if (opts.subjectMode !== 'mint' && opts.subjectMode !== 'field') {
    usage('Invalid --subject-mode. Allowed: mint | field');
  }

  if (!opts.reportFile && !opts.juiceKey) {
    usage('Either --report-file or --juice-key must be provided');
  }

  if (opts.signalUrl) {
    opts.signalUrl = opts.signalUrl.endsWith('/') ? opts.signalUrl.slice(0, -1) : opts.signalUrl;
    try {
      validateSignalUrl(opts.signalUrl, opts.allowInsecureHttp);
    } catch (err) {
      usage(err.message);
    }
  }

  return opts;
}

function usage(error) {
  if (error) console.error(`Error: ${error}\n`);
  console.error('Usage: node scouts/signal-overlay-scout.js [options]');
  console.error('');
  console.error('Options:');
  console.error('  --report-file PATH        Input report file (array or { tokens })');
  console.error('  --juice-key KEY           Juice API key (required if --report-file not set)');
  console.error(`  --base-url URL            Juice API base URL (default ${DEFAULT_BASE_URL})`);
  console.error(`  --out PATH                Output file (default ./${DEFAULT_OUTPUT})`);
  console.error('  --signal-url URL          External signal service URL (optional)');
  console.error('  --signal-api-key KEY      External signal API key (optional)');
  console.error(`  --signal-retries N        Retries for 429/5xx/network errors (default ${DEFAULT_SIGNAL_RETRIES})`);
  console.error('  --allow-insecure-http     Allow non-HTTPS signal URL outside localhost');
  console.error('  --subject-mode MODE       mint | field (default mint)');
  console.error('  --subject-field NAME      Field used when subject-mode=field (default signalSubject)');
  console.error('  --subject-prefix PREFIX   Prefix used when subject-mode=field (default signal)');
  console.error(`  --timeout-ms N            HTTP timeout in ms (default ${DEFAULT_TIMEOUT_MS})`);
  process.exit(1);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function scoreTo100(rawScore) {
  const score = Number(rawScore);
  if (!Number.isFinite(score)) return 0;

  if (score >= 0 && score <= 1000) {
    return clamp(Math.round(score / 10), 0, 100);
  }
  return clamp(Math.round(score), 0, 100);
}

function toBaseScore(rawScore) {
  const score = Number(rawScore);
  if (!Number.isFinite(score)) return 70;
  return clamp(Math.round(score), 0, 100);
}

function signalHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['x-api-key'] = apiKey;
  return headers;
}

function isLocalHost(hostname) {
  const host = (hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function validateSignalUrl(signalUrl, allowInsecureHttp = false) {
  let parsed;
  try {
    parsed = new URL(signalUrl);
  } catch {
    throw new Error('Invalid --signal-url. Expected a full URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid --signal-url protocol. Use http or https.');
  }

  if (parsed.protocol === 'http:' && !allowInsecureHttp && !isLocalHost(parsed.hostname)) {
    throw new Error('Refusing insecure signal URL. Use HTTPS, localhost, or --allow-insecure-http.');
  }
}

async function fetchWithTimeout(url, opts, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadBaseReport(opts) {
  if (opts.reportFile) {
    const raw = JSON.parse(fs.readFileSync(opts.reportFile, 'utf-8'));
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.tokens)) return raw.tokens;
    throw new Error('Invalid report format. Expected [] or { tokens: [] }.');
  }

  const base = opts.baseUrl.endsWith('/') ? opts.baseUrl.slice(0, -1) : opts.baseUrl;
  const res = await fetchWithTimeout(`${base}/api/mm-api/scouting-report`, {
    method: 'GET',
    headers: {
      'X-API-Key': opts.juiceKey,
      'Content-Type': 'application/json'
    }
  }, opts.timeoutMs);

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.data?.tokens) {
    throw new Error(`Failed to fetch scouting report (${res.status})`);
  }

  return json.data.tokens;
}

function deriveSubject(token, opts) {
  if (opts.subjectMode === 'mint') {
    if (!token?.mint || typeof token.mint !== 'string') return null;
    return `mint:${token.mint}`;
  }

  const raw = token?.[opts.subjectField];
  if (!raw || typeof raw !== 'string') return null;
  return `${opts.subjectPrefix}:${raw}`;
}

function normalizeEvaluation(payload) {
  if (!payload || typeof payload !== 'object') return { kind: 'invalid' };

  if (payload.evaluation && typeof payload.evaluation === 'object') {
    return {
      kind: 'ok',
      decision: payload.evaluation.decision,
      score: payload.evaluation.score,
      state: payload.state
    };
  }

  if (payload.decision !== undefined || payload.score !== undefined || payload.state !== undefined) {
    return {
      kind: 'ok',
      decision: payload.decision,
      score: payload.score,
      state: payload.state
    };
  }

  return { kind: 'invalid' };
}

function applySignal(baseScore, signalSubject, normalized) {
  if (!normalized || normalized.kind !== 'ok') {
    return {
      drop: false,
      score: baseScore,
      signal: {
        mode: 'degraded',
        applied: 'base_score',
        error: 'invalid_payload'
      }
    };
  }

  const stateMissing = normalized.state === null || normalized.state === undefined;

  if (stateMissing) {
    return {
      drop: false,
      score: baseScore,
      signal: {
        mode: 'cold_start',
        applied: 'neutral'
      }
    };
  }

  const decision = typeof normalized.decision === 'string'
    ? normalized.decision.toLowerCase()
    : null;

  if (!decision || !['allow', 'review', 'deny'].includes(decision)) {
    return {
      drop: false,
      score: baseScore,
      signal: {
        mode: 'degraded',
        applied: 'base_score',
        error: 'invalid_decision'
      }
    };
  }

  if (decision === 'deny') {
    return {
      drop: true,
      score: baseScore,
      signal: {
        mode: 'known',
        decision: 'deny',
        applied: 'dropped'
      }
    };
  }

  const signalScore100 = scoreTo100(normalized.score);
  let blended = Math.round((baseScore * 0.75) + (signalScore100 * 0.25));

  if (decision === 'allow') blended += 2;
  if (decision === 'review') blended -= 2;

  return {
    drop: false,
    score: clamp(blended, 0, 100),
    signal: {
      mode: 'known',
      decision,
      applied: 'weighted',
      signalScore100,
      evaluation: {
        decision,
        score: normalized.score
      },
      signalSubject
    }
  };
}

async function fetchSignal(signalUrl, headers, subject, timeoutMs, retries = DEFAULT_SIGNAL_RETRIES) {
  const url = `${signalUrl}/subjects/${encodeURIComponent(subject)}`;
  const maxRetries = Math.max(0, retries);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, { method: 'GET', headers }, timeoutMs);

      if (res.status === 404) {
        return { ok: true, payload: { state: null } };
      }

      const payload = await res.json().catch(() => null);
      if (res.ok) {
        return { ok: true, payload };
      }

      const isRetryableStatus = res.status === 429 || res.status >= 500;
      if (isRetryableStatus && attempt < maxRetries) {
        await sleep(150 * (2 ** attempt));
        continue;
      }

      return {
        ok: false,
        status: res.status,
        error: `status_${res.status}`
      };
    } catch (err) {
      if (attempt < maxRetries) {
        await sleep(150 * (2 ** attempt));
        continue;
      }
      throw err;
    }
  }

  return { ok: false, status: 0, error: 'request_failed' };
}

async function run() {
  const opts = parseArgs();
  const headers = signalHeaders(opts.signalApiKey);

  console.log('Signal Overlay Scout');
  console.log(`  Source:       ${opts.reportFile || 'juice-api'}`);
  console.log(`  Subject mode: ${opts.subjectMode}`);
  console.log(`  Signal URL:   ${opts.signalUrl || '(disabled)'}`);
  console.log(`  Timeout:      ${opts.timeoutMs}ms`);
  console.log(`  Output:       ${opts.out}`);

  const baseTokens = await loadBaseReport(opts);
  const output = [];

  let dropped = 0;
  let coldStart = 0;
  let degraded = 0;
  const signalCache = new Map();

  for (const token of baseTokens) {
    const baseScore = toBaseScore(token.score);
    const signalSubject = deriveSubject(token, opts);

    if (!opts.signalUrl || !signalSubject) {
      output.push({
        ...token,
        baseScore,
        score: baseScore,
        signalSubject: signalSubject || null,
        signal: {
          mode: opts.signalUrl ? 'cold_start' : 'disabled',
          applied: opts.signalUrl ? 'neutral' : 'base_score'
        }
      });
      if (opts.signalUrl) coldStart++;
      continue;
    }

    try {
      let response;
      if (signalCache.has(signalSubject)) {
        response = signalCache.get(signalSubject);
      } else {
        response = await fetchSignal(
          opts.signalUrl,
          headers,
          signalSubject,
          opts.timeoutMs,
          opts.signalRetries
        );
        signalCache.set(signalSubject, response);
      }

      if (!response.ok) {
        degraded++;
        output.push({
          ...token,
          baseScore,
          score: baseScore,
          signalSubject,
          signal: {
            mode: 'degraded',
            applied: 'base_score',
            error: response.error
          }
        });
        continue;
      }

      const normalized = normalizeEvaluation(response.payload);
      const result = applySignal(baseScore, signalSubject, normalized);

      if (result.signal.mode === 'cold_start') coldStart++;
      if (result.signal.mode === 'degraded') degraded++;

      if (result.drop) {
        dropped++;
        continue;
      }

      output.push({
        ...token,
        baseScore,
        score: result.score,
        signalSubject,
        signal: result.signal
      });
    } catch (err) {
      degraded++;
      output.push({
        ...token,
        baseScore,
        score: baseScore,
        signalSubject,
        signal: {
          mode: 'degraded',
          applied: 'base_score',
          error: err.name === 'AbortError' ? 'timeout' : err.message
        }
      });
    }
  }

  output.sort((a, b) => {
    const scoreDelta = Number(b.score || 0) - Number(a.score || 0);
    if (scoreDelta !== 0) return scoreDelta;
    return Number(b.momentumSignal || 0) - Number(a.momentumSignal || 0);
  });

  fs.writeFileSync(opts.out, JSON.stringify(output, null, 2));

  console.log('');
  console.log(`Done. ${output.length}/${baseTokens.length} tokens kept.`);
  console.log(`  dropped:    ${dropped}`);
  console.log(`  cold-start: ${coldStart}`);
  console.log(`  degraded:   ${degraded}`);
}

if (require.main === module) {
  run().catch((err) => {
    console.error(`Fatal: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  applySignal,
  clamp,
  deriveSubject,
  fetchSignal,
  normalizeEvaluation,
  parseArgs,
  run,
  scoreTo100,
  toBaseScore,
  validateSignalUrl
};
