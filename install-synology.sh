#!/bin/bash
# Marquee — install / update on Synology DSM 7 (Container Manager).
# Use: Control Panel › Task Scheduler › Create › Scheduled Task › User-defined script.
#      User: root. Paste this whole file into "Run command", fill in the settings below,
#      save, then select the task and press Run. Safe to run again after changing settings.

# ---------- settings ----------
JELLYFIN_URL="http://192.168.1.10:8096"   # NAS IP + Jellyfin port
JELLYFIN_API_KEY="paste-your-key-here"    # Jellyfin › Dashboard › API Keys › +
MEDIA_SHARE="/volume1/video"              # shared folder that holds your Films and Series folders
MOVIES_FOLDER="Films"                     # film library folder inside MEDIA_SHARE
SERIES_FOLDER="Series"                    # series library folder inside MEDIA_SHARE
PENDING_FOLDER="_pending"                 # holding folder inside MEDIA_SHARE (keep it OUT of Jellyfin's libraries)
PORT="8484"
JELLYFIN_PATH_MAP=""                      # optional, e.g. "/media=/data/video" (see README)
NTFY_URL=""                               # optional, e.g. "https://ntfy.sh/my-secret-topic"
DASHBOARD_PASSWORD=""                     # optional
APP_DIR="/volume1/docker/marquee"
# ------------------------------

set -e
DOCKER="$(command -v docker || echo /usr/local/bin/docker)"

mkdir -p "$APP_DIR/data"
mkdir -p "$MEDIA_SHARE/$PENDING_FOLDER/Films" "$MEDIA_SHARE/$PENDING_FOLDER/Series"
touch "$MEDIA_SHARE/$PENDING_FOLDER/.ignore"   # extra guard: Jellyfin skips folders holding a .ignore file
chown --reference="$MEDIA_SHARE" "$MEDIA_SHARE/$PENDING_FOLDER" "$MEDIA_SHARE/$PENDING_FOLDER/Films" "$MEDIA_SHARE/$PENDING_FOLDER/Series" 2>/dev/null || true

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
      PENDING_DIR: "/media/$PENDING_FOLDER"
      MOVIES_DIR: "/media/$MOVIES_FOLDER"
      SERIES_DIR: "/media/$SERIES_FOLDER"
      JELLYFIN_PATH_MAP: "$JELLYFIN_PATH_MAP"
      NTFY_URL: "$NTFY_URL"
      DASHBOARD_PASSWORD: "$DASHBOARD_PASSWORD"
    volumes:
      - $APP_DIR/data:/data
      - $MEDIA_SHARE:/media
    labels:
      - com.centurylinklabs.watchtower.enable=true
EOF

cd "$APP_DIR"
"$DOCKER" compose pull
"$DOCKER" compose up -d
echo "Marquee is running on port $PORT"
