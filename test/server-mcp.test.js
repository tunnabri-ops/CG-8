'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer } = require('../src/server');
const { handleMessage, TOOLS } = require('../src/mcp');

const sample = path.join(__dirname, '..', 'examples', 'sample-project');

test('studio server indexes and answers queries', async () => {
  const server = await startServer(0, sample);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /CG-8 Studio/);

    const indexed = await (await fetch(`${base}/api/index`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    })).json();
    assert.equal(indexed.stats.files, 5);
    assert.ok(indexed.hotspots.length > 0);

    const context = await (await fetch(`${base}/api/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'order total discount' }),
    })).json();
    assert.match(context.markdown, /calculateTotal/);

    const neighbours = await (await fetch(`${base}/api/neighbours`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: 'saveOrder', direction: 'callers' }),
    })).json();
    assert.ok(neighbours.results.some((r) => r.related.label === 'createOrder'));

    const bad = await fetch(`${base}/api/index`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: '/definitely/not/a/folder' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
  }
});

test('MCP server lists tools and answers calls', () => {
  const init = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.serverInfo.name, 'cg-8');

  const list = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, TOOLS.length);

  const context = handleMessage({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'code_context', arguments: { root: sample, question: 'order total discount' } },
  });
  assert.match(context.result.content[0].text, /calculateTotal/);

  const health = handleMessage({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'graph_health', arguments: { root: sample } },
  });
  const parsed = JSON.parse(health.result.content[0].text);
  assert.deepEqual(parsed.cycles, []);
  assert.ok(parsed.hotspots.length > 0);

  const unknown = handleMessage({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'nope', arguments: {} },
  });
  assert.equal(unknown.result.isError, true);
});
