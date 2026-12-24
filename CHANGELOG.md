# Changelog

## 1.0.0 — 2026-12-25

Initial release.

- Indexer for JavaScript/TypeScript and Python: symbols (functions,
  classes, methods, arrow functions), resolved imports, call edges with
  same-file/imported-file preference, comment and string blanking.
- Queries: symbol search, callers/callees, shortest path, change
  impact, import cycles, hotspots, orphan symbols.
- Token-budgeted context packs ranking symbols by question terms plus
  graph centrality, with signatures and file:line evidence.
- Exports: Markdown summary, Graphviz DOT, full JSON graph.
- Local web studio on 127.0.0.1 and an MCP stdio server with five
  tools for AI agents.
- Bundled JS + Python sample project and automated tests.
