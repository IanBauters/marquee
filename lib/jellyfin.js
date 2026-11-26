'use strict';
const config = require('./config');

function headers(extra) {
  return Object.assign({
    Authorization: `MediaBrowser Client="Marquee", Device="NAS", DeviceId="marquee", Version="${config.version}", Token="${config.jellyfinKey}"`,
    Accept: 'application/json'
  }, extra || {});
}

async function request(pathname, opts = {}) {
  if (!config.jellyfinKey) throw new Error('JELLYFIN_API_KEY is not set');
  const res = await fetch(config.jellyfinUrl + pathname, {
    method: opts.method || 'GET',
    headers: headers(opts.body ? { 'Content-Type': 'application/json' } : null),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(opts.timeout || 60000)
  });
  if (!res.ok) throw new Error(`Jellyfin ${res.status} on ${pathname}`);
  if (opts.raw) return res;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function ping() {
  const info = await request('/System/Info', { timeout: 8000 });
  return { name: info.ServerName, version: info.Version };
}

// All films and episodes, with their media sources and streams.
async function allVideoItems() {
  const items = [];
  const limit = 400;
  for (let start = 0; ; start += limit) {
    const q = new URLSearchParams({
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Episode',
      Fields: 'MediaSources,MediaStreams,Path,DateCreated,ProductionYear',
      StartIndex: String(start),
      Limit: String(limit),
      SortBy: 'SortName',
      EnableImages: 'false',
      EnableUserData: 'false'
    });
    const page = await request('/Items?' + q.toString(), { timeout: 120000 });
    const batch = (page && page.Items) || [];
    items.push(...batch);
    if (batch.length < limit) break;
  }
  return items;
}

async function image(itemId, maxWidth) {
  return request(`/Items/${encodeURIComponent(itemId)}/Images/Primary?maxWidth=${maxWidth || 300}&quality=85`, { raw: true, timeout: 20000 });
}

function mapPath(p) {
  if (!config.jellyfinPathMap.includes('=')) return null;
  const [from, to] = config.jellyfinPathMap.split('=');
  if (!p.startsWith(from)) return null;
  return to + p.slice(from.length);
}

// Tell Jellyfin new files arrived. Targeted if a path map is configured, else a full scan.
async function notifyNewFiles(paths) {
  const mapped = paths.map(mapPath);
  if (mapped.length && mapped.every(Boolean)) {
    await request('/Library/Media/Updated', {
      method: 'POST',
      body: { Updates: mapped.map((Path) => ({ Path, UpdateType: 'Created' })) }
    });
    return 'targeted';
  }
  await request('/Library/Refresh', { method: 'POST' });
  return 'full';
}

module.exports = { ping, allVideoItems, image, notifyNewFiles };
