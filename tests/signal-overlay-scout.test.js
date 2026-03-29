const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  applySignal,
  deriveSubject,
  fetchSignal,
  normalizeEvaluation,
  scoreTo100,
  toBaseScore,
  validateSignalUrl
} = require('../scouts/signal-overlay-scout');

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function serverUrl(server) {
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

test('score and base normalization', () => {
  assert.equal(scoreTo100(900), 90);
  assert.equal(scoreTo100(93), 9);
  assert.equal(scoreTo100(9999), 100);
  assert.equal(toBaseScore('not-a-number'), 70);
  assert.equal(toBaseScore(104), 100);
});

test('subject derivation supports mint and field modes', () => {
  assert.equal(
    deriveSubject({ mint: 'abc' }, { subjectMode: 'mint' }),
    'mint:abc'
  );
  assert.equal(
    deriveSubject({ signalSubject: 'alpha' }, { subjectMode: 'field', subjectField: 'signalSubject', subjectPrefix: 'signal' }),
    'signal:alpha'
  );
  assert.equal(
    deriveSubject({}, { subjectMode: 'field', subjectField: 'signalSubject', subjectPrefix: 'signal' }),
    null
  );
});

test('normalize evaluation supports both shapes and invalid payloads', () => {
  assert.deepEqual(
    normalizeEvaluation({ decision: 'allow', score: 800, state: { seen: true } }),
    { kind: 'ok', decision: 'allow', score: 800, state: { seen: true } }
  );
  assert.deepEqual(
    normalizeEvaluation({ evaluation: { decision: 'review', score: 400 }, state: { seen: true } }),
    { kind: 'ok', decision: 'review', score: 400, state: { seen: true } }
  );
  assert.deepEqual(normalizeEvaluation({ foo: 'bar' }), { kind: 'invalid' });
});

test('applySignal handles allow, review, deny, cold-start and degraded', () => {
  const allow = applySignal(80, 'mint:AAA', { kind: 'ok', decision: 'allow', score: 900, state: { seen: true } });
  assert.equal(allow.drop, false);
  assert.equal(allow.score, 85);
  assert.equal(allow.signal.mode, 'known');

  const review = applySignal(75, 'mint:BBB', { kind: 'ok', decision: 'review', score: 500, state: { seen: true } });
  assert.equal(review.drop, false);
  assert.equal(review.score, 67);

  const deny = applySignal(75, 'mint:BBB', { kind: 'ok', decision: 'deny', score: 500, state: { seen: true } });
  assert.equal(deny.drop, true);

  const cold = applySignal(70, 'mint:CCC', { kind: 'ok', decision: 'allow', score: 900, state: null });
  assert.equal(cold.drop, false);
  assert.equal(cold.score, 70);
  assert.equal(cold.signal.mode, 'cold_start');

  const degraded = applySignal(70, 'mint:DDD', { kind: 'invalid' });
  assert.equal(degraded.drop, false);
  assert.equal(degraded.signal.mode, 'degraded');
});

test('validateSignalUrl enforces https outside localhost', () => {
  assert.doesNotThrow(() => validateSignalUrl('https://signals.example.com'));
  assert.doesNotThrow(() => validateSignalUrl('http://127.0.0.1:8080'));
  assert.throws(
    () => validateSignalUrl('http://signals.example.com'),
    /Refusing insecure signal URL/
  );
  assert.doesNotThrow(() => validateSignalUrl('http://signals.example.com', true));
});

test('fetchSignal maps 404 to cold-start payload', async () => {
  const server = await startServer((req, res) => {
    if (req.url === '/subjects/mint%3AAAA') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'unexpected' }));
  });

  try {
    const response = await fetchSignal(
      serverUrl(server),
      { 'content-type': 'application/json' },
      'mint:AAA',
      1000,
      0
    );
    assert.equal(response.ok, true);
    assert.deepEqual(response.payload, { state: null });
  } finally {
    server.close();
  }
});

test('fetchSignal retries transient failures and eventually succeeds', async () => {
  let attempts = 0;
  const server = await startServer((req, res) => {
    if (!req.url.startsWith('/subjects/')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    attempts += 1;
    if (attempts === 1) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'transient' }));
      return;
    }

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ decision: 'allow', score: 800, state: { seen: true } }));
  });

  try {
    const response = await fetchSignal(
      serverUrl(server),
      { 'content-type': 'application/json' },
      'mint:AAA',
      1000,
      1
    );
    assert.equal(response.ok, true);
    assert.equal(response.payload.decision, 'allow');
    assert.equal(attempts, 2);
  } finally {
    server.close();
  }
});
