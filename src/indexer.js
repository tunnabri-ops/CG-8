'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next',
  'vendor', '__pycache__', '.venv', 'venv', 'target', '.cache',
]);
const JS_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts']);
const PY_EXT = new Set(['.py']);
const MAX_FILE_BYTES = 1024 * 1024;

function walk(root, options = {}) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.') {
        if (entry.isDirectory() && !options.includeHidden) continue;
        if (!entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (JS_EXT.has(ext) || PY_EXT.has(ext)) files.push(full);
      }
    }
  }
  return files.sort();
}

// Removes comments and string contents (keeping line structure) so symbol
// and call detection does not fire on prose. Template literal ${...}
// expressions are kept.
function stripNoise(source, language) {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1] || '';
    if (language === 'js' && ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') { out += ' '; i++; }
    } else if (language === 'js' && ch === '/' && next === '*') {
      out += '  '; i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += '  '; i += 2;
    } else if (language === 'py' && ch === '#') {
      while (i < n && source[i] !== '\n') { out += ' '; i++; }
    } else if (ch === '"' || ch === "'" || (language === 'js' && ch === '`')) {
      const quote = ch;
      out += quote; i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\') { out += '  '; i += 2; continue; }
        if (language === 'js' && quote === '`' && source[i] === '$' && source[i + 1] === '{') {
          // Keep the expression, blank only the literal parts around it.
          let depth = 0;
          while (i < n) {
            out += source[i];
            if (source[i] === '{') depth++;
            if (source[i] === '}') { depth--; i++; if (depth === 0) break; continue; }
            i++;
          }
          continue;
        }
        out += source[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += quote; i++;
    } else {
      out += ch; i++;
    }
  }
  return out;
}

function lineAt(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function extractJs(source) {
  const clean = stripNoise(source, 'js');
  const symbols = [];
  const imports = [];
  const patterns = [
    { kind: 'function', re: /(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g },
    { kind: 'class', re: /(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([\w$.]+))?/g },
    { kind: 'function', re: /(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/g },
    { kind: 'function', re: /(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\s*\(([^)]*)\)/g },
    { kind: 'method', re: /(?:^[ \t]{2,}|[{;][ \t]*)(?:static\s+|async\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/gm },
  ];
  const seen = new Set();
  for (const { kind, re } of patterns) {
    for (const match of clean.matchAll(re)) {
      const name = match[1];
      if (['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor'].includes(name)) continue;
      const line = lineAt(clean, match.index);
      const key = `${name}@${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      symbols.push({
        name, kind, line,
        params: (match[2] || '').trim(),
        exported: /export/.test(match[0].slice(0, 12)) || kind === 'method',
      });
    }
  }
  for (const match of source.matchAll(/(?:import\s+(?:[^'"]*?\s+from\s+)?|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
    imports.push(match[1]);
  }
  const exportsList = [];
  for (const match of clean.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    exportsList.push(match[1]);
  }
  for (const match of clean.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (name) exportsList.push(name);
    }
  }
  if (/module\.exports\s*=/.test(clean)) {
    const obj = clean.match(/module\.exports\s*=\s*\{([^}]+)\}/);
    if (obj) {
      for (const part of obj[1].split(',')) {
        const name = part.trim().split(':')[0].trim();
        if (/^[A-Za-z_$][\w$]*$/.test(name)) exportsList.push(name);
      }
    }
  }
  return { symbols, imports, exports: [...new Set(exportsList)], clean };
}

function extractPy(source) {
  const clean = stripNoise(source, 'py');
  const symbols = [];
  const imports = [];
  for (const match of clean.matchAll(/^([ \t]*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/gm)) {
    symbols.push({
      name: match[2],
      kind: match[1].length ? 'method' : 'function',
      line: lineAt(clean, match.index),
      params: (match[3] || '').trim(),
      exported: !match[2].startsWith('_'),
    });
  }
  for (const match of clean.matchAll(/^class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?/gm)) {
    symbols.push({
      name: match[1], kind: 'class', line: lineAt(clean, match.index),
      params: (match[2] || '').trim(), exported: !match[1].startsWith('_'),
    });
  }
  for (const match of source.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gm)) {
    imports.push(match[1] || match[2]);
  }
  return {
    symbols, imports,
    exports: symbols.filter((s) => s.exported).map((s) => s.name),
    clean,
  };
}

const CALL_RE = /([A-Za-z_$][\w$]*)\s*\(/g;
const CALL_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof',
  'new', 'await', 'yield', 'delete', 'void', 'in', 'of', 'print', 'len',
  'str', 'int', 'float', 'list', 'dict', 'set', 'range', 'super', 'require',
]);

// Finds call sites and attributes each to the nearest preceding symbol
// definition in the same file (a documented approximation).
function extractCalls(clean, symbols) {
  const sorted = [...symbols].sort((a, b) => a.line - b.line);
  const calls = [];
  const lines = clean.split('\n');
  lines.forEach((text, idx) => {
    const line = idx + 1;
    for (const match of text.matchAll(CALL_RE)) {
      const name = match[1];
      if (CALL_KEYWORDS.has(name)) continue;
      // Skip the definition itself.
      if (sorted.some((s) => s.line === line && s.name === name)) continue;
      let caller = null;
      for (const symbol of sorted) {
        if (symbol.line < line) caller = symbol;
        else break;
      }
      calls.push({ callee: name, caller: caller ? caller.name : null, line });
    }
  });
  return calls;
}

function resolveImport(fromFile, specifier, fileSet, root) {
  if (!specifier.startsWith('.') && !specifier.startsWith('/')) {
    // Python dotted module: try to map to a file under root.
    const asPath = specifier.replace(/\./g, '/');
    for (const candidate of [`${asPath}.py`, `${asPath}/__init__.py`]) {
      if (fileSet.has(candidate)) return candidate;
    }
    return null;
  }
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  const candidates = [
    base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.ts`, `${base}.tsx`,
    `${base}.jsx`, `${base}.py`, `${base}/index.js`, `${base}/index.ts`, `${base}/__init__.py`,
  ];
  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return candidate;
  }
  void root;
  return null;
}

function indexProject(rootInput, options = {}) {
  const root = path.resolve(rootInput || '.');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Not a directory: ${root}`);
  }
  const absoluteFiles = walk(root, options);
  const relFiles = absoluteFiles.map((f) => path.relative(root, f).split(path.sep).join('/'));
  const fileSet = new Set(relFiles);

  const files = [];
  const symbols = [];
  const edges = []; // {from, to, kind: import|call, file, line}

  absoluteFiles.forEach((absolute, i) => {
    const rel = relFiles[i];
    let source;
    try {
      if (fs.statSync(absolute).size > MAX_FILE_BYTES) return;
      source = fs.readFileSync(absolute, 'utf8');
    } catch {
      return;
    }
    const language = PY_EXT.has(path.extname(rel).toLowerCase()) ? 'py' : 'js';
    const extracted = language === 'py' ? extractPy(source) : extractJs(source);
    const lines = source.split('\n');
    const fileSymbols = extracted.symbols.map((s) => ({
      id: `${rel}#${s.name}`,
      name: s.name,
      kind: s.kind,
      file: rel,
      line: s.line,
      params: s.params,
      exported: s.exported || extracted.exports.includes(s.name),
      signature: (lines[s.line - 1] || '').trim().slice(0, 160),
    }));
    symbols.push(...fileSymbols);

    const resolvedImports = [];
    for (const specifier of extracted.imports) {
      const target = resolveImport(rel, specifier, fileSet, root);
      if (target && target !== rel) {
        resolvedImports.push(target);
        edges.push({ from: rel, to: target, kind: 'import', file: rel, line: null });
      }
    }

    files.push({
      path: rel,
      language,
      lines: lines.length,
      symbols: fileSymbols.map((s) => s.name),
      imports: [...new Set(resolvedImports)],
      externalImports: extracted.imports.filter((s) => !resolveImport(rel, s, fileSet, root)),
      exports: extracted.exports,
    });

    for (const call of extractCalls(extracted.clean, extracted.symbols)) {
      edges.push({
        from: call.caller ? `${rel}#${call.caller}` : rel,
        toName: call.callee,
        kind: 'call',
        file: rel,
        line: call.line,
      });
    }
  });

  // Resolve call edges to symbol ids where the callee is known. Prefer a
  // definition in the same file, then in an imported file, then any file.
  const byName = new Map();
  for (const symbol of symbols) {
    if (!byName.has(symbol.name)) byName.set(symbol.name, []);
    byName.get(symbol.name).push(symbol);
  }
  const importsByFile = new Map(files.map((f) => [f.path, new Set(f.imports)]));
  const resolvedEdges = [];
  for (const edge of edges) {
    if (edge.kind === 'import') {
      resolvedEdges.push({ ...edge, to: edge.to });
      continue;
    }
    const candidates = byName.get(edge.toName) || [];
    if (candidates.length === 0) continue;
    const sameFile = candidates.find((c) => c.file === edge.file);
    const imported = candidates.find((c) => importsByFile.get(edge.file)?.has(c.file));
    const target = sameFile || imported || candidates[0];
    if (target.id === edge.from) continue;
    resolvedEdges.push({ from: edge.from, to: target.id, kind: 'call', file: edge.file, line: edge.line });
  }

  // Dedupe edges, counting repeats.
  const edgeMap = new Map();
  for (const edge of resolvedEdges) {
    const key = `${edge.kind}|${edge.from}|${edge.to}`;
    const existing = edgeMap.get(key);
    if (existing) existing.count++;
    else edgeMap.set(key, { ...edge, count: 1 });
  }

  return {
    root,
    generatedAt: new Date().toISOString(),
    files,
    symbols,
    edges: [...edgeMap.values()],
    stats: {
      files: files.length,
      symbols: symbols.length,
      imports: [...edgeMap.values()].filter((e) => e.kind === 'import').length,
      calls: [...edgeMap.values()].filter((e) => e.kind === 'call').length,
      lines: files.reduce((sum, f) => sum + f.lines, 0),
    },
  };
}

module.exports = { indexProject, extractJs, extractPy, stripNoise, walk };
