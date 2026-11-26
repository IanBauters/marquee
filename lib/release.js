'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('./config');
const store = require('./store');
const jellyfin = require('./jellyfin');

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.ts', '.m2ts', '.wmv', '.webm', '.mpg', '.mpeg']);
const ART_NAMES = ['poster.jpg', 'poster.png', 'folder.jpg', 'folder.png', 'cover.jpg', 'cover.png'];
const isVideo = (name) => VIDEO_EXT.has(path.extname(name).toLowerCase());
const hidden = (name) => name.startsWith('.') || name.startsWith('@') || name === '#recycle';

// ---------- paths ----------
function inside(base, rel) {
  const full = path.resolve(base, rel);
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('Path outside the holding folder');
  return full;
}

async function exists(p) { try { await fsp.lstat(p); return true; } catch { return false; } }

async function dirSize(p) {
  const st = await fsp.stat(p);
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const e of await fsp.readdir(p)) total += await dirSize(path.join(p, e));
  return total;
}

async function chownTree(p, uid, gid) {
  try { await fsp.lchown(p, uid, gid); } catch { return; }
  const st = await fsp.lstat(p);
  if (st.isDirectory()) for (const e of await fsp.readdir(p)) await chownTree(path.join(p, e), uid, gid);
}

// Move a file or folder. Instant rename on the same mount; copy + delete across mounts.
async function move(src, dest) {
  if (await exists(dest)) throw new Error(`Already exists in library: ${dest}`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    const st = await fsp.stat(src);
    await fsp.cp(src, dest, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
    await chownTree(dest, st.uid, st.gid);
    await fsp.rm(src, { recursive: true, force: true });
  }
}

async function copyIfMissing(src, dest) {
  if (await exists(dest)) return;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(src, dest);
}

// ---------- parsing ----------
function parseEpisode(file, seasonDir) {
  let m = file.match(/[Ss](\d{1,2})[ ._-]?[Ee](\d{1,3})/) || file.match(/(?:^|[^\d])(\d{1,2})x(\d{2,3})(?:[^\d]|$)/);
  let season = m ? Number(m[1]) : null;
  const episode = m ? Number(m[2]) : null;
  if (season === null && seasonDir) {
    const s = seasonDir.match(/season\s*(\d+)/i) || seasonDir.match(/^s(\d+)$/i);
    if (s) season = Number(s[1]);
    else if (/special/i.test(seasonDir)) season = 0;
  }
  return { season, episode };
}

function parseTitle(name) {
  const clean = name.replace(/\.[^.]+$/, '');
  const m = clean.match(/^(.*?)[ ._]*\((\d{4})\)/);
  return m ? { title: m[1].trim(), year: Number(m[2]) } : { title: clean, year: null };
}

function epCode(e) {
  const s = e.season === null ? '?' : e.season;
  const ep = e.episode === null ? '' : 'E' + e.episode;
  return `S${s}${ep}`;
}

function sortEpisodes(list) {
  const sk = (s) => (s === null ? 9998 : s === 0 ? 9999 : s);
  return list.sort((a, b) => sk(a.season) - sk(b.season) || (a.episode ?? 9999) - (b.episode ?? 9999) || a.file.localeCompare(b.file));
}

// ---------- scanning the holding folder ----------
async function listDir(p) {
  try { return (await fsp.readdir(p, { withFileTypes: true })).filter((d) => !hidden(d.name)); } catch { return []; }
}

async function findArt(dir) {
  const names = (await listDir(dir)).map((d) => d.name);
  const hit = ART_NAMES.find((a) => names.some((n) => n.toLowerCase() === a));
  return hit ? names.find((n) => n.toLowerCase() === hit) : null;
}

// A franchise is a folder named "<Name> (franchise)" holding film folders. Every other folder,
// or a loose video file, is one film.
const FRANCHISE_RE = /\s*\(franchise\)$/i;
const isFranchise = (name) => FRANCHISE_RE.test(name);
const franchiseName = (name) => name.replace(FRANCHISE_RE, '');

async function scanMovies() {
  const out = [];
  const visit = async (dir, relBase, depth) => {
    for (const d of await listDir(dir)) {
      const full = path.join(dir, d.name);
      const rel = relBase ? relBase + '/' + d.name : d.name;
      if (!d.isDirectory()) {
        if (isVideo(d.name)) out.push(await movieEntry(full, rel, relBase, false));
        continue;
      }
      if (isFranchise(d.name) && depth < 3) await visit(full, rel, depth + 1);
      else out.push(await movieEntry(full, rel, relBase, true));
    }
  };
  await visit(config.pendingMovies, '', 1);
  return out.sort((a, b) => (a.franchise || a.title).localeCompare(b.franchise || b.title) || (a.year || 0) - (b.year || 0) || a.title.localeCompare(b.title));
}

async function movieEntry(full, rel, franchise, isDir) {
  const t = parseTitle(path.basename(rel));
  return {
    rel,
    name: path.basename(rel),
    title: t.title,
    year: t.year,
    franchise: franchise ? franchiseName(path.basename(franchise)) : null,
    isDir,
    size: await dirSize(full).catch(() => null),
    art: isDir && (await findArt(full)) ? rel : null
  };
}

// Franchise names (without the suffix) that already exist, in the library or in holding.
async function franchises() {
  const names = new Set();
  for (const base of [config.moviesDir, config.pendingMovies]) {
    for (const d of await listDir(base)) if (d.isDirectory() && isFranchise(d.name)) names.add(franchiseName(d.name));
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

async function walkVideos(dir, relBase, out) {
  for (const d of await listDir(dir)) {
    const full = path.join(dir, d.name);
    const rel = relBase ? relBase + '/' + d.name : d.name;
    if (d.isDirectory()) await walkVideos(full, rel, out);
    else if (isVideo(d.name)) out.push({ full, rel, file: d.name, dir: path.basename(dir) });
  }
  return out;
}

const SEASON_RE = /^(season\s*\d+|specials?|s\d{1,2})$/i;

// A show is a folder that holds season folders or episodes directly. A folder holding only
// show folders is a source group (e.g. "AppleTV+", "Hulu") and is searched one level deeper.
async function isShowDir(dir) {
  const kids = await listDir(dir);
  return kids.some((k) => (k.isDirectory() && SEASON_RE.test(k.name)) || (k.isFile() && isVideo(k.name)));
}

async function showDirs(base) {
  const out = [];
  for (const d of await listDir(base)) {
    if (!d.isDirectory()) continue;
    const full = path.join(base, d.name);
    if (await isShowDir(full)) { out.push({ rel: d.name, name: d.name, group: null }); continue; }
    for (const g of await listDir(full)) {
      if (g.isDirectory()) out.push({ rel: d.name + '/' + g.name, name: g.name, group: d.name });
    }
  }
  return out;
}

async function scanSeries() {
  const out = [];
  for (const sh of await showDirs(config.pendingSeries)) {
    const showDir = path.join(config.pendingSeries, sh.rel);
    const vids = await walkVideos(showDir, sh.rel, []);
    if (!vids.length) continue;
    const episodes = [];
    for (const v of vids) {
      const st = await fsp.stat(v.full).catch(() => null);
      episodes.push(Object.assign({ rel: v.rel, file: v.file, size: st ? st.size : null }, parseEpisode(v.file, v.dir)));
    }
    sortEpisodes(episodes);
    episodes.forEach((e) => { e.code = epCode(e); });
    out.push({ rel: sh.rel, name: sh.name, group: sh.group, episodes, art: (await findArt(showDir)) ? sh.rel : null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// Existing folders, for the upload form: franchises, source groups and which group each show lives in.
async function folders() {
  const groups = new Set();
  const shows = {};
  for (const base of [config.seriesDir, config.pendingSeries]) {
    for (const sh of await showDirs(base)) {
      if (sh.group) groups.add(sh.group);
      if (!(sh.name in shows) || sh.group) shows[sh.name] = sh.group;
    }
  }
  return { franchises: await franchises(), groups: [...groups].sort((a, b) => a.localeCompare(b)), shows };
}

// ---------- releasing ----------
async function releaseMovie(rel) {
  const src = inside(config.pendingMovies, rel);
  const dest = path.join(config.moviesDir, path.relative(config.pendingMovies, src)); // keeps the franchise folder
  await move(src, dest);
  // Tidy now-empty franchise folders in holding (never the holding root itself).
  let dir = path.dirname(src);
  while (dir.startsWith(config.pendingMovies + path.sep)) {
    if ((await listDir(dir)).length) break;
    await fsp.rmdir(dir).catch(() => {});
    dir = path.dirname(dir);
  }
  return dest;
}

function sidecarsOf(stem, names) {
  return names.filter((n) => !isVideo(n) && (n.startsWith(stem + '.') || n.startsWith(stem + '-') || n.startsWith(stem + '_')));
}

async function releaseEpisode(epRel, showRel) {
  const src = inside(config.pendingSeries, epRel);
  const showDir = inside(config.pendingSeries, showRel);
  if (!src.startsWith(showDir + path.sep)) throw new Error('Episode is not inside that show');
  const srcDir = path.dirname(src);
  const destDir = path.join(config.seriesDir, path.relative(config.pendingSeries, srcDir));
  const stem = path.basename(src, path.extname(src));

  const siblings = (await listDir(srcDir)).filter((d) => d.isFile()).map((d) => d.name);
  const allStems = siblings.filter(isVideo).map((n) => path.basename(n, path.extname(n)));
  const ownSidecars = sidecarsOf(stem, siblings);

  // Folder artwork / NFOs (show and season level): copy so Jellyfin has them from the first episode on.
  const folderExtras = async (dir, target) => {
    for (const d of await listDir(dir)) {
      if (!d.isFile() || isVideo(d.name)) continue;
      if (allStems.some((s) => sidecarsOf(s, [d.name]).length)) continue;
      await copyIfMissing(path.join(dir, d.name), path.join(target, d.name));
    }
  };
  await folderExtras(showDir, path.join(config.seriesDir, showRel));
  if (srcDir !== showDir) await folderExtras(srcDir, destDir);

  const dest = path.join(destDir, path.basename(src));
  await move(src, dest);
  for (const s of ownSidecars) {
    const target = path.join(destDir, s);
    if (!(await exists(target))) await move(path.join(srcDir, s), target);
  }

  // Last episode of the show released: clean up the holding folder.
  const left = await walkVideos(showDir, showRel, []);
  if (!left.length) {
    await fsp.rm(showDir, { recursive: true, force: true });
    const group = path.dirname(showDir);
    if (group !== config.pendingSeries && !(await listDir(group)).length) await fsp.rmdir(group).catch(() => {});
  }
  return dest;
}

// ---------- scheduling ----------
// Adds whole days in local time (TZ), so 20:00 stays 20:00 across daylight-saving changes.
function addDays(iso, days) {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function validDate(v) {
  const d = new Date(v);
  if (isNaN(d)) throw new Error('Invalid date');
  return d.toISOString();
}

function scheduleMovie(rel, releaseAt) {
  inside(config.pendingMovies, rel);
  const s = store.get();
  s.movies[rel] = { releaseAt: validDate(releaseAt), status: 'scheduled' };
  store.save();
}

function unscheduleMovie(rel) {
  delete store.get().movies[rel];
  store.save();
}

async function scheduleSeries(rel, opts) {
  inside(config.pendingSeries, rel);
  const start = validDate(opts.start);
  const intervalDays = Math.max(1, Math.round(Number(opts.intervalDays) || 7));
  const perDrop = Math.max(1, Math.round(Number(opts.perDrop) || 1));
  const show = (await scanSeries()).find((x) => x.rel === rel);
  if (!show) throw new Error('Series not found in the holding folder');
  const s = store.get();
  const prev = s.series[rel] || { episodes: {} };
  const episodes = {};
  for (const [k, v] of Object.entries(prev.episodes || {})) if (v.status === 'released') episodes[k] = v;
  show.episodes.forEach((e, i) => {
    episodes[e.rel] = { releaseAt: addDays(start, Math.floor(i / perDrop) * intervalDays), status: 'scheduled', code: e.code };
  });
  s.series[rel] = { start, intervalDays, perDrop, paused: false, episodes };
  store.save();
}

function unscheduleSeries(rel) {
  delete store.get().series[rel];
  store.save();
}

async function setPaused(rel, paused) {
  const s = store.get();
  const ser = s.series[rel];
  if (!ser) throw new Error('Series has no schedule');
  if (!paused) {
    // Resume on the next slot of the same rhythm instead of dumping missed episodes at once.
    const pending = Object.values(ser.episodes).filter((e) => e.status !== 'released').sort((a, b) => a.releaseAt.localeCompare(b.releaseAt));
    let start = pending.length ? pending[0].releaseAt : ser.start;
    while (new Date(start) < new Date()) start = addDays(start, ser.intervalDays);
    await scheduleSeries(rel, { start, intervalDays: ser.intervalDays, perDrop: ser.perDrop });
    return;
  }
  ser.paused = true;
  store.save();
}

// New episodes dropped into a scheduled show get slots after the last one.
async function syncSeries(shows) {
  const s = store.get();
  let changed = false;
  for (const show of shows) {
    const ser = s.series[show.rel];
    if (!ser) continue;
    for (const e of show.episodes) {
      if (ser.episodes[e.rel] && ser.episodes[e.rel].status !== 'error') continue;
      if (ser.episodes[e.rel] && ser.episodes[e.rel].status === 'error') continue;
      const times = Object.values(ser.episodes).map((x) => x.releaseAt).sort();
      const last = times[times.length - 1];
      const sameSlot = last ? Object.values(ser.episodes).filter((x) => x.releaseAt === last).length : 0;
      const at = !last ? ser.start : sameSlot < ser.perDrop ? last : addDays(last, ser.intervalDays);
      ser.episodes[e.rel] = { releaseAt: at, status: 'scheduled', code: e.code };
      changed = true;
    }
    // Forget scheduled episodes whose file vanished from holding (deleted by hand).
    const present = new Set(show.episodes.map((e) => e.rel));
    for (const [k, v] of Object.entries(ser.episodes)) {
      if (v.status !== 'released' && !present.has(k)) { delete ser.episodes[k]; changed = true; }
    }
  }
  for (const k of Object.keys(s.movies)) {
    if (!(await exists(path.join(config.pendingMovies, k)))) { delete s.movies[k]; changed = true; }
  }
  if (changed) store.save();
}

// ---------- the clock ----------
let ticking = false;

async function notify(title, lines) {
  if (!config.ntfyUrl) return;
  try {
    await fetch(config.ntfyUrl, { method: 'POST', headers: { Title: title, Tags: 'clapper' }, body: lines.join('\n'), signal: AbortSignal.timeout(10000) });
  } catch (e) { console.error('[ntfy]', e.message); }
}

async function afterRelease(released) {
  if (!released.length) return;
  try {
    const mode = await jellyfin.notifyNewFiles(released.map((r) => r.dest));
    console.log(`[release] Jellyfin scan requested (${mode})`);
  } catch (e) { console.error('[release] Jellyfin scan failed:', e.message); }
  await notify(released.length === 1 ? `Now on Jellyfin: ${released[0].title}` : `${released.length} new on Jellyfin`, released.map((r) => r.title));
}

async function doReleaseMovie(rel) {
  const s = store.get();
  const t = parseTitle(path.basename(rel));
  const title = t.year ? `${t.title} (${t.year})` : t.title;
  try {
    const dest = await releaseMovie(rel);
    delete s.movies[rel];
    store.addHistory({ kind: 'movie', title });
    store.save();
    return { title, dest };
  } catch (e) {
    s.movies[rel] = Object.assign(s.movies[rel] || {}, { status: 'error', error: e.message });
    store.save();
    throw e;
  }
}

async function doReleaseEpisode(showRel, epRel) {
  const s = store.get();
  const ser = s.series[showRel];
  const rec = ser && ser.episodes[epRel];
  const code = (rec && rec.code) || epCode(parseEpisode(path.basename(epRel), path.basename(path.dirname(epRel))));
  const title = `${path.basename(showRel)} ${code}`;
  try {
    const dest = await releaseEpisode(epRel, showRel);
    if (ser) ser.episodes[epRel] = Object.assign(rec || {}, { status: 'released', releasedAt: new Date().toISOString(), code, error: undefined });
    store.addHistory({ kind: 'episode', title });
    store.save();
    return { title, dest };
  } catch (e) {
    if (rec) { rec.status = 'error'; rec.error = e.message; store.save(); }
    throw e;
  }
}

async function tick() {
  if (ticking) return;
  ticking = true;
  const released = [];
  try {
    const shows = await scanSeries();
    await syncSeries(shows);
    const s = store.get();
    const now = Date.now();
    for (const [rel, m] of Object.entries(s.movies)) {
      if (m.status !== 'scheduled' || new Date(m.releaseAt).getTime() > now) continue;
      try { released.push(await doReleaseMovie(rel)); console.log('[release] film', rel); }
      catch (e) { console.error('[release] film failed', rel, e.message); }
    }
    for (const [showRel, ser] of Object.entries(s.series)) {
      if (ser.paused) continue;
      const due = Object.entries(ser.episodes)
        .filter(([, e]) => e.status === 'scheduled' && new Date(e.releaseAt).getTime() <= now)
        .sort((a, b) => a[1].releaseAt.localeCompare(b[1].releaseAt));
      for (const [epRel] of due) {
        try { released.push(await doReleaseEpisode(showRel, epRel)); console.log('[release] episode', epRel); }
        catch (e) { console.error('[release] episode failed', epRel, e.message); }
      }
    }
  } finally {
    ticking = false;
  }
  await afterRelease(released);
}

async function releaseNow(kind, rel, showRel) {
  const r = kind === 'movie' ? await doReleaseMovie(rel) : await doReleaseEpisode(showRel, rel);
  await afterRelease([r]);
  return r;
}

async function releaseNextEpisode(showRel) {
  const ser = store.get().series[showRel];
  const show = (await scanSeries()).find((x) => x.rel === showRel);
  if (!show || !show.episodes.length) throw new Error('No episodes left in holding');
  let next = show.episodes[0].rel;
  if (ser) {
    const sched = Object.entries(ser.episodes).filter(([k, e]) => e.status !== 'released' && show.episodes.some((x) => x.rel === k))
      .sort((a, b) => a[1].releaseAt.localeCompare(b[1].releaseAt));
    if (sched.length) next = sched[0][0];
  }
  return releaseNow('episode', next, showRel);
}

// ---------- what the UI sees ----------
async function view() {
  const [movies, shows] = await Promise.all([scanMovies(), scanSeries()]);
  await syncSeries(shows);
  const s = store.get();
  const upcoming = [];

  const movieRows = movies.map((m) => {
    const sch = s.movies[m.rel] || null;
    if (sch && sch.status === 'scheduled') upcoming.push({ kind: 'movie', title: m.year ? `${m.title} (${m.year})` : m.title, short: m.title, at: sch.releaseAt, rel: m.rel, art: m.art });
    return Object.assign({}, m, { schedule: sch });
  });

  const seriesRows = shows.map((sh) => {
    const ser = s.series[sh.rel] || null;
    const eps = [];
    if (ser) {
      for (const [k, v] of Object.entries(ser.episodes)) {
        if (v.status === 'released') eps.push({ rel: k, code: v.code || '', status: 'released', at: v.releasedAt || v.releaseAt });
      }
    }
    for (const e of sh.episodes) {
      const rec = ser && ser.episodes[e.rel];
      const row = { rel: e.rel, code: e.code, file: e.file, size: e.size, season: e.season, episode: e.episode,
        status: rec ? rec.status : 'unscheduled', at: rec ? rec.releaseAt : null, error: rec ? rec.error : null };
      eps.push(row);
      if (rec && rec.status === 'scheduled' && !ser.paused) upcoming.push({ kind: 'episode', title: `${sh.name} ${e.code}`, short: `${sh.name} ${e.code}`, at: rec.releaseAt, rel: e.rel, show: sh.rel, art: sh.art });
    }
    eps.sort((a, b) => (a.status === 'released') !== (b.status === 'released') ? (a.status === 'released' ? -1 : 1) : String(a.at || '~').localeCompare(String(b.at || '~')) || String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
    return { rel: sh.rel, name: sh.name, group: sh.group, art: sh.art, schedule: ser ? { start: ser.start, intervalDays: ser.intervalDays, perDrop: ser.perDrop, paused: ser.paused } : null, episodes: eps };
  });

  upcoming.sort((a, b) => a.at.localeCompare(b.at));
  return { movies: movieRows, series: seriesRows, upcoming, history: s.history.slice(0, 15), now: new Date().toISOString() };
}

async function artPath(kind, rel) {
  const base = kind === 'series' ? config.pendingSeries : config.pendingMovies;
  const dir = inside(base, rel);
  const name = await findArt(dir);
  return name ? path.join(dir, name) : null;
}

module.exports = {
  view, tick, folders, scheduleMovie, unscheduleMovie, scheduleSeries, unscheduleSeries, setPaused,
  releaseNow, releaseNextEpisode, artPath, parseEpisode, addDays
};
