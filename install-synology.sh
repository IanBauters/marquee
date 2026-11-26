#!/bin/bash
# Marquee — install / update on Synology DSM 7 (Container Manager).
# Use: Control Panel › Task Scheduler › Create › Scheduled Task › User-defined script.
#      User: root. Paste this whole file into "Run command", fill in the settings below,
#      save, then select the task and press Run. Safe to run again after changing settings.

# ---------- settings ----------
JELLYFIN_URL="http://192.168.1.10:8096"   # NAS IP + Jellyfin port
JELLYFIN_API_KEY="paste-your-key-here"    # Jellyfin › Dashboard › API Keys › +
MEDIA_FOLDER="/volume1/docker/jellyfin/media"  # the folder holding Movies, Shows, The Internet, Kids …
LIBRARY_EXCLUDE="Books,Music"             # folders in MEDIA_FOLDER that are not film/series libraries
PORT="8484"
JELLYFIN_PATH_MAP=""                      # optional, e.g. "/media=/media" (see README)
NTFY_URL=""                               # optional, e.g. "https://ntfy.sh/my-secret-topic"
DASHBOARD_PASSWORD=""                     # optional
APP_DIR="/volume1/docker/marquee"
# ------------------------------

set -e
DOCKER="$(command -v docker || echo /usr/local/bin/docker)"

mkdir -p "$APP_DIR/data"
mkdir -p "$MEDIA_FOLDER/_pending"
touch "$MEDIA_FOLDER/_pending/.ignore"    # extra guard: Jellyfin skips folders holding a .ignore file
chown --reference="$MEDIA_FOLDER" "$MEDIA_FOLDER/_pending" "$MEDIA_FOLDER/_pending/.ignore" 2>/dev/null || true

cat > "$APP_DIR/docker-compose.yml" <<EOF
services:
  marquee:
    image: ghcr.io/ianbauters/marquee:latest
    container_name: marquee
    restart: unless-stopped
    ports:
      - "$PORT:8484"
    environment:
      TZ: Europe/Brussels
      JELLYFIN_URL: "$JELLYFIN_URL"
      JELLYFIN_API_KEY: "$JELLYFIN_API_KEY"
      MEDIA_DIR: /media
      LIBRARY_EXCLUDE: "$LIBRARY_EXCLUDE"
      JELLYFIN_PATH_MAP: "$JELLYFIN_PATH_MAP"
      NTFY_URL: "$NTFY_URL"
      DASHBOARD_PASSWORD: "$DASHBOARD_PASSWORD"
    volumes:
      - $APP_DIR/data:/data
      - "$MEDIA_FOLDER:/media"
    labels:
      - com.centurylinklabs.watchtower.enable=true
EOF

cd "$APP_DIR"
"$DOCKER" compose pull
"$DOCKER" compose up -d
echo "Marquee is running on port $PORT"
