'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { indexProject } = require('./indexer');
const graph = require('./graph');

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Request too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

// The studio indexes a folder on this machine, chosen by the person
// running it. It binds to 127.0.0.1 only and never writes to the project.
function createServer(defaultRoot) {
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  let current = null;
  let currentRoot = null;

  function ensureIndexed(root) {
    const resolved = path.resolve(root || defaultRoot || '.');
    if (!current || currentRoot !== resolved) {
      current = indexProject(resolved);
      currentRoot = resolved;
    }
    return current;
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(indexHtml);
        return;
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        const payload = JSON.parse(await readBody(req) || '{}');
        const indexed = ensureIndexed(payload.root);
        switch (url.pathname) {
          case '/api/index':
            sendJson(res, 200, {
              root: indexed.root, stats: indexed.stats,
              files: indexed.files, symbols: indexed.symbols,
              hotspots: graph.hotspots(indexed, 10),
              cycles: graph.importCycles(indexed),
            });
            return;
          case '/api/context':
            sendJson(res, 200, graph.contextPack(indexed, payload.question || '', {
              budget: payload.budget || 1200,
            }));
            return;
          case '/api/neighbours':
            sendJson(res, 200, graph.neighbours(indexed, payload.symbol || '', payload.direction || 'callers'));
            return;
          case '/api/path':
            sendJson(res, 200, graph.shortestPath(indexed, payload.from || '', payload.to || ''));
            return;
          case '/api/impact':
            sendJson(res, 200, graph.impact(indexed, payload.symbol || ''));
            return;
          default:
            break;
        }
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });
}

function startServer(port = 4180, defaultRoot) {
  const server = createServer(defaultRoot);
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { createServer, startServer };
