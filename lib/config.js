'use strict';
const path = require('path');

const env = process.env;

const config = {
  port: Number(env.PORT || 8484),
  dataDir: env.DATA_DIR || '/data',

  jellyfinUrl: (env.JELLYFIN_URL || 'http://jellyfin:8096').replace(/\/+$/, ''),
  jellyfinKey: env.JELLYFIN_API_KEY || '',

  // Folders as this container sees them. Mount ONE parent folder (e.g. /volume1/video -> /media)
  // so moves are instant renames instead of copies.
  pendingDir: path.resolve(env.PENDING_DIR || '/media/_pending'),
  moviesDir: path.resolve(env.MOVIES_DIR || '/media/Films'),
  seriesDir: path.resolve(env.SERIES_DIR || '/media/Series'),

  // Optional "ourPrefix=jellyfinPrefix", e.g. "/media=/data/video". When set, Marquee asks Jellyfin
  // to scan only the released file; otherwise it starts a full library scan.
  jellyfinPathMap: env.JELLYFIN_PATH_MAP || '',

  ntfyUrl: env.NTFY_URL || '',          // optional, e.g. https://ntfy.sh/my-secret-topic
  password: env.DASHBOARD_PASSWORD || '', // optional basic auth (user name: anything)

  auditIntervalMinutes: Number(env.AUDIT_INTERVAL_MINUTES || 60),
  tickSeconds: Number(env.TICK_SECONDS || 20),
  version: env.MARQUEE_VERSION || 'dev'
};

config.pendingMovies = path.join(config.pendingDir, env.PENDING_MOVIES_SUBDIR || 'Films');
config.pendingSeries = path.join(config.pendingDir, env.PENDING_SERIES_SUBDIR || 'Series');

module.exports = config;
