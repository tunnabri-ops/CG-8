# CG-8

A local code graph for you and your coding agent. CG-8 indexes a
JavaScript/TypeScript and Python project into symbols, imports and call
edges, then answers questions like "how is an order total calculated?"
with ranked symbols and `file:line` evidence — instead of grepping the
whole tree and reading whole files.

No cloud, no account, no database, no dependencies. The project folder
is only read, and the same code always produces the same graph.

## Quick start

Requires Node.js 18 or newer. Nothing to install.

```bash
git clone https://github.com/tunnabri-ops/CG-8.git
cd CG-8

# Bundled sample project (JS + Python)
node bin/cg8.js demo

# Your project
node bin/cg8.js index ~/my-project
node bin/cg8.js context ~/my-project "how are orders priced?"
node bin/cg8.js callers ~/my-project calculateTotal
node bin/cg8.js path ~/my-project handleCreateOrder applyDiscount
node bin/cg8.js impact ~/my-project calculateTotal
node bin/cg8.js health ~/my-project
```

## Commands

| Command | What it does |
|---|---|
| `index [root]` | File/symbol/edge counts; `--json`, `--out graph.json` |
| `context [root] "question"` | Token-budgeted context pack: ranked symbols with signatures, callers, callees |
| `find [root] <symbol>` | Symbol locations (exact matches first) |
| `callers` / `callees` | Who calls a symbol, or what it calls, with evidence |
| `path [root] <from> <to>` | Shortest call/import path between two symbols |
| `impact [root] <symbol\|file>` | Transitive importers plus direct callers — what might break |
| `health [root]` | Import cycles, most-called hotspots, unexported symbols with no callers |
| `export [root]` | Markdown summary, Graphviz DOT (file imports) or full JSON graph |
| `studio [root]` | Local web studio on 127.0.0.1 |
| `mcp` | MCP stdio server for AI agents |

## How it works

- **Indexing.** Walks the project (skipping `node_modules`, build output
  and other noise), extracts functions, classes, methods and arrow
  functions from JS/TS and Python, resolves relative imports/requires
  and Python module imports to files, and records call sites.
  Comments and string contents are blanked first, so prose does not
  create phantom symbols or calls; template-literal expressions still
  count.
- **Call resolution.** A call is attributed to the nearest preceding
  symbol definition in its file, and resolved to a definition preferring
  the same file, then an imported file, then any file. Edges are
  deduplicated with repeat counts.
- **Context packs.** Question terms are matched against symbol and file
  names (camelCase/snake_case aware), boosted by graph centrality
  (fan-in/fan-out), and packed with signatures and relationships into
  an approximate token budget you choose.
- **Evidence everywhere.** Every answer carries `file:line` locations
  so a human or agent can verify it in one jump.

## MCP server for AI agents

```bash
node bin/cg8.js mcp
```

Five tools: `code_context`, `find_symbol`, `callers_callees`, `impact`
and `graph_health`. Each takes a project `root` and runs entirely on
your machine, so an agent can orient itself in a codebase without the
code leaving the device.

## Honest limits

- This is a lexical graph, not a compiler. Dynamic dispatch, re-exports
  through barrels, dependency injection, reflection and metaprogramming
  can hide or invent edges. Treat results as strong hints with
  evidence, not proof.
- Call attribution uses the nearest preceding definition, so nested
  closures and callbacks are approximated.
- Languages: JavaScript/TypeScript (including JSX/TSX) and Python.
  Other files are ignored, and type information is not resolved.
- One project folder at a time; cross-repo graphs are out of scope.
- Files over 1 MB are skipped, as are hidden and generated directories.

## Development

```bash
npm test   # node --test, no dependencies
```

## Inspired by

[cloudspannerecosystem/spannercg](https://github.com/cloudspannerecosystem/spannercg),
which serves one shared code graph to a whole team from Google Cloud
Spanner. CG-8 takes the same idea to the opposite end: a single-folder,
zero-setup, fully local graph for one developer and their agent.
Original implementation; no code shared.

## License

MIT
