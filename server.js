'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const config = require('./lib/config');
const store = require('./lib/store');
const audit = require('./lib/audit');
const release = require('./lib/release');
const jellyfin = require('./lib/jellyfin');
const upload = require('./lib/upload');

store.load();

const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) { reject(new Error('Body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON')); } });
  });
}

function authorised(req) {
  if (!config.password) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const pass = Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':');
  return pass === config.password;
}

async function folderStatus() {
  const check = (p) => fs.promises.access(p, fs.constants.W_OK).then(() => true, () => false);
  return {
    pendingMovies: { path: config.pendingMovies, ok: await check(config.pendingMovies) },
    pendingSeries: { path: config.pendingSeries, ok: await check(config.pendingSeries) },
    movies: { path: config.moviesDir, ok: await check(config.moviesDir) },
    series: { path: config.seriesDir, ok: await check(config.seriesDir) }
  };
}

async function streamFile(res, file) {
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'max-age=3600' });
  fs.createReadStream(file).pipe(res);
}

const routes = {
  'GET /api/status': async () => {
    let jf = null, jfError = null;
    try { jf = await jellyfin.ping(); } catch (e) { jfError = e.message; }
    return { version: config.version, jellyfin: jf, jellyfinError: jfError, folders: await folderStatus(), auditRunning: audit.isRunning(), tz: process.env.TZ || 'UTC' };
  },
  'GET /api/audit': async () => audit.get() || { scannedAt: null, files: [], summary: null, reasons: audit.REASONS },
  'POST /api/audit/refresh': async () => { await audit.run(); return { ok: true }; },
  'GET /api/releases': async () => release.view(),
  'GET /api/folders': async () => release.folders(),
  'POST /api/movies/schedule': async (b) => { release.scheduleMovie(b.rel, b.releaseAt); return { ok: true }; },
  'POST /api/movies/unschedule': async (b) => { release.unscheduleMovie(b.rel); return { ok: true }; },
  'POST /api/movies/release-now': async (b) => release.releaseNow('movie', b.rel),
  'POST /api/series/schedule': async (b) => { await release.scheduleSeries(b.rel, b); return { ok: true }; },
  'POST /api/series/unschedule': async (b) => { release.unscheduleSeries(b.rel); return { ok: true }; },
  'POST /api/series/pause': async (b) => { await release.setPaused(b.rel, !!b.paused); return { ok: true }; },
  'POST /api/series/release-next': async (b) => release.releaseNextEpisode(b.rel),
  'POST /api/episodes/release-now': async (b) => release.releaseNow('episode', b.rel, b.show),
  'POST /api/upload/init': async (b) => upload.init(b),
  'POST /api/upload/cancel': async (b) => { await upload.cancel(b.id); return { ok: true }; }
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') return send(res, 200, 'ok', 'text/plain');
  if (!authorised(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Marquee"' });
    return res.end('Login required');
  }
  try {
    const key = `${req.method} ${url.pathname}`;
    if (routes[key]) {
      const body = req.method === 'POST' ? await readBody(req) : {};
      return send(res, 200, await routes[key](body));
    }
    if (req.method === 'PUT' && url.pathname.startsWith('/api/upload/')) {
      const id = url.pathname.split('/').pop();
      return send(res, 200, await upload.chunk(id, url.searchParams.get('offset'), req));
    }
    if (key === 'GET /api/audit.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="marquee-library.csv"' });
      return res.end(audit.csv());
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/poster/')) {
      const id = url.pathname.split('/').pop();
      if (!/^[A-Za-z0-9-]+$/.test(id)) return send(res, 400, { error: 'bad id' });
      try {
        const r = await jellyfin.image(id, Number(url.searchParams.get('w')) || 300);
        res.writeHead(200, { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'max-age=86400' });
        return Readable.fromWeb(r.body).pipe(res);
      } catch { return send(res, 404, { error: 'no image' }); }
    }
    if (req.method === 'GET' && url.pathname === '/api/holding-art') {
      const file = await release.artPath(url.searchParams.get('kind'), url.searchParams.get('rel') || '').catch(() => null);
      return file ? streamFile(res, file) : send(res, 404, { error: 'no art' });
    }
    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const file = path.resolve(PUBLIC, rel);
      if (file.startsWith(PUBLIC + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return streamFile(res, file);
      return send(res, 404, 'Not found', 'text/plain');
    }
    send(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(`[api] ${req.method} ${url.pathname}:`, err.message);
    send(res, 400, { error: err.message });
  }
});

server.listen(config.port, () => {
  console.log(`Marquee ${config.version} on :${config.port} (TZ ${process.env.TZ || 'UTC'})`);
  console.log(`Holding: ${config.pendingMovies} | ${config.pendingSeries}`);
  console.log(`Library: ${config.moviesDir} | ${config.seriesDir}`);
});

// Uploads: forget week-old unfinished parts
upload.sweep();
setInterval(() => upload.sweep(), 86400000);

// Release clock
setInterval(() => release.tick().catch((e) => console.error('[tick]', e.message)), config.tickSeconds * 1000);
setTimeout(() => release.tick().catch((e) => console.error('[tick]', e.message)), 3000);

// Library scan: on start, then every N minutes
const scan = () => audit.run().then((c) => console.log(`[audit] ${c.files.length} files, ${c.summary.rip} need a rip`)).catch((e) => console.error('[audit]', e.message));
setTimeout(scan, 5000);
if (config.auditIntervalMinutes > 0) setInterval(scan, config.auditIntervalMinutes * 60000);

process.on('SIGTERM', () => server.close(() => process.exit(0)));
