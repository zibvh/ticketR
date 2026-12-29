import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { handler } from './server/api.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 10000);
const HOST = '0.0.0.0';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.map': 'application/json; charset=utf-8'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

async function handleApi(req, res, url) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 2_000_000) return send(res, 413, JSON.stringify({ error: 'Request too large.' }), { 'Content-Type': 'application/json' });
  }
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(',') : (v || '')]));
  const protocol = headers['x-forwarded-proto']?.split(',')[0] || 'https';
  const host = headers['x-forwarded-host'] || headers.host || 'localhost';
  headers.origin ||= `${protocol}://${host}`;
  const event = {
    httpMethod: req.method,
    path: url.pathname,
    headers,
    body: raw,
    isBase64Encoded: false
  };
  const result = await handler(event);
  const responseHeaders = { ...(result.headers || {}) };
  send(res, result.statusCode || 200, result.body || '', responseHeaders);
}

function serveStatic(req, res, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); }
  catch { return send(res, 400, 'Bad request'); }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/html/privacy') {
    res.writeHead(301, { Location: '/html/privacy.html' });
    return res.end();
  }
  const target = path.resolve(PUBLIC, `.${pathname}`);
  if (!target.startsWith(`${PUBLIC}${path.sep}`) && target !== PUBLIC) return send(res, 403, 'Forbidden');
  if (!existsSync(target) || !statSync(target).isFile()) {
    const notFound = path.join(PUBLIC, '404.html');
    if (existsSync(notFound)) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      return createReadStream(notFound).pipe(res);
    }
    return send(res, 404, 'Not found');
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/health') return send(res, 200, JSON.stringify({ ok: true, service: 'ticketR' }), { 'Content-Type': 'application/json' });
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    if (!['POST', 'OPTIONS'].includes(req.method || '')) return send(res, 405, JSON.stringify({ error: 'Method not allowed' }), { 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' });
    try { return await handleApi(req, res, url); }
    catch (error) {
      console.error('API adapter error:', error);
      return send(res, 500, JSON.stringify({ error: 'Server error' }), { 'Content-Type': 'application/json' });
    }
  }
  if (!['GET', 'HEAD'].includes(req.method || '')) return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  return serveStatic(req, res, url);
});

server.listen(PORT, HOST, () => console.log(`ticketR listening on ${HOST}:${PORT}`));
