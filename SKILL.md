---
name: cg-8
description: Index a JS/TS or Python project into a local code graph (symbols, imports, call edges) and answer where things are handled, who calls what, impact of a change, and import cycles — with file:line evidence. Use before grepping an unfamiliar codebase.
---

# CG-8

Local, read-only code graph. No cloud, account or dependencies.

## Commands

```bash
node bin/cg8.js index [root]
node bin/cg8.js context [root] "how are orders priced?" [--budget 1200]
node bin/cg8.js find [root] <symbol>
node bin/cg8.js callers|callees [root] <symbol>
node bin/cg8.js path [root] <from> <to>
node bin/cg8.js impact [root] <symbol|file>
node bin/cg8.js health [root]
node bin/cg8.js export [root] --format md|dot|json
node bin/cg8.js studio [root]
node bin/cg8.js mcp
```

## MCP tools

`code_context`, `find_symbol`, `callers_callees`, `impact`,
`graph_health` — each takes a project `root`.

## Rules for agents

- Start with `code_context` for "where/how is X handled" questions,
  then read only the files it points to.
- Check `impact` before changing a widely called symbol.
- The graph is lexical, not a compiler: dynamic dispatch and
  re-exports can hide edges. Verify with the cited file:line before
  relying on an answer, and say when the graph found nothing.
- Indexing is read-only; never write into the indexed project.
