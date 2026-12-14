// Tests the share API end to end against a real server on a random port.
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'brieflint-'));
const server = require('../server.js');

let base;
test.before(() => new Promise((r) => server.listen(0, () => { base = 'http://127.0.0.1:' + server.address().port; r(); })));
test.after(() => server.close());

test('serves the app and the shared-brief route', async () => {
  for (const p of ['/', '/b/abcde']) {
    const r = await fetch(base + p);
    assert.strictEqual(r.status, 200);
    assert.match(await r.text(), /BriefLint/);
  }
});

test('creates and reads back a shared brief', async () => {
  const r = await fetch(base + '/api/briefs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'T', text: 'Submit by 1 May.' }) });
  assert.strictEqual(r.status, 201);
  const { id } = await r.json();
  const g = await fetch(base + '/api/briefs/' + id);
  const b = await g.json();
  assert.strictEqual(b.text, 'Submit by 1 May.');
  assert.strictEqual(b.title, 'T');
});

test('rejects empty, oversized and malformed briefs', async () => {
  const post = (body) => fetch(base + '/api/briefs', { method: 'POST', body });
  assert.strictEqual((await post(JSON.stringify({ text: '' }))).status, 400);
  assert.strictEqual((await post('not json')).status, 400);
  assert.strictEqual((await post(JSON.stringify({ text: 'x'.repeat(20001) }))).status, 413);
});

test('blocks path traversal and unknown ids', async () => {
  assert.notStrictEqual((await fetch(base + '/..%2Fserver.js')).status, 200);
  assert.strictEqual((await fetch(base + '/api/briefs/nope1234')).status, 404);
});
