#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { indexProject } = require('../src/indexer');
const graph = require('../src/graph');
const { startServer } = require('../src/server');
const { startMcp } = require('../src/mcp');

const HELP = `CG-8 — a local code graph for you and your coding agent.
Indexes JavaScript/TypeScript and Python into symbols, imports and call
edges, then answers with file:line evidence. No cloud, no account, no
dependencies; the project folder is only read.

Usage:
  cg8 index [root] [--json] [--out graph.json]
  cg8 context [root] "how are orders priced?" [--budget 1200]
  cg8 find [root] <symbol>
  cg8 callers [root] <symbol>        Who calls it
  cg8 callees [root] <symbol>        What it calls
  cg8 path [root] <from> <to>        Shortest call/import path
  cg8 impact [root] <symbol|file>    What might break if it changes
  cg8 health [root]                  Cycles, hotspots, orphans
  cg8 export [root] [--format md|dot|json] [--out file]
  cg8 demo                           Run against the bundled sample project
  cg8 studio [root] [--port 4180]    Local web studio on 127.0.0.1
  cg8 mcp                            MCP stdio server for AI agents

Root defaults to the current directory.
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (key === 'json') flags.json = true;
      else flags[key] = argv[++i];
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

// Commands accept an optional root first: if the first positional is an
// existing directory, treat it as root and shift the rest.
function splitRoot(positional) {
  if (positional.length > 1 && fs.existsSync(positional[0])
    && fs.statSync(positional[0]).isDirectory()) {
    return { root: positional[0], rest: positional.slice(1) };
  }
  return { root: '.', rest: positional };
}

function printNeighbours(result, direction) {
  if (result.matches.length === 0) {
    console.log(`No symbol matches "${result.query}".`);
    return;
  }
  console.log(`${direction === 'callers' ? 'Callers of' : 'Callees of'} ${result.matches.join(', ')}:`);
  if (result.results.length === 0) console.log('  (none found)');
  for (const row of result.results) {
    console.log(`  ${row.related.label} (${row.related.kind}) at ${row.evidence}${row.count > 1 ? ` x${row.count}` : ''}`);
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseArgs(rest);
  const sample = path.join(__dirname, '..', 'examples', 'sample-project');

  switch (command) {
    case 'index': {
      const g = indexProject(positional[0] || '.');
      if (flags.out) {
        fs.writeFileSync(flags.out, `${JSON.stringify(g, null, 2)}\n`);
        console.error(`Wrote graph to ${flags.out}`);
      }
      if (flags.json) {
        console.log(JSON.stringify({ root: g.root, stats: g.stats }, null, 2));
      } else {
        console.log(`${g.root}`);
        console.log(`${g.stats.files} files · ${g.stats.lines} lines · ${g.stats.symbols} symbols · ${g.stats.imports} import edges · ${g.stats.calls} call edges`);
        for (const file of g.files) {
          console.log(`  ${file.path} (${file.symbols.length} symbols${file.imports.length ? `, imports ${file.imports.join(', ')}` : ''})`);
        }
      }
      break;
    }
    case 'context': {
      const { root, rest: args } = splitRoot(positional);
      const pack = graph.contextPack(indexProject(root), args.join(' '), {
        budget: Number(flags.budget || 1200),
      });
      console.log(pack.markdown);
      console.error(`(~${pack.estimatedTokens} of ${pack.budget} tokens, ${pack.included.length} symbols)`);
      break;
    }
    case 'find': {
      const { root, rest: args } = splitRoot(positional);
      const matches = graph.findSymbols(indexProject(root), args[0] || '');
      if (!matches.length) console.log(`No symbol matches "${args[0]}".`);
      for (const s of matches) console.log(`${s.name} (${s.kind}) ${s.file}:${s.line} — ${s.signature}`);
      break;
    }
    case 'callers':
    case 'callees': {
      const { root, rest: args } = splitRoot(positional);
      printNeighbours(graph.neighbours(indexProject(root), args[0] || '', command), command);
      break;
    }
    case 'path': {
      const { root, rest: args } = splitRoot(positional);
      const result = graph.shortestPath(indexProject(root), args[0] || '', args[1] || '');
      if (!result.found) console.log(result.reason);
      else console.log(result.path.map((n) => `${n.label}${n.line ? ` (${n.file}:${n.line})` : ''}`).join(' → '));
      break;
    }
    case 'impact': {
      const { root, rest: args } = splitRoot(positional);
      const result = graph.impact(indexProject(root), args[0] || '');
      if (!result.targets.length) {
        console.log(`No symbol or file matches "${args[0]}".`);
        break;
      }
      console.log(`Changing ${result.targets.join(', ')} affects:`);
      if (!result.affected.length) console.log('  (no importing files)');
      for (const row of result.affected) console.log(`  ${row.file} (depth ${row.depth})`);
      for (const caller of result.directCallers) {
        console.log(`  direct caller ${caller.related.label} at ${caller.evidence}`);
      }
      break;
    }
    case 'health': {
      const g = indexProject(positional[0] || '.');
      const cycles = graph.importCycles(g);
      console.log(`Import cycles: ${cycles.length}`);
      for (const cycle of cycles) console.log(`  ${cycle.join(' → ')}`);
      console.log('Hotspots (most called):');
      for (const row of graph.hotspots(g, 10)) {
        console.log(`  ${row.name} ${row.file}:${row.line} — ${row.fanIn} callers, ${row.callsIn} calls`);
      }
      const orphans = graph.orphans(g);
      console.log(`Unexported symbols with no callers: ${orphans.length}`);
      for (const orphan of orphans) console.log(`  ${orphan.name} ${orphan.file}:${orphan.line}`);
      break;
    }
    case 'export': {
      const { root } = splitRoot(positional.length ? positional : ['.']);
      const g = indexProject(root === '.' && positional[0] ? positional[0] : root);
      const format = flags.format || 'md';
      const output = format === 'dot' ? graph.toDot(g)
        : format === 'json' ? `${JSON.stringify(g, null, 2)}\n`
          : graph.toMarkdown(g);
      if (flags.out) {
        fs.writeFileSync(flags.out, output);
        console.error(`Wrote ${flags.out}`);
      } else {
        process.stdout.write(output.endsWith('\n') ? output : `${output}\n`);
      }
      break;
    }
    case 'demo': {
      const g = indexProject(sample);
      console.log(`${g.stats.files} files · ${g.stats.symbols} symbols · ${g.stats.imports} import edges · ${g.stats.calls} call edges\n`);
      console.log(graph.contextPack(g, 'how is an order total calculated with discount?').markdown);
      break;
    }
    case 'studio': {
      const port = Number(flags.port || 4180);
      const server = await startServer(port, positional[0] || '.');
      console.log(`CG-8 studio at http://127.0.0.1:${server.address().port} (local only, Ctrl+C to stop)`);
      break;
    }
    case 'mcp':
      startMcp();
      break;
    case 'help':
    case '--help':
    case '-h':
    case undefined:
      console.log(HELP);
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(HELP);
      process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { HELP };
