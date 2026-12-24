'use strict';

// Minimal MCP stdio server (newline-delimited JSON-RPC 2.0), zero
// dependencies. Every tool indexes a local folder read-only; results
// carry file:line evidence an agent can verify.

const readline = require('node:readline');
const { indexProject } = require('./indexer');
const graph = require('./graph');

const cache = new Map();

function indexed(root) {
  const key = root || '.';
  if (!cache.has(key)) cache.set(key, indexProject(key));
  return cache.get(key);
}

const ROOT_PROP = { type: 'string', description: 'Project folder to index (default: current directory)' };

const TOOLS = [
  {
    name: 'code_context',
    description: 'Answer "where is X handled?" with a token-budgeted context pack: ranked symbols with signatures, callers and callees.',
    inputSchema: {
      type: 'object',
      properties: {
        root: ROOT_PROP,
        question: { type: 'string' },
        budget: { type: 'number', description: 'Approximate token budget (default 1200)' },
      },
      required: ['question'],
    },
  },
  {
    name: 'find_symbol',
    description: 'Find symbols by name (exact first, then substring) with file:line locations.',
    inputSchema: {
      type: 'object',
      properties: { root: ROOT_PROP, query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'callers_callees',
    description: 'Who calls a symbol, or what it calls, with evidence locations.',
    inputSchema: {
      type: 'object',
      properties: {
        root: ROOT_PROP,
        symbol: { type: 'string' },
        direction: { type: 'string', enum: ['callers', 'callees'] },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'impact',
    description: 'Files affected if a symbol or file changes: transitive importers plus direct callers.',
    inputSchema: {
      type: 'object',
      properties: { root: ROOT_PROP, symbol: { type: 'string' } },
      required: ['symbol'],
    },
  },
  {
    name: 'graph_health',
    description: 'Import cycles, most-called hotspots and unexported symbols with no callers.',
    inputSchema: {
      type: 'object',
      properties: { root: ROOT_PROP },
    },
  },
];

function callTool(name, args = {}) {
  const g = indexed(args.root);
  switch (name) {
    case 'code_context':
      return graph.contextPack(g, args.question, { budget: args.budget || 1200 }).markdown;
    case 'find_symbol': {
      const matches = graph.findSymbols(g, args.query);
      if (!matches.length) return `No symbol matches "${args.query}".`;
      return matches.map((s) => `${s.name} (${s.kind}) ${s.file}:${s.line} — ${s.signature}`).join('\n');
    }
    case 'callers_callees':
      return JSON.stringify(graph.neighbours(g, args.symbol, args.direction || 'callers'), null, 2);
    case 'impact':
      return JSON.stringify(graph.impact(g, args.symbol), null, 2);
    case 'graph_health':
      return JSON.stringify({
        stats: g.stats,
        cycles: graph.importCycles(g),
        hotspots: graph.hotspots(g, 10),
        orphans: graph.orphans(g),
      }, null, 2);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function handleMessage(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: params && params.protocolVersion ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'cg-8', version: '1.0.0' },
      },
    };
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    try {
      const text = callTool(params.name, params.arguments || {});
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
    } catch (err) {
      return {
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true },
      };
    }
  }
  if (id === undefined) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

function startMcp(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const response = handleMessage(message);
    if (response) output.write(`${JSON.stringify(response)}\n`);
  });
  return rl;
}

module.exports = { TOOLS, callTool, handleMessage, startMcp };
