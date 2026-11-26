'use strict';
// Resumable, chunked uploads into the holding folder.
// Parts live in <pending>/.uploads (hidden from scans) and are renamed into place when complete.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const MAX_CHUNK = 128 * 1024 * 1024;
const partsDir = () => path.join(config.pendingDir, '.uploads');

function clean(name) {
  return String(name || '')
    .normalize('NFC')
    .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 200);
}

// Season folder name: reuse the show's own (in the library or holding), else follow the style of its
// other seasons, else "S01" / "Specials".
async function seasonFolder(unit, season) {
  const names = [];
  for (const base of [config.mediaDir, config.pendingDir]) {
    try { for (const d of await fsp.readdir(path.join(base, unit), { withFileTypes: true })) if (d.isDirectory()) names.push(d.name); } catch { /* new show */ }
  }
  const num = (n) => { const m = n.match(/^(?:season\s*|s)(\d+)$/i); return m ? Number(m[1]) : /^specials?$/i.test(n) ? 0 : null; };
  const same = names.find((n) => num(n) === season);
  if (same) return same;
  if (season === 0) return 'Specials';
  const long = names.some((n) => /^season\s*\d+$/i.test(n));
  return long ? `Season ${String(season).padStart(2, '0')}` : `S${String(season).padStart(2, '0')}`;
}

// Holding mirrors the media folder: <library>/[<Franchise> (franchise)/]<Film>/file
// or <library>/[<Source>/]<Show>/Season XX/file
async function targetFor(b) {
  const file = clean(b.name);
  if (!file) throw new Error('File name missing');
  const library = clean(b.library);
  if (!library || library.startsWith('_') || config.libraryExclude.includes(library.toLowerCase())) throw new Error('Pick a library');
  const libDir = path.join(config.pendingDir, library);
  if (b.kind === 'movie') {
    const folder = clean(b.folder);
    if (!folder) throw new Error('Film title missing');
    let franchise = clean(b.franchise);
    if (franchise && !/\(franchise\)$/i.test(franchise)) franchise += ' (franchise)';
    const dir = franchise ? path.join(libDir, franchise, folder) : path.join(libDir, folder);
    return { dir, file, unit: path.relative(config.pendingDir, dir) };
  }
  if (b.kind === 'series') {
    const show = clean(b.folder);
    if (!show) throw new Error('Show name missing');
    const group = clean(b.group);
    const showDir = group ? path.join(libDir, group, show) : path.join(libDir, show);
    const unit = path.relative(config.pendingDir, showDir);
    const season = Number(b.season);
    const seasonDir = Number.isInteger(season) && season >= 0 ? await seasonFolder(unit, season) : null;
    return { dir: seasonDir ? path.join(showDir, seasonDir) : showDir, file, unit };
  }
  throw new Error('Unknown upload kind');
}

async function ownerOfPending() {
  try { const st = await fsp.stat(config.pendingDir); return { uid: st.uid, gid: st.gid }; } catch { return null; }
}

async function readMeta(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('Bad upload id');
  const meta = JSON.parse(await fsp.readFile(path.join(partsDir(), id + '.json'), 'utf8'));
  let offset = 0;
  try { offset = (await fsp.stat(path.join(partsDir(), id + '.part'))).size; } catch { /* nothing yet */ }
  return Object.assign(meta, { offset });
}

async function init(b) {
  const size = Number(b.size);
  if (!Number.isFinite(size) || size < 0) throw new Error('File size missing');
  const t = await targetFor(b);
  const dest = path.join(t.dir, t.file);
  const rel = path.relative(config.pendingDir, dest);
  if (rel.startsWith('..')) throw new Error('Path outside the holding folder');

  // Already there with the same size: nothing to do.
  try {
    const st = await fsp.stat(dest);
    if (st.size === size) return { id: null, done: true, offset: size, dest: rel, unit: t.unit };
    throw new Error(`“${t.file}” already exists in holding with a different size`);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }

  if (size === 0) {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, '');
    return { id: null, done: true, offset: 0, dest: rel, unit: t.unit };
  }

  const id = crypto.createHash('sha1').update(dest + '|' + size).digest('hex').slice(0, 24);
  await fsp.mkdir(partsDir(), { recursive: true });
  const metaFile = path.join(partsDir(), id + '.json');
  await fsp.writeFile(metaFile, JSON.stringify({ id, dest, size, started: new Date().toISOString() }));
  const meta = await readMeta(id);
  return { id, done: false, offset: meta.offset, dest: rel, unit: t.unit };
}

async function finish(meta) {
  const part = path.join(partsDir(), meta.id + '.part');
  await fsp.mkdir(path.dirname(meta.dest), { recursive: true });
  await fsp.rename(part, meta.dest);
  const own = await ownerOfPending();
  if (own) {
    // Give new folders and the file the holding folder's owner, so SMB/Finder can manage them too.
    let p = meta.dest;
    while (p.startsWith(config.pendingDir + path.sep)) { await fsp.lchown(p, own.uid, own.gid).catch(() => {}); p = path.dirname(p); }
  }
  await fsp.rm(path.join(partsDir(), meta.id + '.json'), { force: true });
}

// Appends one chunk. The client sends the offset it thinks it is at; a mismatch returns the real one.
async function chunk(id, offset, req) {
  const meta = await readMeta(id);
  if (Number(offset) !== meta.offset) return { offset: meta.offset, mismatch: true };
  const len = Number(req.headers['content-length']);
  if (!Number.isFinite(len) || len <= 0 || len > MAX_CHUNK) throw new Error('Chunk size not allowed');
  if (meta.offset + len > meta.size) throw new Error('Chunk goes past the end of the file');

  const part = path.join(partsDir(), id + '.part');
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(part, { flags: 'a' });
    let got = 0;
    req.on('data', (c) => { got += c.length; });
    req.on('aborted', () => { out.destroy(); reject(new Error('Upload interrupted')); });
    out.on('error', reject);
    out.on('finish', () => (got === len ? resolve() : reject(new Error('Chunk incomplete'))));
    req.pipe(out);
  }).catch(async (e) => {
    // Cut the part back to the last good offset so a retry starts clean.
    await fsp.truncate(part, meta.offset).catch(() => {});
    throw e;
  });

  const now = meta.offset + len;
  if (now === meta.size) { await finish(meta); return { offset: now, done: true }; }
  return { offset: now, done: false };
}

async function cancel(id) {
  await readMeta(id).catch(() => null);
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('Bad upload id');
  await fsp.rm(path.join(partsDir(), id + '.part'), { force: true });
  await fsp.rm(path.join(partsDir(), id + '.json'), { force: true });
}

// Drop parts nobody touched for a week.
async function sweep() {
  let names = [];
  try { names = await fsp.readdir(partsDir()); } catch { return; }
  const cutoff = Date.now() - 7 * 86400000;
  for (const n of names) {
    const p = path.join(partsDir(), n);
    const st = await fsp.stat(p).catch(() => null);
    if (st && st.mtimeMs < cutoff) await fsp.rm(p, { force: true });
  }
}

module.exports = { init, chunk, cancel, sweep, clean };
