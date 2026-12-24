'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { indexProject } = require('../src/indexer');
const graph = require('../src/graph');

const sample = path.join(__dirname, '..', 'examples', 'sample-project');
const g = indexProject(sample);

test('findSymbols prefers exact matches', () => {
  const matches = graph.findSymbols(g, 'calculateTotal');
  assert.equal(matches[0].name, 'calculateTotal');
  assert.ok(graph.findSymbols(g, 'order').length >= 3);
  assert.equal(graph.findSymbols(g, 'nonexistentThing').length, 0);
});

test('callers and callees carry evidence', () => {
  const callers = graph.neighbours(g, 'calculateTotal', 'callers');
  assert.ok(callers.results.some((r) => r.related.label === 'createOrder'));
  assert.match(callers.results[0].evidence, /src\/orders\.js:\d+/);
  const callees = graph.neighbours(g, 'createOrder', 'callees');
  const labels = callees.results.map((r) => r.related.label);
  assert.ok(labels.includes('calculateTotal'));
  assert.ok(labels.includes('saveOrder'));
});

test('shortestPath walks the call chain', () => {
  const result = graph.shortestPath(g, 'handleCreateOrder', 'applyDiscount');
  assert.equal(result.found, true);
  const labels = result.path.map((n) => n.label);
  assert.equal(labels[0], 'handleCreateOrder');
  assert.equal(labels[labels.length - 1], 'applyDiscount');
  assert.equal(graph.shortestPath(g, 'handleCreateOrder', 'build_report').found, false);
});

test('impact finds transitive importers and direct callers', () => {
  const result = graph.impact(g, 'calculateTotal');
  assert.deepEqual(result.targets, ['src/pricing.js']);
  const affected = result.affected.map((a) => a.file);
  assert.ok(affected.includes('src/orders.js'));
  assert.ok(affected.includes('src/api.js'));
  assert.ok(result.directCallers.some((c) => c.related.label === 'createOrder'));
});

test('importCycles detects a two-file cycle and none in the sample', () => {
  assert.deepEqual(graph.importCycles(g), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg8-cycle-'));
  fs.writeFileSync(path.join(dir, 'a.js'), "const { b } = require('./b');\nfunction a() { return b(); }\nmodule.exports = { a };");
  fs.writeFileSync(path.join(dir, 'b.js'), "const { a } = require('./a');\nfunction b() { return 1; }\nmodule.exports = { b };");
  const cycles = graph.importCycles(indexProject(dir));
  assert.equal(cycles.length, 1);
  assert.ok(cycles[0].includes('a.js') && cycles[0].includes('b.js'));
});

test('hotspots rank by fan-in', () => {
  const rows = graph.hotspots(g, 5);
  assert.ok(rows.length > 0);
  assert.ok(rows[0].fanIn >= rows[rows.length - 1].fanIn);
  assert.ok(rows.every((r) => r.file && r.line));
});

test('contextPack ranks relevant symbols within budget', () => {
  const pack = graph.contextPack(g, 'how is an order total calculated with discount?', { budget: 800 });
  assert.ok(pack.included.some((id) => id.endsWith('#calculateTotal')));
  assert.ok(pack.estimatedTokens <= 800 + 200);
  assert.match(pack.markdown, /calculateTotal/);
  assert.match(pack.markdown, /src\/pricing\.js:\d+/);
  const empty = graph.contextPack(g, 'quantum chromodynamics lattice');
  assert.equal(empty.included.length, 0);
});

test('exports render markdown and dot', () => {
  assert.match(graph.toMarkdown(g), /# Code graph summary/);
  assert.match(graph.toMarkdown(g), /calculateTotal/);
  assert.match(graph.toDot(g), /digraph codegraph/);
  assert.match(graph.toDot(g), /"src\/orders\.js" -> "src\/pricing\.js"/);
});
