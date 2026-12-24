'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { indexProject, extractJs, extractPy, stripNoise } = require('../src/indexer');

const sample = path.join(__dirname, '..', 'examples', 'sample-project');

test('indexes the sample project across JS and Python', () => {
  const g = indexProject(sample);
  assert.equal(g.stats.files, 5);
  assert.ok(g.stats.symbols >= 10);
  assert.ok(g.stats.imports >= 3);
  assert.ok(g.stats.calls >= 5);
  const names = g.symbols.map((s) => s.name);
  assert.ok(names.includes('calculateTotal'));
  assert.ok(names.includes('build_report'));
});

test('symbols carry file, line and signature evidence', () => {
  const g = indexProject(sample);
  const symbol = g.symbols.find((s) => s.name === 'calculateTotal');
  assert.equal(symbol.file, 'src/pricing.js');
  assert.ok(symbol.line > 1);
  assert.match(symbol.signature, /function calculateTotal/);
  assert.equal(symbol.exported, true);
});

test('import edges resolve relative requires to files', () => {
  const g = indexProject(sample);
  const orders = g.files.find((f) => f.path === 'src/orders.js');
  assert.deepEqual(orders.imports.sort(), ['src/db.js', 'src/pricing.js']);
});

test('call edges resolve to symbol ids', () => {
  const g = indexProject(sample);
  const edge = g.edges.find(
    (e) => e.kind === 'call' && e.from.endsWith('#createOrder') && e.to.endsWith('#calculateTotal'),
  );
  assert.ok(edge, 'createOrder -> calculateTotal edge exists');
  assert.ok(edge.line > 0);
});

test('extractJs finds functions, classes, arrows and methods', () => {
  const { symbols, exports } = extractJs(`
    export function alpha(x) { return x; }
    export class Beta { run() { return alpha(1); } }
    const gamma = (y) => y * 2;
    module.exports = { gamma };
  `);
  const names = symbols.map((s) => s.name);
  assert.ok(names.includes('alpha'));
  assert.ok(names.includes('Beta'));
  assert.ok(names.includes('run'));
  assert.ok(names.includes('gamma'));
  assert.ok(exports.includes('alpha'));
});

test('extractPy finds functions, methods and classes', () => {
  const { symbols, imports } = extractPy(`
import os
from helpers import thing

class Report:
    def render(self):
        return thing()

def build_report(order):
    return Report()
`);
  const names = symbols.map((s) => s.name);
  assert.ok(names.includes('Report'));
  assert.ok(names.includes('render'));
  assert.ok(names.includes('build_report'));
  assert.ok(imports.includes('os'));
  assert.ok(imports.includes('helpers'));
});

test('stripNoise blanks comments and strings but keeps template expressions', () => {
  const clean = stripNoise('const a = "fakeCall()"; // otherCall()\nconst b = `x ${realCall()}`;', 'js');
  assert.ok(!clean.includes('fakeCall'));
  assert.ok(!clean.includes('otherCall'));
  assert.ok(clean.includes('realCall()'));
});

test('indexProject skips node_modules and rejects non-directories', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg8-'));
  fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'function hidden() {}');
  fs.writeFileSync(path.join(dir, 'main.js'), 'function visible() { return 1; }\nvisible();');
  const g = indexProject(dir);
  assert.equal(g.stats.files, 1);
  assert.ok(g.symbols.some((s) => s.name === 'visible'));
  assert.throws(() => indexProject(path.join(dir, 'nope')), /Not a directory/);
});
