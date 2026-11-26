'use strict';
const path = require('path');

const env = process.env;

const config = {
  port: Number(env.PORT || 8484),
  dataDir: env.DATA_DIR || '/data',

  jellyfinUrl: (env.JELLYFIN_URL || 'http://jellyfin:8096').replace(/\/+$/, ''),
  jellyfinKey: env.JELLYFIN_API_KEY || '',

  // Folders as this container sees them. Mount the media folder ONCE (e.g. /volume1/docker/jellyfin/media
  // -> /media) so the holding folder and the libraries share a disk and releases are instant renames.
  mediaDir: path.resolve(env.MEDIA_DIR || '/media'),
  pendingDir: path.resolve(env.PENDING_DIR || path.join(env.MEDIA_DIR || '/media', '_pending')),
  // Top-level folders of mediaDir that are not video libraries.
  libraryExclude: (env.LIBRARY_EXCLUDE || 'Books,Music').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),

  // Optional "ourPrefix=jellyfinPrefix", e.g. "/media=/data/video". When set, Marquee asks Jellyfin
  // to scan only the released file; otherwise it starts a full library scan.
  jellyfinPathMap: env.JELLYFIN_PATH_MAP || '',

  ntfyUrl: env.NTFY_URL || '',          // optional, e.g. https://ntfy.sh/my-secret-topic
  password: env.DASHBOARD_PASSWORD || '', // optional basic auth (user name: anything)

  auditIntervalMinutes: Number(env.AUDIT_INTERVAL_MINUTES || 60),
  tickSeconds: Number(env.TICK_SECONDS || 20),
  version: env.MARQUEE_VERSION || 'dev'
};

module.exports = config;
