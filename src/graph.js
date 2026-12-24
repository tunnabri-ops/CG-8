'use strict';

// Queries over an indexed code graph. Everything is deterministic and
// explains itself: results carry file:line evidence, not just names.

function symbolById(graph) {
  return new Map(graph.symbols.map((s) => [s.id, s]));
}

function findSymbols(graph, query) {
  const q = String(query).toLowerCase();
  return graph.symbols
    .filter((s) => s.name.toLowerCase() === q || s.id.toLowerCase() === q)
    .concat(graph.symbols.filter(
      (s) => s.name.toLowerCase() !== q && s.name.toLowerCase().includes(q),
    ));
}

function adjacency(graph, kinds = ['call', 'import']) {
  const out = new Map();
  const into = new Map();
  for (const edge of graph.edges) {
    if (!kinds.includes(edge.kind)) continue;
    if (!out.has(edge.from)) out.set(edge.from, []);
    if (!into.has(edge.to)) into.set(edge.to, []);
    out.get(edge.from).push(edge);
    into.get(edge.to).push(edge);
  }
  return { out, into };
}

function describeNode(graph, id) {
  const symbol = symbolById(graph).get(id);
  if (symbol) return { id, label: symbol.name, kind: symbol.kind, file: symbol.file, line: symbol.line };
  return { id, label: id, kind: 'file', file: id, line: null };
}

function neighbours(graph, query, direction = 'callers') {
  const matches = findSymbols(graph, query);
  if (matches.length === 0) return { query, matches: [], results: [] };
  const { out, into } = adjacency(graph, ['call']);
  const results = [];
  for (const match of matches.slice(0, 5)) {
    const edges = direction === 'callers' ? (into.get(match.id) || []) : (out.get(match.id) || []);
    for (const edge of edges) {
      const other = direction === 'callers' ? edge.from : edge.to;
      results.push({
        symbol: match.id,
        related: describeNode(graph, other),
        evidence: `${edge.file}:${edge.line}`,
        count: edge.count,
      });
    }
  }
  return { query, matches: matches.map((m) => m.id), results };
}

function shortestPath(graph, fromQuery, toQuery) {
  const starts = findSymbols(graph, fromQuery);
  const goals = new Set(findSymbols(graph, toQuery).map((s) => s.id));
  if (starts.length === 0 || goals.size === 0) {
    return { found: false, reason: 'Symbol not found', path: [] };
  }
  const { out } = adjacency(graph, ['call', 'import']);
  const queue = starts.map((s) => [s.id]);
  const visited = new Set(starts.map((s) => s.id));
  while (queue.length) {
    const current = queue.shift();
    const last = current[current.length - 1];
    if (goals.has(last) && current.length > 1) {
      return { found: true, path: current.map((id) => describeNode(graph, id)) };
    }
    for (const edge of out.get(last) || []) {
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push([...current, edge.to]);
      }
    }
    // Also walk from a symbol into its file's imports and vice versa.
    const symbol = symbolById(graph).get(last);
    if (symbol && !visited.has(symbol.file)) {
      visited.add(symbol.file);
      queue.push([...current, symbol.file]);
    }
  }
  return { found: false, reason: 'No call/import path between these symbols', path: [] };
}

// Files that (transitively) import the given file or the file defining
// the given symbol — what might break if it changes.
function impact(graph, query) {
  const symbolMatches = findSymbols(graph, query);
  const targetFiles = new Set(symbolMatches.map((s) => s.file));
  const fileMatch = graph.files.find((f) => f.path === query || f.path.endsWith(`/${query}`));
  if (fileMatch) targetFiles.add(fileMatch.path);
  if (targetFiles.size === 0) return { query, targets: [], affected: [] };

  const { into } = adjacency(graph, ['import']);
  const affected = new Map();
  const queue = [...targetFiles].map((f) => ({ file: f, depth: 0 }));
  const visited = new Set(targetFiles);
  while (queue.length) {
    const { file, depth } = queue.shift();
    for (const edge of into.get(file) || []) {
      if (!visited.has(edge.from)) {
        visited.add(edge.from);
        affected.set(edge.from, depth + 1);
        queue.push({ file: edge.from, depth: depth + 1 });
      }
    }
  }
  // Direct callers of matched symbols count as affected too.
  const callers = neighbours(graph, query, 'callers').results;
  return {
    query,
    targets: [...targetFiles],
    affected: [...affected.entries()]
      .map(([file, depth]) => ({ file, depth }))
      .sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file)),
    directCallers: callers,
  };
}

function importCycles(graph) {
  const { out } = adjacency(graph, ['import']);
  const cycles = [];
  const state = new Map(); // 0 unvisited, 1 in stack, 2 done
  const stack = [];
  const seen = new Set();
  function visit(node) {
    state.set(node, 1);
    stack.push(node);
    for (const edge of out.get(node) || []) {
      const target = edge.to;
      if (state.get(target) === 1) {
        const cycle = stack.slice(stack.indexOf(target)).concat(target);
        const key = [...new Set(cycle)].sort().join('|');
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      } else if (!state.get(target)) {
        visit(target);
      }
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const file of graph.files) {
    if (!state.get(file.path)) visit(file.path);
  }
  return cycles;
}

function hotspots(graph, limit = 15) {
  const { out, into } = adjacency(graph, ['call']);
  const rows = graph.symbols.map((symbol) => {
    const callers = into.get(symbol.id) || [];
    const callees = out.get(symbol.id) || [];
    return {
      id: symbol.id,
      name: symbol.name,
      kind: symbol.kind,
      file: symbol.file,
      line: symbol.line,
      fanIn: callers.length,
      callsIn: callers.reduce((sum, e) => sum + e.count, 0),
      fanOut: callees.length,
    };
  });
  return rows
    .filter((r) => r.fanIn > 0 || r.fanOut > 0)
    .sort((a, b) => b.fanIn - a.fanIn || b.callsIn - a.callsIn || a.id.localeCompare(b.id))
    .slice(0, limit);
}

function orphans(graph) {
  const { into } = adjacency(graph, ['call']);
  return graph.symbols
    .filter((s) => !s.exported && !(into.get(s.id) || []).length)
    .map((s) => ({ id: s.id, name: s.name, kind: s.kind, file: s.file, line: s.line }));
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'how', 'does', 'do', 'is', 'are', 'what', 'where',
  'when', 'why', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'with',
  'code', 'function', 'file', 'work', 'works', 'handle', 'handles',
]);

function splitIdentifier(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

// Ranks symbols for a natural-language question and packs the best
// signatures + relationships into a token budget, so an agent can start
// from evidence instead of grepping the whole tree.
function contextPack(graph, question, options = {}) {
  const budget = options.budget || 1200;
  const terms = [...new Set(
    String(question).toLowerCase().split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2 && !STOP_WORDS.has(t)),
  )];
  const { out, into } = adjacency(graph, ['call']);
  const scored = graph.symbols.map((symbol) => {
    const nameParts = splitIdentifier(symbol.name);
    const fileParts = splitIdentifier(symbol.file.replace(/\.[^.]+$/, ''));
    let score = 0;
    const matched = [];
    for (const term of terms) {
      if (nameParts.includes(term)) { score += 10; matched.push(term); }
      else if (symbol.name.toLowerCase().includes(term)) { score += 5; matched.push(term); }
      if (fileParts.includes(term)) score += 3;
    }
    const fanIn = (into.get(symbol.id) || []).length;
    const fanOut = (out.get(symbol.id) || []).length;
    if (score > 0) score += Math.min(fanIn, 5) + Math.min(fanOut, 3);
    return { symbol, score, matched, fanIn, fanOut };
  }).filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.symbol.id.localeCompare(b.symbol.id));

  const lines = [
    `# Context pack: ${question}`,
    '',
    `Indexed ${graph.stats.files} files, ${graph.stats.symbols} symbols, ${graph.stats.calls} call edges. Ranked by term match plus graph centrality.`,
    '',
  ];
  let used = Math.ceil(lines.join('\n').length / 4);
  const included = [];
  for (const row of scored) {
    const s = row.symbol;
    const callers = (into.get(s.id) || []).map((e) => describeNode(graph, e.from).label);
    const callees = (out.get(s.id) || []).map((e) => describeNode(graph, e.to).label);
    const block = [
      `## ${s.name} (${s.kind}) — ${s.file}:${s.line}`,
      `\`${s.signature}\``,
      callers.length ? `Called by: ${[...new Set(callers)].join(', ')}` : null,
      callees.length ? `Calls: ${[...new Set(callees)].join(', ')}` : null,
      '',
    ].filter(Boolean).join('\n');
    const cost = Math.ceil(block.length / 4);
    if (used + cost > budget && included.length > 0) continue;
    lines.push(block);
    used += cost;
    included.push(s.id);
    if (included.length >= (options.limit || 12)) break;
  }
  if (included.length === 0) {
    lines.push('No symbols matched the question terms. Try naming a feature, file or function from the codebase.');
  }
  return { question, terms, included, estimatedTokens: used, budget, markdown: lines.join('\n') };
}

function toDot(graph) {
  const lines = ['digraph codegraph {', '  rankdir=LR;'];
  for (const file of graph.files) {
    lines.push(`  "${file.path}" [shape=box];`);
  }
  for (const edge of graph.edges) {
    if (edge.kind === 'import') lines.push(`  "${edge.from}" -> "${edge.to}";`);
  }
  lines.push('}');
  return lines.join('\n');
}

function toMarkdown(graph) {
  const lines = [
    '# Code graph summary',
    '',
    `${graph.stats.files} files · ${graph.stats.lines} lines · ${graph.stats.symbols} symbols · ${graph.stats.imports} import edges · ${graph.stats.calls} call edges`,
    '',
    '## Hotspots (most called)',
    '',
    '| Symbol | Location | Callers | Calls |',
    '|---|---|---:|---:|',
  ];
  for (const row of hotspots(graph, 10)) {
    lines.push(`| \`${row.name}\` | ${row.file}:${row.line} | ${row.fanIn} | ${row.callsIn} |`);
  }
  const cycles = importCycles(graph);
  lines.push('', '## Import cycles', '');
  if (cycles.length === 0) lines.push('None found.');
  for (const cycle of cycles) lines.push(`- ${cycle.join(' → ')}`);
  lines.push('', '## Files', '');
  for (const file of graph.files) {
    lines.push(`- \`${file.path}\` (${file.language}, ${file.lines} lines, ${file.symbols.length} symbols)`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  findSymbols, neighbours, shortestPath, impact, importCycles,
  hotspots, orphans, contextPack, toDot, toMarkdown, describeNode,
};
