'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');
const jellyfin = require('./jellyfin');

// The spec: MP4/M4V container, HEVC 10-bit video, and every mono/stereo audio track in AAC.
const GOOD_CONTAINERS = new Set(['mp4', 'm4v']);

const REASONS = {
  container: 'Not MP4 / M4V',
  codec: 'MP4 but not HEVC',
  bitdepth: 'HEVC but not 10-bit',
  audio: 'Mono / stereo not AAC',
  unknown: 'Bit depth unknown'
};

const cacheFile = () => path.join(config.dataDir, 'audit.json');
let cache = null;
let running = null;

function niceCodec(c) {
  const map = { h264: 'H.264', hevc: 'HEVC', h265: 'HEVC', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1', av1: 'AV1', vp9: 'VP9',
    aac: 'AAC', ac3: 'AC-3', eac3: 'E-AC-3', dts: 'DTS', truehd: 'TrueHD', flac: 'FLAC', mp3: 'MP3', opus: 'Opus', alac: 'ALAC', vorbis: 'Vorbis' };
  if (!c) return '?';
  const k = String(c).toLowerCase();
  if (k.startsWith('pcm')) return 'PCM';
  return map[k] || k.toUpperCase();
}

function bitDepthOf(v) {
  if (v.BitDepth) return v.BitDepth;
  const pf = String(v.PixelFormat || '');
  if (/p10/.test(pf)) return 10;
  if (/p12/.test(pf)) return 12;
  if (/^(yuv|yuvj|nv)\d+p$/.test(pf)) return 8;
  const prof = String(v.Profile || '');
  if (/main ?10/i.test(prof)) return 10;
  if (/^main$/i.test(prof)) return 8;
  return null;
}

function channelsOf(a) {
  if (a.Channels) return a.Channels;
  const l = String(a.ChannelLayout || '').toLowerCase();
  if (l === 'mono') return 1;
  if (l === 'stereo') return 2;
  return null;
}

function evaluate(filePath, streams) {
  const ext = path.extname(filePath || '').slice(1).toLowerCase() || '?';
  const reasons = [];
  const tags = [];
  const internal = (streams || []).filter((s) => !s.IsExternal);
  const video = internal.find((s) => s.Type === 'Video');
  const audio = internal.filter((s) => s.Type === 'Audio');

  const vcodec = video ? String(video.Codec || '').toLowerCase() : '';
  const isHevc = vcodec === 'hevc' || vcodec === 'h265';
  const depth = video ? bitDepthOf(video) : null;

  if (!GOOD_CONTAINERS.has(ext)) {
    reasons.push('container');
    tags.push(ext.toUpperCase());
    if (video && !(isHevc && depth === 10)) tags.push(isHevc ? `HEVC ${depth || '?'}-bit` : niceCodec(vcodec));
  } else if (!video) {
    reasons.push('codec');
    tags.push('No video');
  } else if (!isHevc) {
    reasons.push('codec');
    tags.push(niceCodec(vcodec));
  } else if (depth === null) {
    reasons.push('unknown');
    tags.push('HEVC ?-bit');
  } else if (depth !== 10) {
    reasons.push('bitdepth');
    tags.push(`HEVC ${depth}-bit`);
  }

  const badAudio = audio.filter((a) => {
    const ch = channelsOf(a);
    return ch !== null && ch <= 2 && String(a.Codec || '').toLowerCase() !== 'aac';
  });
  if (badAudio.length) {
    reasons.push('audio');
    for (const a of badAudio) {
      const t = `${niceCodec(a.Codec)} ${channelsOf(a) === 1 ? '1.0' : '2.0'}`;
      if (!tags.includes(t)) tags.push(t);
    }
  }

  const hard = reasons.filter((r) => r !== 'unknown');
  const status = hard.length ? 'rip' : reasons.length ? 'check' : 'ok';

  const videoLabel = video
    ? [niceCodec(vcodec), depth ? `${depth}-bit` : null, video.Height ? `${video.Height >= 2000 ? 2160 : video.Height}p` : null,
       video.VideoRangeType && video.VideoRangeType !== 'SDR' ? video.VideoRangeType : null].filter(Boolean).join(' · ')
    : '—';
  const audioLabel = audio.map((a) => `${niceCodec(a.Codec)} ${a.Channels ? (a.Channels === 1 ? '1.0' : a.Channels === 2 ? '2.0' : (a.Channels - 1) + '.1') : ''}${a.Language ? ' ' + a.Language : ''}`.trim());

  return { ext, status, reasons, tags, videoLabel, audioLabel, height: video ? video.Height || null : null };
}

function summarise(files) {
  const counts = { total: files.length, ok: 0, rip: 0, check: 0, reasons: {} };
  for (const k of Object.keys(REASONS)) counts.reasons[k] = 0;
  for (const f of files) {
    counts[f.status]++;
    for (const r of f.reasons) counts.reasons[r]++;
  }
  return counts;
}

async function run() {
  if (running) return running;
  running = (async () => {
    const started = Date.now();
    const items = await jellyfin.allVideoItems();
    const files = [];
    for (const item of items) {
      const sources = item.MediaSources && item.MediaSources.length ? item.MediaSources : [{ Path: item.Path, MediaStreams: item.MediaStreams }];
      sources.forEach((src, i) => {
        const p = src.Path || item.Path || '';
        const ev = evaluate(p, src.MediaStreams || item.MediaStreams);
        const base = {
          id: item.Id + (i ? ':' + i : ''),
          itemId: item.Id,
          type: item.Type === 'Episode' ? 'episode' : 'movie',
          title: item.Name,
          year: item.ProductionYear || null,
          path: p,
          file: path.basename(p),
          size: src.Size || null,
          added: item.DateCreated || null
        };
        if (base.type === 'episode') {
          Object.assign(base, {
            seriesId: item.SeriesId,
            seriesName: item.SeriesName,
            season: item.ParentIndexNumber ?? null,
            episode: item.IndexNumber ?? null
          });
        }
        files.push(Object.assign(base, ev));
      });
    }
    cache = { scannedAt: new Date().toISOString(), tookMs: Date.now() - started, summary: summarise(files), reasons: REASONS, files };
    try { fs.writeFileSync(cacheFile(), JSON.stringify(cache)); } catch (e) { console.error('[audit] cache write failed', e.message); }
    return cache;
  })();
  try { return await running; } finally { running = null; }
}

function get() {
  if (!cache) {
    try { cache = JSON.parse(fs.readFileSync(cacheFile(), 'utf8')); } catch { /* none yet */ }
  }
  return cache;
}

function isRunning() { return !!running; }

function seriesIdByName() {
  const map = {};
  const c = get();
  if (!c) return map;
  for (const f of c.files) if (f.type === 'episode' && f.seriesName && f.seriesId) map[f.seriesName.toLowerCase()] = f.seriesId;
  return map;
}

function csv() {
  const c = get();
  if (!c) return '';
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Status', 'Type', 'Title', 'Series', 'Season', 'Episode', 'Year', 'Container', 'Video', 'Audio', 'Reasons', 'Size (GB)', 'Path']];
  for (const f of c.files) {
    rows.push([f.status, f.type, f.title, f.seriesName || '', f.season ?? '', f.episode ?? '', f.year || '', f.ext, f.videoLabel,
      f.audioLabel.join(' | '), f.reasons.map((r) => REASONS[r]).join(' | '), f.size ? (f.size / 1e9).toFixed(1) : '', f.path]);
  }
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}

module.exports = { run, get, isRunning, csv, evaluate, seriesIdByName, REASONS };
