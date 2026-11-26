'use strict';
/* Marquee — front end. Plain JS, no build step. */

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#2f4f5d', '#6b3b3b', '#5a4a2f', '#3b5d3b', '#3b4a6b', '#4a3b6b', '#6b4a5a', '#45484d', '#6b5a3b', '#2f5d50', '#6b3b4f', '#7a4a35'];
const colourFor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return PALETTE[Math.abs(h) % PALETTE.length]; };
const gb = (b) => (b ? (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB') : '');

const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const when = (iso) => { const d = new Date(iso); return `${fmtDay.format(d)} · ${fmtTime.format(d)}`; };
const ago = (iso) => {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' minutes ago';
  if (s < 86400 * 2) return Math.round(s / 3600) + ' hours ago';
  return Math.round(s / 86400) + ' days ago';
};
const localInput = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const defaultRelease = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(20, 0, 0, 0); return d; };

const S = {
  tab: 'library',
  status: null,
  audit: null,
  rel: null,
  f: { status: 'rip', reason: null, q: '', sort: 'size', limit: 120 },
  open: new Set(),
  calOffset: 0
};

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 3500);
}

async function act(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); await loadReleases(); }
  catch (e) { toast(e.message); }
}

/* ---------- data ---------- */
async function loadStatus() { try { S.status = await api('/api/status'); } catch { S.status = null; } renderBanner(); }
async function loadAudit() { try { S.audit = await api('/api/audit'); } catch (e) { toast(e.message); } if (S.tab === 'library') render(); }
async function loadReleases() { try { S.rel = await api('/api/releases'); } catch (e) { toast(e.message); } if (S.tab === 'releases') render(); }

function seriesIdMap() {
  const m = {};
  for (const f of (S.audit && S.audit.files) || []) if (f.type === 'episode' && f.seriesName) m[f.seriesName.toLowerCase()] = f.seriesId;
  return m;
}

/* ---------- shell ---------- */
function setTab(tab) {
  S.tab = tab === 'releases' ? 'releases' : 'library';
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === S.tab));
  render();
}
window.addEventListener('hashchange', () => setTab(location.hash.slice(1)));

function renderBanner() {
  const st = S.status;
  const msgs = [];
  if (!st) msgs.push('Marquee’s server is not answering.');
  else {
    if (st.jellyfinError) msgs.push(`<b>Jellyfin:</b> ${esc(st.jellyfinError)} — check JELLYFIN_URL and JELLYFIN_API_KEY.`);
    const bad = Object.values(st.folders || {}).filter((f) => !f.ok).map((f) => `<code>${esc(f.path)}</code>`);
    if (bad.length) msgs.push(`<b>Folders missing or read-only:</b> ${bad.join(', ')}`);
  }
  $('#banner').innerHTML = msgs.length ? `<div class="banner">${msgs.join('<br>')}</div>` : '';
}

function render() {
  if (S.tab === 'library') renderLibrary(); else renderReleases();
}

/* ---------- library ---------- */
function filtered(files) {
  const q = S.f.q.trim().toLowerCase();
  return files.filter((f) => {
    if (S.f.status === 'rip' && f.status === 'ok') return false;
    if (S.f.status === 'ok' && f.status !== 'ok') return false;
    if (S.f.reason && !f.reasons.includes(S.f.reason)) return false;
    if (q && !(`${f.title} ${f.seriesName || ''} ${f.file}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

function sortFiles(list) {
  const by = S.f.sort;
  return list.sort((a, b) => by === 'title' ? a.title.localeCompare(b.title)
    : by === 'added' ? String(b.added || '').localeCompare(String(a.added || ''))
    : (b.size || 0) - (a.size || 0));
}

function renderLibrary() {
  const a = S.audit;
  $('#topRight').innerHTML = `
    <span class="muted">${a && a.scannedAt ? 'Jellyfin scanned ' + ago(a.scannedAt) : S.status && S.status.auditRunning ? 'First scan running…' : 'Not scanned yet'}</span>
    <a class="btn" href="/api/audit.csv" style="text-decoration:none;color:inherit;display:inline-flex;align-items:center">Export CSV</a>
    <button class="btn primary" id="rescan">Rescan library</button>`;
  $('#rescan').onclick = async (e) => {
    e.target.disabled = true; e.target.innerHTML = '<span class="spin"></span> Scanning…';
    try { await api('/api/audit/refresh', {}); await loadAudit(); toast('Library rescanned'); }
    catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Rescan library'; }
  };

  if (!a || !a.summary) {
    $('#view').innerHTML = `<div class="hero"><div class="empty">${S.status && S.status.auditRunning ? '<span class="spin"></span> Reading your Jellyfin library…' : 'No scan yet. Press <b>Rescan library</b> once Jellyfin is connected.'}</div></div>`;
    return;
  }

  const sm = a.summary;
  const pct = sm.total ? Math.round((sm.ok / sm.total) * 100) : 0;
  const w = (n) => (sm.total ? (n / sm.total) * 100 : 0).toFixed(2) + '%';
  const reasonCards = [
    ['container', 'MKV, AVI and others — always a rip'],
    ['codec', 'Still H.264 or older — re-rip from disc'],
    ['bitdepth', 'HEVC, but needs Main 10'],
    ['audio', 'FLAC, AC-3 2.0, DTS 2.0, PCM…'],
    ...(sm.reasons.unknown ? [['unknown', 'Jellyfin could not tell — check by hand', true]] : [])
  ];

  const files = a.files;
  const films = sortFiles(filtered(files.filter((f) => f.type === 'movie')));
  const shows = groupShows(files);
  const visibleShows = shows.filter((s) => {
    const fl = filtered(s.files);
    if (S.f.status === 'ok') return s.files.every((f) => f.status === 'ok') && fl.length;
    return fl.length > 0;
  });
  const epNeed = files.filter((f) => f.type === 'episode' && f.status !== 'ok').length;

  $('#view').innerHTML = `
    <section class="hero">
      <div class="eyebrow">Library health</div>
      <div class="big"><span class="pct">${pct}%</span><span class="soft">to spec — ${sm.ok.toLocaleString('en-GB')} of ${sm.total.toLocaleString('en-GB')} files are MP4/M4V, HEVC 10-bit, with AAC mono/stereo</span></div>
      <div class="bar" role="img" aria-label="${sm.ok} to spec, ${sm.rip} need a rip, ${sm.check} to check">
        <div style="width:${w(sm.ok)};background:var(--ok)"></div><div style="width:${w(sm.rip)};background:var(--rip)"></div><div style="width:${w(sm.check)};background:var(--check)"></div>
      </div>
      <div class="legend">
        <span><i style="background:var(--ok)"></i>${sm.ok} to spec</span>
        <span><i style="background:var(--rip)"></i>${sm.rip} need a rip</span>
        ${sm.check ? `<span><i style="background:var(--check)"></i>${sm.check} to check (bit depth unknown)</span>` : ''}
      </div>
    </section>
    <section class="reasons">
      ${reasonCards.map(([k, hint, grey]) => `
        <button class="reason ${grey ? 'grey' : ''} ${S.f.reason === k ? 'on' : ''}" data-reason="${k}" aria-pressed="${S.f.reason === k}">
          <span class="n">${sm.reasons[k] || 0}</span><span class="l">${esc(a.reasons[k])}</span><span class="h">${hint}</span>
        </button>`).join('')}
    </section>

    <section class="toolbar">
      <div class="left"><h2>Films ${S.f.status === 'ok' ? 'to spec' : S.f.status === 'all' ? '' : 'to re-rip'}</h2><span class="pill">${films.length}</span>
        ${S.f.reason ? `<button class="btn small ghost" id="clearReason">${esc(a.reasons[S.f.reason])} ✕</button>` : ''}</div>
      <div class="right">
        <label for="q" class="sr">Search</label>
        <input id="q" class="field" placeholder="Search titles" value="${esc(S.f.q)}" style="width:220px">
        ${[['rip', 'Needs rip'], ['ok', 'To spec'], ['all', 'All']].map(([k, l]) => `<button class="chip ${S.f.status === k ? 'on' : ''}" data-status="${k}">${l}</button>`).join('')}
        <label for="sort" class="sr">Sort</label>
        <select id="sort" class="field">
          <option value="size" ${S.f.sort === 'size' ? 'selected' : ''}>Sort: biggest file</option>
          <option value="title" ${S.f.sort === 'title' ? 'selected' : ''}>Sort: title</option>
          <option value="added" ${S.f.sort === 'added' ? 'selected' : ''}>Sort: recently added</option>
        </select>
      </div>
    </section>
    ${films.length ? `<section class="posters">${films.slice(0, S.f.limit).map(posterCard).join('')}</section>
      ${films.length > S.f.limit ? `<p style="text-align:center;margin-top:24px"><button class="btn" id="more">Show all ${films.length}</button></p>` : ''}`
      : '<div class="empty">Nothing here — nice.</div>'}

    <section class="toolbar" style="margin-top:56px">
      <div class="left"><h2>Series</h2><span class="pill">${epNeed} episodes need work</span>
      <span class="muted">One square per episode — orange needs a rip, blue is to spec. Click a show for the list.</span></div>
    </section>
    ${visibleShows.length ? `<section class="shows">${visibleShows.map(showRow).join('')}</section>` : '<div class="empty">No series match.</div>'}
  `;

  document.querySelectorAll('[data-reason]').forEach((b) => b.onclick = () => { S.f.reason = S.f.reason === b.dataset.reason ? null : b.dataset.reason; if (S.f.reason) S.f.status = 'rip'; render(); });
  document.querySelectorAll('[data-status]').forEach((b) => b.onclick = () => { S.f.status = b.dataset.status; if (S.f.status === 'ok') S.f.reason = null; render(); });
  const cr = $('#clearReason'); if (cr) cr.onclick = () => { S.f.reason = null; render(); };
  $('#sort').onchange = (e) => { S.f.sort = e.target.value; render(); };
  const q = $('#q');
  q.oninput = () => { S.f.q = q.value; clearTimeout(q.t); q.t = setTimeout(() => { render(); const n = $('#q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  const more = $('#more'); if (more) more.onclick = () => { S.f.limit = 1e6; render(); };
  document.querySelectorAll('.show').forEach((el) => el.querySelector('.info').onclick = () => {
    const id = el.dataset.id; S.open.has(id) ? S.open.delete(id) : S.open.add(id); el.classList.toggle('open');
  });
}

function posterCard(f) {
  const tags = f.status === 'ok' ? '<span class="tag ok">HEVC 10-bit</span>' : f.tags.map((t) => `<span class="tag ${f.status === 'check' ? 'check' : ''}">${esc(t)}</span>`).join('');
  const meta = [f.year, f.ext.toUpperCase(), f.height ? (f.height >= 2000 ? '2160p' : f.height + 'p') : null, gb(f.size)].filter(Boolean).join(' · ');
  return `<article class="poster" title="${esc(f.path)}\n${esc(f.videoLabel)}\n${esc(f.audioLabel.join(', '))}">
    <div class="art" style="background:${colourFor(f.title)}">
      <img src="/api/poster/${esc(f.itemId)}?w=320" alt="" loading="lazy" onerror="this.remove()">
      <div class="tags">${tags}</div><div class="ph">${esc(f.title)}</div>
    </div>
    <div><div class="t">${esc(f.title)}</div><div class="m">${esc(meta)}</div></div>
  </article>`;
}

function groupShows(files) {
  const map = new Map();
  for (const f of files) {
    if (f.type !== 'episode') continue;
    const k = f.seriesId || f.seriesName;
    if (!map.has(k)) map.set(k, { id: k, name: f.seriesName || 'Unknown series', files: [] });
    map.get(k).files.push(f);
  }
  const shows = [...map.values()];
  for (const s of shows) {
    s.files.sort((a, b) => (a.season ?? 99) - (b.season ?? 99) || (a.episode ?? 999) - (b.episode ?? 999));
    s.rip = s.files.filter((f) => f.status === 'rip').length;
    s.check = s.files.filter((f) => f.status === 'check').length;
    s.size = s.files.reduce((t, f) => t + (f.size || 0), 0);
  }
  const by = S.f.sort;
  return shows.sort((a, b) => by === 'title' ? a.name.localeCompare(b.name) : by === 'size' ? (b.rip - a.rip) || (b.size - a.size) : a.name.localeCompare(b.name));
}

function showRow(s) {
  const seasons = new Map();
  for (const f of s.files) { const k = f.season ?? '?'; if (!seasons.has(k)) seasons.set(k, []); seasons.get(k).push(f); }
  const reasons = new Map();
  for (const f of s.files) for (const r of f.reasons) reasons.set(r, (reasons.get(r) || 0) + 1);
  const why = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([r]) => S.audit.reasons[r]).join(' · ');
  const score = s.rip ? `<div class="n" style="color:var(--rip)">${s.rip} to rip</div>`
    : s.check ? `<div class="n" style="color:#b4b9c1">${s.check} to check</div>` : '<div class="n" style="color:var(--ok)">All to spec</div>';
  const todo = s.files.filter((f) => f.status !== 'ok');
  return `<div class="show ${S.open.has(s.id) ? 'open' : ''}" data-id="${esc(s.id)}">
    <div class="thumb" style="background-color:${colourFor(s.name)};background-image:url('/api/poster/${esc(s.id)}?w=120')"></div>
    <button class="info" style="all:unset;cursor:pointer;flex:1 1 220px;min-width:0" aria-label="Show episodes of ${esc(s.name)}">
      <div class="t">${esc(s.name)}</div>
      <div class="muted" style="font-size:13px">${seasons.size} season${seasons.size === 1 ? '' : 's'} · ${s.files.length} episodes · ${gb(s.size)}</div>
    </button>
    <div class="seasons">
      ${[...seasons.entries()].map(([k, eps]) => `<div class="season"><span>${k === 0 ? 'Sp' : 'S' + k}</span><div class="eps">
        ${eps.map((f) => `<span class="sq ${f.status}" title="${esc(`S${f.season}E${f.episode} ${f.title} — ${f.status === 'ok' ? 'to spec' : f.tags.join(', ')}`)}"></span>`).join('')}
      </div></div>`).join('')}
    </div>
    <div class="score">${score}<div class="w">${esc(why || 'HEVC 10-bit · AAC')}</div></div>
    <div class="more">${todo.length ? `<div class="tablebox"><table class="files">
      <thead><tr><th>Episode</th><th>File</th><th>Video</th><th>Audio</th><th>Why</th><th>Size</th></tr></thead>
      <tbody>${todo.map((f) => `<tr><td>S${f.season ?? '?'}E${f.episode ?? '?'} ${esc(f.title)}</td><td>${esc(f.file)}</td><td>${esc(f.videoLabel)}</td>
        <td>${esc(f.audioLabel.join(', '))}</td><td>${esc(f.tags.join(', '))}</td><td>${gb(f.size)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Every episode is to spec.</p>'}</div>
  </div>`;
}

/* ---------- releases ---------- */
function holdArt(kind, rel, art, name) {
  if (art) return `/api/holding-art?rel=${encodeURIComponent(rel)}`;
  if (kind === 'series') { const id = seriesIdMap()[String(name).toLowerCase()]; if (id) return `/api/poster/${id}?w=200`; }
  return null;
}

function ruleText(sc, eps) {
  if (!sc) return 'Not scheduled yet';
  const first = eps.find((e) => e.status === 'scheduled') || eps.find((e) => e.at);
  const ref = first && first.at ? new Date(first.at) : new Date(sc.start);
  const n = sc.perDrop === 1 ? '1 episode' : `${sc.perDrop} episodes`;
  const every = sc.intervalDays === 7 ? `every ${fmtWeekday.format(ref)}` : sc.intervalDays === 1 ? 'every day' : `every ${sc.intervalDays} days`;
  return `${n} ${every} at ${fmtTime.format(ref)}${sc.paused ? ' — paused' : ''}`;
}

function renderReleases() {
  const r = S.rel;
  if (!r) { $('#view').innerHTML = '<div class="hero"><div class="empty"><span class="spin"></span> Loading…</div></div>'; $('#topRight').innerHTML = ''; return; }
  $('#topRight').innerHTML = `<span class="muted">${r.movies.length} film${r.movies.length === 1 ? '' : 's'} and ${r.series.length} series in holding</span>
    <button class="btn primary" id="uploadBtn">Upload</button>`;
  $('#uploadBtn').onclick = () => openUpload();

  const next = r.upcoming[0];
  const nextArt = next ? holdArt(next.kind === 'movie' ? 'movie' : 'series', next.kind === 'movie' ? next.rel : next.show, next.art, next.show) : null;
  const nextMovie = next && next.kind === 'movie' ? r.movies.find((m) => m.rel === next.rel) : null;

  const hero = next ? `
    <section class="next">
      <div class="art" style="background-color:${colourFor(next.short)}">${nextArt ? `<img src="${nextArt}" alt="" onerror="this.remove()">` : ''}<span class="ph">${esc(next.short)}</span></div>
      <div class="body">
        <div><div class="eyebrow">Next up · On Jellyfin in</div><div class="count" id="count"></div></div>
        <div class="foot">
          <div><div class="t">${esc(next.title)}</div><div class="soft" style="margin-top:4px">${fmtLong.format(new Date(next.at))}, ${fmtTime.format(new Date(next.at))} · ${next.kind === 'movie' ? 'Film' + (nextMovie && nextMovie.size ? ' · ' + gb(nextMovie.size) : '') : 'Episode'}</div></div>
          <div class="actions">
            ${next.kind === 'movie' ? `<button class="btn" data-change="${esc(next.rel)}">Change time</button>` : `<button class="btn" data-editseries="${esc(next.show)}">Edit schedule</button>`}
            <button class="btn primary" data-now="${next.kind}" data-rel="${esc(next.rel)}" data-show="${esc(next.show || '')}" data-title="${esc(next.title)}">Release now</button>
          </div>
        </div>
      </div>
    </section>` : `<section class="next"><div class="body"><div><div class="eyebrow">Nothing scheduled</div>
      <p class="soft" style="font-size:16px;max-width:640px">Press <b>Upload</b> (or drop files on this page), or copy rips into <code>_pending</code> using the same folders as your library (<code>_pending/Movies/…</code>, <code>_pending/Shows/…</code>), then give them a release moment below. Until then Jellyfin can’t see them.</p></div></div></section>`;

  // calendar: 4 weeks from this week's Monday
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + S.calOffset * 28);
  const days = [...Array(28)].map((_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d; });
  const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const evByDay = {};
  for (const e of r.upcoming) { const k = key(new Date(e.at)); (evByDay[k] = evByDay[k] || []).push(e); }
  const end = days[27];
  const cal = `
    <div class="sechead"><h2>Coming up</h2>
      <div class="cal-nav"><button class="btn" id="calPrev" aria-label="Previous four weeks">‹</button>
      <span class="soft">${fmtDay.format(start).replace(/^\w+ /, '')} – ${fmtDay.format(end).replace(/^\w+ /, '')}</span>
      <button class="btn" id="calNext" aria-label="Next four weeks">›</button></div></div>
    <div class="cal-box"><div class="cal">
      ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="wd">${d}</div>`).join('')}
      ${days.map((d) => {
        const cls = d < today ? 'past' : +d === +today ? 'today' : '';
        const evs = evByDay[key(d)] || [];
        return `<div class="day ${cls}"><span class="d">${d.getDate()}${d.getDate() === 1 || cls === 'today' ? ' ' + d.toLocaleString('en-GB', { month: 'short' }) : ''}${cls === 'today' ? ' · Today' : ''}</span>
          ${evs.map((e) => `<div class="ev ${e.kind}"><b>${esc(e.short)}</b>${fmtTime.format(new Date(e.at))}</div>`).join('')}</div>`;
      }).join('')}
    </div></div>
    <div class="agenda">${r.upcoming.length ? r.upcoming.slice(0, 12).map((e) => `<div class="hist"><span><span class="dot ${e.kind}"></span>${esc(e.short)}</span><span class="muted">${when(e.at)}</span></div>`).join('') : '<p class="muted">Nothing scheduled.</p>'}</div>`;

  const seriesCards = r.series.map((s) => {
    const released = s.episodes.filter((e) => e.status === 'released').length;
    const remaining = s.episodes.filter((e) => e.status !== 'released');
    const nextEp = remaining.find((e) => e.status === 'scheduled');
    const last = remaining.filter((e) => e.at).map((e) => e.at).sort().pop();
    const art = holdArt('series', s.rel, s.art, s.name);
    const multi = new Set(s.episodes.map((e) => e.season ?? (e.code.match(/^S(\d+)/) || [])[1])).size > 1;
    const progress = s.schedule
      ? `${released} of ${s.episodes.length} out${last ? ' · last one ' + fmtDay.format(new Date(last)) : ''}`
      : `${s.episodes.length} episode${s.episodes.length === 1 ? '' : 's'} waiting`;
    return `<div class="card">
      <div class="card-head">
        <div class="thumb" style="width:48px;height:72px;background-color:${colourFor(s.name)};${art ? `background-image:url('${art}')` : ''}"></div>
        <div class="info"><div class="muted" style="font-size:12px">${esc([s.library, s.group].filter(Boolean).join(' › '))}</div><div class="t">${esc(s.name)}</div><div class="soft">${esc(ruleText(s.schedule, s.episodes))}</div><div class="muted" style="font-size:13px">${esc(progress)}</div></div>
        <div class="actions">
          ${s.schedule ? `<button class="btn ghost" data-editseries="${esc(s.rel)}">Edit schedule</button>
            <button class="btn ghost" data-pause="${esc(s.rel)}" data-paused="${s.schedule.paused ? 1 : 0}">${s.schedule.paused ? 'Resume' : 'Pause'}</button>`
            : `<button class="btn primary" data-editseries="${esc(s.rel)}">Schedule</button>`}
          <button class="btn solid" data-next="${esc(s.rel)}" ${remaining.length ? '' : 'disabled'}>Release next now</button>
        </div>
      </div>
      ${destLine('series', s.rel, s.rel + '/' + (s.seasonDirs.length === 1 ? s.seasonDirs[0] + '/' : ''), s.destExists ? 'Joins the show in your library' : 'New show in your library', false)}
      <div class="strip">${s.episodes.map((e) => {
        const cls = e.status === 'released' ? 'released' : e.status === 'error' || e.clash ? 'error' : e === nextEp ? 'upnext' : '';
        const sub = e.status === 'released' ? fmtDay.format(new Date(e.at)) : e.status === 'error' ? 'Failed' : e.clash ? 'Already in library' : e.at ? fmtDay.format(new Date(e.at)) : 'Unscheduled';
        return `<button class="ep ${cls} ${s.schedule && s.schedule.paused && e.status !== 'released' ? 'paused' : ''}" ${e.status === 'released' ? 'disabled' : `data-epnow="${esc(e.rel)}" data-show="${esc(s.rel)}" data-title="${esc(s.name + ' ' + e.code)}"`}
          title="${esc(e.error || e.file || '')}"><div class="c">${esc(multi ? e.code : e.code.replace(/^S\d+(?=E)/, ''))}</div><div class="w">${esc(sub)}</div></button>`;
      }).join('')}</div>
    </div>`;
  }).join('');

  const holding = r.movies.map((m) => {
    const sc = m.schedule;
    const art = holdArt('movie', m.rel, m.art, m.title);
    const name = m.year ? `${m.title} (${m.year})` : m.title;
    let right, status;
    if (sc && sc.status === 'error') {
      status = `<div class="s err">Failed: ${esc(sc.error)}</div>`;
      right = `<div class="actions"><button class="btn small primary" data-now="movie" data-rel="${esc(m.rel)}" data-title="${esc(name)}">Retry now</button><button class="btn small ghost" data-unsched="${esc(m.rel)}">Clear</button></div>`;
    } else if (sc) {
      status = `<div class="s on">${when(sc.releaseAt)}</div>`;
      right = `<div class="actions"><button class="btn small ghost" data-change="${esc(m.rel)}">Change</button>
        <button class="btn small ghost" data-unsched="${esc(m.rel)}">Cancel</button>
        <button class="btn small solid" data-now="movie" data-rel="${esc(m.rel)}" data-title="${esc(name)}">Release now</button></div>`;
    } else {
      status = `<div class="s muted">Not scheduled yet${m.size ? ' · ' + gb(m.size) : ''}</div>`;
      const id = 'dt-' + btoa(unescape(encodeURIComponent(m.rel))).replace(/[^a-z0-9]/gi, '');
      right = `<div class="sched"><label class="sr" for="${id}">Release date and time for ${esc(name)}</label>
        <input type="datetime-local" class="field" id="${id}" value="${localInput(defaultRelease())}">
        <button class="btn primary" data-sched="${esc(m.rel)}" data-input="${id}">Schedule</button></div>`;
    }
    return `<div class="hold"><div class="thumb" style="background-color:${colourFor(m.title)};${art ? `background-image:url('${art}')` : ''}"></div>
      <div class="info"><div class="muted" style="font-size:12px">${esc([m.library, m.franchise].filter(Boolean).join(' › '))}</div><div class="t">${esc(name)}</div>${status}</div>${right}
      ${destLine('movie', m.rel, m.rel + (m.isDir ? '/' : ''), m.destExists ? 'Already in your library — release would fail' : '', !!m.destExists)}</div>`;
  }).join('');

  $('#view').innerHTML = `${hero}${cal}
    <section class="cols">
      <div class="col-main"><h2>Series</h2>${seriesCards || '<div class="empty">No series waiting in holding.</div>'}</div>
      <div class="col-side">
        <h2>Films in holding</h2><div class="muted" style="margin-top:-8px">Uploaded, not yet on Jellyfin</div>
        ${holding || '<div class="empty">No films waiting in holding.</div>'}
        <h3 style="margin-top:16px">Recently released</h3>
        ${r.history.length ? r.history.map((h) => `<div class="hist"><span>${esc(h.title)}</span><span class="muted">${when(h.at)}</span></div>`).join('') : '<p class="muted">Nothing yet.</p>'}
      </div>
    </section>`;

  wireReleases(next);
}

function wireReleases(next) {
  $('#calPrev').onclick = () => { S.calOffset--; render(); };
  $('#calNext').onclick = () => { S.calOffset++; render(); };
  document.querySelectorAll('[data-sched]').forEach((b) => b.onclick = () => {
    const v = $('#' + b.dataset.input).value;
    if (!v) return toast('Pick a date and time first');
    act(() => api('/api/movies/schedule', { rel: b.dataset.sched, releaseAt: new Date(v).toISOString() }), 'Scheduled');
  });
  document.querySelectorAll('[data-unsched]').forEach((b) => b.onclick = () => act(() => api('/api/movies/unschedule', { rel: b.dataset.unsched }), 'Schedule removed'));
  document.querySelectorAll('[data-change]').forEach((b) => b.onclick = () => changeMovie(b.dataset.change));
  document.querySelectorAll('[data-now]').forEach((b) => b.onclick = () => {
    if (!confirm(`Release “${b.dataset.title}” to Jellyfin now?`)) return;
    act(() => b.dataset.now === 'movie' ? api('/api/movies/release-now', { rel: b.dataset.rel }) : api('/api/episodes/release-now', { rel: b.dataset.rel, show: b.dataset.show }), (x) => `${x.title} is on Jellyfin`);
  });
  document.querySelectorAll('[data-epnow]').forEach((b) => b.onclick = () => {
    if (!confirm(`Release ${b.dataset.title} now? The rest of the schedule stays as it is.`)) return;
    act(() => api('/api/episodes/release-now', { rel: b.dataset.epnow, show: b.dataset.show }), (x) => `${x.title} is on Jellyfin`);
  });
  document.querySelectorAll('[data-next]').forEach((b) => b.onclick = () => {
    if (!confirm('Release the next episode now?')) return;
    act(() => api('/api/series/release-next', { rel: b.dataset.next }), (x) => `${x.title} is on Jellyfin`);
  });
  document.querySelectorAll('[data-pause]').forEach((b) => b.onclick = () => {
    const paused = b.dataset.paused === '1';
    act(() => api('/api/series/pause', { rel: b.dataset.pause, paused: !paused }), paused ? 'Resumed on the next slot' : 'Paused');
  });
  document.querySelectorAll('[data-editseries]').forEach((b) => b.onclick = () => editSeries(b.dataset.editseries));
  document.querySelectorAll('[data-dest]').forEach((b) => b.onclick = () => changeDest(b.dataset.dest, b.dataset.rel));

  clearInterval(wireReleases.t);
  if (next) {
    const tickCount = () => {
      const el = $('#count'); if (!el) return clearInterval(wireReleases.t);
      let s = Math.max(0, Math.floor((new Date(next.at) - Date.now()) / 1000));
      const d = Math.floor(s / 86400); s -= d * 86400; const h = Math.floor(s / 3600); s -= h * 3600; const m = Math.floor(s / 60); s -= m * 60;
      const p = (n) => String(n).padStart(2, '0');
      el.innerHTML = `<div><b>${d}</b><span>days</span></div><div><b>${p(h)}</b><span>hours</span></div><div><b>${p(m)}</b><span>minutes</span></div><div><b>${p(s)}</b><span>seconds</span></div>`;
      if (new Date(next.at) - Date.now() < -30000) { clearInterval(wireReleases.t); loadReleases(); }
    };
    tickCount();
    wireReleases.t = setInterval(tickCount, 1000);
  }
}

function destLine(kind, rel, shown, note, bad) {
  return `<div class="dest"><span class="arrow" aria-hidden="true">→</span><code title="Final place in your media folder">${esc(shown)}</code>
    ${note ? `<span class="${bad ? 'warn' : 'muted'}">${esc(note)}</span>` : ''}
    <button class="linkbtn" data-dest="${kind}" data-rel="${esc(rel)}">Change</button></div>`;
}

/* ---------- dialogs ---------- */
function dialog(title, bodyHtml, onOk, okLabel) {
  const dlg = $('#dlg');
  $('#dlgTitle').textContent = title;
  $('#dlgBody').innerHTML = bodyHtml;
  $('#dlgError').textContent = '';
  $('#dlgOk').textContent = okLabel || 'Save';
  $('#dlgOk').disabled = false;
  dlg.showModal();
  $('#dlgForm').onsubmit = async (e) => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    try { await onOk(); dlg.close(); await loadReleases(); }
    catch (err) { $('#dlgError').textContent = err.message; }
  };
  return dlg;
}

function changeMovie(rel) {
  const m = S.rel.movies.find((x) => x.rel === rel);
  const cur = m && m.schedule ? new Date(m.schedule.releaseAt) : defaultRelease();
  dialog(`Release time — ${m ? m.title : rel}`, `<label for="dtm">Date and time</label><input id="dtm" type="datetime-local" class="field" required value="${localInput(cur)}">`,
    () => api('/api/movies/schedule', { rel, releaseAt: new Date($('#dtm').value).toISOString() }));
}

function editSeries(rel) {
  const s = S.rel.series.find((x) => x.rel === rel);
  const sc = s.schedule;
  const firstPending = s.episodes.find((e) => e.status === 'scheduled');
  let start = firstPending ? new Date(firstPending.at) : sc ? new Date(sc.start) : null;
  if (!start || start < new Date()) { start = new Date(); start.setDate(start.getDate() + ((7 - start.getDay()) % 7 || 7)); start.setHours(20, 0, 0, 0); }
  const pending = s.episodes.filter((e) => e.status !== 'released');
  const body = `
    <p class="soft" style="margin:0">${pending.length} episode${pending.length === 1 ? '' : 's'} still in holding. Already released episodes are left alone.</p>
    <label for="ss">First release</label><input id="ss" type="datetime-local" class="field" required value="${localInput(start)}">
    <div class="row">
      <div><label for="si">Every … days</label><input id="si" type="number" min="1" max="60" class="field" value="${sc ? sc.intervalDays : 7}"></div>
      <div><label for="sp">Episodes each time</label><input id="sp" type="number" min="1" max="20" class="field" value="${sc ? sc.perDrop : 1}"></div>
    </div>
    <div class="hint" id="preview"></div>
    ${sc ? '<p style="margin-top:16px"><button type="button" class="btn small ghost" id="clearSched">Remove schedule</button></p>' : ''}`;
  dialog(`Schedule — ${s.name}`, body, () => api('/api/series/schedule', {
    rel, start: new Date($('#ss').value).toISOString(), intervalDays: Number($('#si').value), perDrop: Number($('#sp').value)
  }));
  const preview = () => {
    const st = new Date($('#ss').value); const iv = Math.max(1, Number($('#si').value) || 7); const pd = Math.max(1, Number($('#sp').value) || 1);
    if (isNaN(st)) return;
    const lines = pending.slice(0, 6).map((e, i) => { const d = new Date(st); d.setDate(d.getDate() + Math.floor(i / pd) * iv); return `${e.code} — ${when(d)}`; });
    const lastI = pending.length - 1; const ld = new Date(st); ld.setDate(ld.getDate() + Math.floor(lastI / pd) * iv);
    $('#preview').innerHTML = lines.map(esc).join('<br>') + (pending.length > 6 ? `<br>…<br>${esc(pending[lastI].code)} — ${esc(when(ld))}` : '');
  };
  ['#ss', '#si', '#sp'].forEach((id) => $(id).addEventListener('input', preview));
  preview();
  const c = $('#clearSched');
  if (c) c.onclick = async () => { await api('/api/series/unschedule', { rel }); $('#dlg').close(); toast('Schedule removed'); loadReleases(); };
}

async function changeDest(kind, rel) {
  const item = kind === 'movie' ? S.rel.movies.find((m) => m.rel === rel) : S.rel.series.find((x) => x.rel === rel);
  if (!item) return;
  let folders = { libraries: (S.status && S.status.libraries) || [], franchises: {}, groups: {} };
  try { folders = await api('/api/folders'); } catch { /* keep what we have */ }
  const name = kind === 'movie' ? item.name : item.name;
  const extra = kind === 'movie' ? item.franchise || '' : item.group || '';
  const body = `
    <label for="dLib">Library</label>
    <select id="dLib" class="field">${folders.libraries.map((l) => `<option ${l === item.library ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    <label for="dExtra">${kind === 'movie' ? 'Franchise' : 'Source folder'} <span class="muted">(optional)</span></label>
    <input id="dExtra" class="field" list="dExtraList" value="${esc(extra)}" placeholder="${kind === 'movie' ? 'Underworld' : 'Apple TV+'}"><datalist id="dExtraList"></datalist>
    <label for="dName">${kind === 'movie' ? 'Film folder' : 'Show folder'}</label>
    <input id="dName" class="field" value="${esc(name)}">
    <div class="destprev"><div class="muted" style="font-size:13px">Will be released to</div><code id="dPath"></code><div id="dNote" class="hint" style="margin-top:6px"></div></div>
    ${kind === 'series' && item.seasonDirs.length ? `<p class="hint">Season folders stay as they are: ${item.seasonDirs.map(esc).join(', ')}.</p>` : ''}`;
  dialog(kind === 'movie' ? 'Where this film goes' : 'Where this show goes', body, async () => {
    const r = await api('/api/holding/move', fields());
    toast(r.rel === rel ? 'Nothing changed' : 'Moved — schedule kept');
  });
  const fields = () => ({ kind, rel, library: $('#dLib').value, name: $('#dName').value, franchise: $('#dExtra').value, group: $('#dExtra').value });
  const lists = () => { const l = $('#dLib').value; $('#dExtraList').innerHTML = ((kind === 'movie' ? folders.franchises : folders.groups)[l] || []).map((n) => `<option value="${esc(n)}">`).join(''); };
  const check = async () => {
    try {
      const r = await api('/api/holding/check', fields());
      $('#dPath').textContent = r.rel + (kind === 'series' || item.isDir ? '/' : '');
      $('#dNote').textContent = r.note;
      $('#dNote').className = 'hint' + (r.problem ? ' warn' : '');
      $('#dlgOk').disabled = !!r.problem;
    } catch (e) { $('#dPath').textContent = '—'; $('#dNote').textContent = e.message; $('#dNote').className = 'hint warn'; $('#dlgOk').disabled = true; }
  };
  let t;
  ['#dName', '#dExtra'].forEach((id) => $(id).addEventListener('input', () => { clearTimeout(t); t = setTimeout(check, 250); }));
  $('#dLib').addEventListener('change', () => { lists(); check(); });
  lists();
  check();
}

/* ---------- start ---------- */
setTab(location.hash.slice(1) || 'library');
loadStatus();
loadAudit();
loadReleases();
setInterval(loadStatus, 60000);
setInterval(() => { if (S.tab === 'releases' && !$('#dlg').open && document.activeElement.tagName !== 'INPUT') loadReleases(); }, 30000);
setInterval(() => { if (S.tab === 'library' && (!S.audit || !S.audit.scannedAt)) loadAudit(); }, 10000);

/* ---------- uploads ---------- */
const CHUNK = 32 * 1024 * 1024;
const VIDEO_RE = /\.(mkv|mp4|m4v|avi|mov|ts|m2ts|webm)$/i;
const EP_RE = /[Ss](\d{1,2})[ ._-]?[Ee](\d{1,3})/;
const UP = { queue: [], running: false, abort: null, bytesDone: 0, samples: [] };
const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const stemOf = (n) => n.replace(/\.[^.]+$/, '');
const extOf = (n) => (n.match(/\.[^.]+$/) || [''])[0];
const pad2 = (n) => String(n).padStart(2, '0');

function guessFilm(files) {
  const v = files.find((f) => VIDEO_RE.test(f.name)) || files[0];
  if (!v) return '';
  const base = stemOf(v.name).replace(/[._]+/g, ' ').trim();
  const m = base.match(/^(.*?)\s*\(?((?:19|20)\d{2})\)?/);
  return m && m[1] ? `${m[1].trim()} (${m[2]})` : base;
}

function guessShow(files) {
  const v = files.find((f) => VIDEO_RE.test(f.name));
  if (!v) return { show: '', season: 1 };
  const m = v.name.match(EP_RE);
  const show = m ? v.name.slice(0, m.index).replace(/[._-]+/g, ' ').trim() : '';
  return { show, season: m ? Number(m[1]) : 1 };
}

// Target names for a series upload: keep SxxExx names, number the rest in order.
function seriesNames(files, show, season, startEp, autoNumber) {
  const videos = files.filter((f) => VIDEO_RE.test(f.name)).sort(natural);
  const renames = new Map();
  let ep = Math.max(1, Number(startEp) || 1);
  for (const v of videos) {
    if (EP_RE.test(v.name) || !autoNumber || !show) { renames.set(v, v.name); continue; }
    renames.set(v, `${show} - S${pad2(season)}E${pad2(ep++)}${extOf(v.name)}`);
  }
  const out = [];
  for (const f of [...files].sort(natural)) {
    if (renames.has(f)) { out.push({ file: f, name: renames.get(f) }); continue; }
    const owner = videos.find((v) => { const s = stemOf(v.name); return f.name.startsWith(s + '.') || f.name.startsWith(s + '-') || f.name.startsWith(s + '_'); });
    out.push({ file: f, name: owner ? stemOf(renames.get(owner)) + f.name.slice(stemOf(owner.name).length) : f.name });
  }
  return out;
}

function openUpload(initialFiles) {
  let files = initialFiles ? [...initialFiles] : [];
  let kind = files.some((f) => EP_RE.test(f.name)) ? 'series' : 'movie';
  const showNames = [...new Set([...(S.rel ? S.rel.series.map((s) => s.name) : []), ...Object.keys(seriesIdMap()).map((k) => {
    const f = S.audit.files.find((x) => x.seriesName && x.seriesName.toLowerCase() === k); return f ? f.seriesName : k; })])].sort();
  const g = guessShow(files);

  const body = `
    <div class="seg" role="radiogroup" aria-label="What are you uploading?">
      <label><input type="radio" name="ukind" value="movie" ${kind === 'movie' ? 'checked' : ''}> Film</label>
      <label><input type="radio" name="ukind" value="series" ${kind === 'series' ? 'checked' : ''}> Series episodes</label>
    </div>
    <label for="uLib">Library</label>
    <select id="uLib" class="field" style="width:100%;margin-bottom:14px"></select>
    <label class="drop" id="drop">
      <input type="file" id="ufiles" multiple accept="video/*,.mkv,.m4v,.srt,.ass,.ssa,.sup,.vtt,.nfo,.jpg,.jpeg,.png">
      <span id="dropText">Choose files or drop them here</span>
    </label>
    <div id="uMovie">
      <div class="row">
        <div style="flex:3"><label for="uTitle">Film title</label>
        <input id="uTitle" class="field" placeholder="Underworld (2003)" value="${esc(guessFilm(files))}"></div>
        <div style="flex:2"><label for="uFranchise">Franchise <span class="muted">(optional)</span></label>
        <input id="uFranchise" class="field" list="franchiseList" placeholder="Underworld"><datalist id="franchiseList"></datalist></div>
      </div>
      <label for="uWhen">Release on Jellyfin <span class="muted">(optional — you can also do this later)</span></label>
      <input id="uWhen" type="datetime-local" class="field">
    </div>
    <div id="uSeries">
      <label for="uGroup">Source folder <span class="muted">(optional — Hulu, Apple TV+, …)</span></label>
      <input id="uGroup" class="field" list="groupList" placeholder="Apple TV+"><datalist id="groupList"></datalist>
      <div class="row">
        <div style="flex:2"><label for="uShow">Show</label><input id="uShow" class="field" list="showList" value="${esc(g.show)}" placeholder="Dark"><datalist id="showList">${showNames.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div>
        <div><label for="uSeason">Season</label><input id="uSeason" type="number" min="0" max="99" class="field" value="${g.season}"></div>
      </div>
      <label class="check"><input type="checkbox" id="uAuto" checked> Name files without S01E01 in this order, starting at episode <input id="uStart" type="number" min="1" max="999" value="1" class="field" style="width:80px;min-height:36px;padding:6px 10px"></label>
      <div id="uNames" class="names"></div>
      <div id="uSchedWrap">
        <div class="row">
          <div style="flex:2"><label for="uFirst">First release <span class="muted">(optional)</span></label><input id="uFirst" type="datetime-local" class="field"></div>
          <div><label for="uEvery">Every … days</label><input id="uEvery" type="number" min="1" max="60" value="7" class="field"></div>
        </div>
      </div>
    </div>
    <div class="hint" id="uSum"></div>`;

  dialog('Upload to holding', body, async () => {
    if (!files.length) throw new Error('Choose at least one file');
    if (kind === 'movie') {
      const folder = $('#uTitle').value.trim();
      if (!folder) throw new Error('Give the film a title');
      const when = $('#uWhen').value;
      const franchise = $('#uFranchise').value.trim();
      enqueue({ label: folder, kind, library: $('#uLib').value, folder, franchise, items: files.map((f) => ({ file: f, name: f.name })), schedule: when ? { releaseAt: new Date(when).toISOString() } : null });
    } else {
      const show = $('#uShow').value.trim();
      const season = Number($('#uSeason').value);
      if (!show) throw new Error('Which show is this?');
      const items = seriesNames(files, show, season, $('#uStart').value, $('#uAuto').checked);
      const vids = items.filter((i) => VIDEO_RE.test(i.name));
      if (vids.some((i) => !EP_RE.test(i.name))) throw new Error('Some episodes have no S01E01 code — tick the numbering box or rename them');
      const first = $('#uFirst').value;
      enqueue({ label: `${show} — season ${season}`, kind, library: $('#uLib').value, folder: show, group: $('#uGroup').value.trim(), season, items, schedule: first ? { start: new Date(first).toISOString(), intervalDays: Number($('#uEvery').value) || 7 } : null });
    }
  }, 'Start upload');

  let startTouched = false;
  const nextEpisode = () => {
    const show = $('#uShow').value.trim().toLowerCase();
    const season = Number($('#uSeason').value);
    let max = 0;
    for (const f of (S.audit && S.audit.files) || []) if (f.seriesName && f.seriesName.toLowerCase() === show && f.season === season) max = Math.max(max, f.episode || 0);
    const held = S.rel && S.rel.series.find((x) => x.name.toLowerCase() === show);
    for (const e of held ? held.episodes : []) { const m = String(e.code).match(/^S(\d+)E(\d+)/); if (m && Number(m[1]) === season) max = Math.max(max, Number(m[2])); }
    return max + 1;
  };
  const refresh = () => {
    if (!startTouched && $('#uStart')) $('#uStart').value = nextEpisode();
    kind = document.querySelector('input[name=ukind]:checked').value;
    $('#uMovie').hidden = kind !== 'movie';
    $('#uSeries').hidden = kind !== 'series';
    const total = files.reduce((t, f) => t + f.size, 0);
    $('#dropText').textContent = files.length ? `${files.length} file${files.length === 1 ? '' : 's'} · ${gb(total)} — choose again to replace` : 'Choose files or drop them here';
    if (kind === 'series') {
      const show = $('#uShow').value.trim();
      const items = seriesNames(files, show, Number($('#uSeason').value), $('#uStart').value, $('#uAuto').checked);
      $('#uNames').innerHTML = items.length ? items.map((i) => `<div><span class="muted">${esc(i.file.name)}</span>${i.name !== i.file.name ? ` → <b>${esc(i.name)}</b>` : ''}</div>`).join('') : '';
      const existing = S.rel && S.rel.series.find((s) => s.name.toLowerCase() === show.toLowerCase());
      $('#uSchedWrap').hidden = !!(existing && existing.schedule);
      const grp = $('#uGroup').value.trim();
      $('#uSum').innerHTML = show ? `Released to <code>${esc($('#uLib').value)}/${grp ? esc(grp) + '/' : ''}${esc(show)}/</code>${existing && existing.schedule ? ' — joins its weekly schedule' : ''}` : '';
    } else {
      const fr = $('#uFranchise').value.trim();
      const frDir = fr ? esc(/\(franchise\)$/i.test(fr) ? fr : fr + ' (franchise)') + '/' : '';
      $('#uSum').innerHTML = $('#uTitle').value.trim() ? `Released to <code>${esc($('#uLib').value)}/${frDir}${esc($('#uTitle').value.trim())}/</code>` : '';
    }
  };
  const setFiles = (list) => {
    files = [...list];
    if (!$('#uTitle').value.trim() || kind === 'movie') $('#uTitle').value = guessFilm(files);
    const gs = guessShow(files);
    if (!$('#uShow').value.trim() && gs.show) { $('#uShow').value = gs.show; $('#uSeason').value = gs.season; }
    if (files.some((f) => EP_RE.test(f.name))) document.querySelector('input[name=ukind][value=series]').checked = true;
    refresh();
  };
  $('#ufiles').onchange = (e) => setFiles(e.target.files);
  const drop = $('#drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); setFiles(e.dataTransfer.files); };
  document.querySelectorAll('input[name=ukind]').forEach((r) => r.onchange = refresh);
  let known = { libraries: (S.status && S.status.libraries) || [], franchises: {}, groups: {}, shows: {} };
  const remember = (k, v) => { try { localStorage.setItem('marquee.lib.' + k, v); } catch { /* private mode */ } };
  const recall = (k) => { try { return localStorage.getItem('marquee.lib.' + k); } catch { return null; } };
  const pickLib = () => {
    const libs = known.libraries;
    const want = recall(kind) || (kind === 'movie' ? 'Movies' : 'Shows');
    const cur = libs.includes(want) ? want : libs[0] || '';
    $('#uLib').innerHTML = libs.map((l) => `<option ${l === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  };
  const fillLists = () => {
    const lib = $('#uLib').value;
    $('#franchiseList').innerHTML = (known.franchises[lib] || []).map((n) => `<option value="${esc(n)}">`).join('');
    $('#groupList').innerHTML = (known.groups[lib] || []).map((n) => `<option value="${esc(n)}">`).join('');
  };
  let groupTouched = false;
  const fillGroup = () => {
    if (groupTouched) return;
    const show = $('#uShow').value.trim().toLowerCase();
    const hit = Object.keys(known.shows).find((k) => k.toLowerCase() === show);
    if (hit !== undefined) {
      const where = known.shows[hit];
      if (known.libraries.includes(where.library)) $('#uLib').value = where.library;
      $('#uGroup').value = where.group || '';
      fillLists();
      refresh();
    }
  };
  pickLib();
  api('/api/folders').then((f) => {
    known = f;
    pickLib();
    fillLists();
    $('#showList').innerHTML = [...new Set([...showNames, ...Object.keys(f.shows)])].sort().map((n) => `<option value="${esc(n)}">`).join('');
    fillGroup();
    refresh();
  }).catch(() => {});
  $('#uShow').addEventListener('input', fillGroup);
  $('#uLib').addEventListener('change', () => { remember(kind, $('#uLib').value); fillLists(); refresh(); });
  document.querySelectorAll('input[name=ukind]').forEach((r) => r.addEventListener('change', () => { pickLib(); fillLists(); refresh(); }));
  $('#uGroup').addEventListener('input', () => { groupTouched = true; });
  ['#uShow', '#uSeason', '#uStart', '#uAuto', '#uTitle', '#uFranchise', '#uGroup'].forEach((id) => $(id).addEventListener('input', refresh));
  $('#uStart').addEventListener('input', () => { startTouched = true; });
  refresh();
}

function enqueue(group) {
  group.items.forEach((i) => Object.assign(i, { done: 0, status: 'waiting', size: i.file.size }));
  UP.queue.push(group);
  renderUploads();
  runUploads();
}

async function putChunk(id, offset, blob) {
  for (let attempt = 0; ; attempt++) {
    try {
      UP.abort = new AbortController();
      const res = await fetch(`/api/upload/${id}?offset=${offset}`, { method: 'PUT', body: blob, signal: UP.abort.signal });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(j.error || `Upload failed (${res.status})`), { fatal: res.status < 500 });
      return j;
    } catch (e) {
      if (e.name === 'AbortError' || e.fatal || attempt >= 6) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function runUploads() {
  if (UP.running) return;
  UP.running = true;
  try {
    for (const group of UP.queue) {
      if (group.finished) continue;
      let ok = true;
      for (const it of group.items) {
        if (it.status === 'done' || it.status === 'cancelled') continue;
        it.status = 'uploading';
        renderUploads();
        try {
          const init = await api('/api/upload/init', { kind: group.kind, library: group.library, folder: group.folder, franchise: group.franchise, group: group.group, season: group.season, name: it.name, size: it.size });
          group.unit = group.unit || init.unit;
          it.id = init.id;
          let off = init.offset;
          it.done = off;
          while (!init.done && off < it.size) {
            if (it.status === 'cancelled') break;
            const r = await putChunk(it.id, off, it.file.slice(off, Math.min(off + CHUNK, it.size)));
            UP.samples.push([Date.now(), r.offset - off]);
            off = r.offset;
            it.done = off;
            renderUploads();
          }
          if (it.status !== 'cancelled') { it.status = 'done'; it.done = it.size; }
          else ok = false;
        } catch (e) {
          ok = false;
          if (it.status !== 'cancelled') { it.status = 'error'; it.error = e.message; }
        }
        renderUploads();
      }
      group.finished = true;
      if (ok && group.schedule && group.unit) {
        const rel = group.unit;
        try {
          if (group.kind === 'movie') await api('/api/movies/schedule', { rel, releaseAt: group.schedule.releaseAt });
          else {
            const existing = S.rel && S.rel.series.find((s) => s.rel === rel);
            if (!(existing && existing.schedule)) await api('/api/series/schedule', { rel, start: group.schedule.start, intervalDays: group.schedule.intervalDays, perDrop: 1 });
          }
        } catch (e) { toast('Uploaded, but scheduling failed: ' + e.message); }
      }
      toast(ok ? `${group.label} uploaded` : `${group.label}: some files did not finish`);
      await loadReleases();
    }
  } finally {
    UP.running = false;
    UP.abort = null;
    renderUploads();
  }
}

function renderUploads() {
  let el = $('#uploads');
  if (!el) { el = document.createElement('aside'); el.id = 'uploads'; el.setAttribute('aria-label', 'Uploads'); document.body.appendChild(el); }
  const items = UP.queue.flatMap((g) => g.items.map((i) => Object.assign(i, { group: g })));
  if (!items.length) { el.hidden = true; return; }
  const active = items.filter((i) => i.status === 'waiting' || i.status === 'uploading');
  const total = items.reduce((t, i) => t + i.size, 0);
  const done = items.reduce((t, i) => t + i.done, 0);
  const now = Date.now();
  UP.samples = UP.samples.filter(([t]) => now - t < 8000);
  const span = UP.samples.length ? Math.max(1, (now - UP.samples[0][0]) / 1000) : 0;
  const rate = span ? UP.samples.reduce((t, [, b]) => t + b, 0) / span : 0;
  const leftBytes = active.reduce((t, i) => t + (i.size - i.done), 0);
  const eta = rate > 0 ? Math.round(leftBytes / rate) : null;
  const etaText = eta === null ? '' : eta > 3600 ? ` · ${Math.floor(eta / 3600)} h ${Math.round((eta % 3600) / 60)} min left` : eta > 60 ? ` · ${Math.round(eta / 60)} min left` : ` · ${eta} s left`;
  el.hidden = false;
  el.innerHTML = `
    <div class="up-head">
      <div><b>${active.length ? 'Uploading' : 'Uploads finished'}</b>
      <div class="muted" style="font-size:13px">${gb(done)} of ${gb(total)}${active.length && rate ? ` · ${(rate / 1e6).toFixed(0)} MB/s${etaText}` : ''}</div></div>
      <div class="actions">${active.length ? '<button class="btn small ghost" id="upCancel">Cancel</button>' : '<button class="btn small ghost" id="upClear">Close</button>'}</div>
    </div>
    <div class="bar" style="margin-top:12px;height:8px"><div style="width:${total ? (done / total) * 100 : 0}%;background:var(--amber)"></div></div>
    <div class="up-list">${items.map((i) => `<div class="up-item ${i.status}">
      <div class="up-name" title="${esc(i.name)}">${esc(i.name)}</div>
      <div class="up-state">${i.status === 'done' ? 'Done' : i.status === 'error' ? esc(i.error) : i.status === 'cancelled' ? 'Cancelled' : i.status === 'waiting' ? 'Waiting' : Math.floor((i.done / Math.max(1, i.size)) * 100) + '%'}</div>
      <div class="up-bar"><div style="width:${(i.done / Math.max(1, i.size)) * 100}%"></div></div></div>`).join('')}</div>`;
  const c = $('#upCancel');
  if (c) c.onclick = async () => {
    if (!confirm('Stop uploading? Finished files stay; unfinished parts are thrown away.')) return;
    for (const i of items) if (i.status === 'waiting' || i.status === 'uploading') { i.status = 'cancelled'; if (i.id) api('/api/upload/cancel', { id: i.id }).catch(() => {}); }
    if (UP.abort) UP.abort.abort();
    renderUploads();
  };
  const cl = $('#upClear');
  if (cl) cl.onclick = () => { UP.queue = []; renderUploads(); };
}

window.addEventListener('beforeunload', (e) => {
  if (UP.queue.some((g) => g.items.some((i) => i.status === 'uploading' || i.status === 'waiting'))) { e.preventDefault(); e.returnValue = ''; }
});

// Drop files anywhere on the page to start an upload.
document.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer || !e.dataTransfer.files.length || e.target.closest('#drop')) return;
  e.preventDefault();
  if ($('#dlg').open) return;
  if (S.tab !== 'releases') location.hash = 'releases';
  openUpload(e.dataTransfer.files);
});
