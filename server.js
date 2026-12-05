const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadRecords, buildDashboard } = require('./data');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const records = loadRecords();

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/api/health') {
      res.end(JSON.stringify({ ok: true, rows: records.length }));
      return;
    }
    if (url.pathname !== '/api/dashboard') {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    const data = buildDashboard(records, {
      service: url.searchParams.get('service') || 'all',
      from: url.searchParams.get('from') || '',
      to: url.searchParams.get('to') || '',
      search: url.searchParams.get('search') || '',
    });
    res.end(JSON.stringify(data));
    return;
  }

  const requested = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const file = path.resolve(PUBLIC, requested);
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(file, (error, contents) => {
    if (error) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(file);
    res.setHeader('Content-Type', ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' })[ext] || 'application/octet-stream');
    res.end(contents);
  });
});

server.listen(PORT, () => console.log(`Service usage dashboard running at http://localhost:${PORT}`));
