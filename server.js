// BriefLint server: serves the static app and lets a student share a parsed
// brief with classmates via a short link. Zero dependencies (Node built-ins only).
// Only the BRIEF text is ever sent here - never the student's own submission.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB = path.join(DATA_DIR, 'briefs.json');
const MAX_BRIEF = 20000; // characters
const MAX_TITLE = 120;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };

fs.mkdirSync(DATA_DIR, { recursive: true });
let briefs = {};
try { briefs = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch { briefs = {}; }
function save() {
  const tmp = DB + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(briefs, null, 1));
  fs.renameSync(tmp, DB); // atomic replace, so a crash can't leave half a file
}

// Simple per-IP rate limit for creating share links.
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 10;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(res, file) {
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(full, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    send(res, 200, data, TYPES[path.extname(full)] || 'application/octet-stream');
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (req.method === 'POST' && p === '/api/briefs') {
      const ip = req.socket.remoteAddress || '?';
      if (limited(ip)) return send(res, 429, { error: 'Too many share links. Try again in a minute.' });
      let body;
      try { body = JSON.parse(await readBody(req, MAX_BRIEF * 4 + 1000)); } catch (e) { return send(res, e.status || 400, { error: e.status ? 'Brief too large' : 'Invalid JSON' }); }
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, MAX_TITLE) : '';
      if (!text) return send(res, 400, { error: 'Brief text is empty' });
      if (text.length > MAX_BRIEF) return send(res, 413, { error: `Brief is longer than ${MAX_BRIEF} characters` });
      const id = crypto.randomBytes(5).toString('base64url');
      briefs[id] = { title, text, created: new Date().toISOString() };
      save();
      return send(res, 201, { id, url: `/b/${id}` });
    }
    const m = p.match(/^\/api\/briefs\/([A-Za-z0-9_-]{4,20})$/);
    if (req.method === 'GET' && m) {
      const b = briefs[m[1]];
      return b ? send(res, 200, { id: m[1], ...b }) : send(res, 404, { error: 'Brief not found' });
    }
    if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, briefs: Object.keys(briefs).length });
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    if (p === '/' || /^\/b\/[A-Za-z0-9_-]+$/.test(p)) return serveStatic(res, 'index.html');
    return serveStatic(res, decodeURIComponent(p.slice(1)));
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server error' });
  }
});

if (require.main === module) server.listen(PORT, () => console.log(`BriefLint on http://localhost:${PORT}`));
module.exports = server;
