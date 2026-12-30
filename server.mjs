import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { MongoClient, ObjectId } from 'mongodb';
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


let shareDbPromise;
async function sharePage(req,res,id){
  try{
    if(!ObjectId.isValid(id))return send(res,404,'Event not found.');
    if(!process.env.MONGODB_URI)return send(res,503,'Event sharing is temporarily unavailable.');
    if(!shareDbPromise)shareDbPromise=new MongoClient(process.env.MONGODB_URI).connect();
    const database=(await shareDbPromise).db(process.env.MONGODB_DB||'ticketr');
    const event=await database.collection('events').findOne({_id:new ObjectId(id),status:'published'});
    if(!event)return send(res,404,'Event not found.');
    const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const protocol=req.headers['x-forwarded-proto']?.split(',')[0]||'https',host=req.headers['x-forwarded-host']||req.headers.host||'ticketr.run.place';
    const origin=`${protocol}://${host}`,url=`${origin}/e/${id}`,destination=`${origin}/html/event.html?id=${id}`;
    const image=event.bannerUrl||event.posterUrl||`${origin}/assets/ticketR-social.png`;
    const poster=event.posterUrl||image;
    const extraPoster=event.bannerUrl&&event.posterUrl?`<meta property="og:image" content="${esc(poster)}"><meta property="og:image:alt" content="${esc(event.title)} event poster">`:'';
    const description=String(event.description||'Discover this event on ticketR.').slice(0,260);
    const title=`${event.title} — ticketR`;
    const date=event.date?new Date(`${event.date}T00:00:00Z`).toLocaleDateString('en-NG',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):'Date to be announced';
    const details=`${date} · ${event.venue||'Venue to be announced'}${event.city?`, ${event.city}`:''}. ${description}`;
    const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(details)}"><meta name="author" content="Creovah"><meta property="og:type" content="website"><meta property="og:site_name" content="ticketR"><meta property="og:title" content="${esc(event.title)}"><meta property="og:description" content="${esc(details)}"><meta property="og:image" content="${esc(image)}"><meta property="og:image:alt" content="${esc(event.title)} event banner">${extraPoster}<meta property="og:url" content="${esc(url)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(event.title)}"><meta name="twitter:description" content="${esc(details)}"><meta name="twitter:image" content="${esc(image)}"><link rel="canonical" href="${esc(url)}"><meta http-equiv="refresh" content="0;url=${esc(destination)}"></head><body><p>Opening ${esc(event.title)} on <a href="${esc(destination)}">ticketR</a>…</p><script>location.replace(${JSON.stringify(destination)})</script></body></html>`;
    return send(res,200,html,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=120'});
  }catch(error){console.error('Event share page failed:',error);return send(res,500,'Could not load event preview.');}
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
  const shareMatch=url.pathname.match(/^\/e\/([a-f0-9]{24})$/i);if(shareMatch&&['GET','HEAD'].includes(req.method||'')){if(req.method==='HEAD')return send(res,200,'',{'Content-Type':'text/html; charset=utf-8'});return sharePage(req,res,shareMatch[1]);}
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
