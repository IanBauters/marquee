# Marquee

A dashboard for a Jellyfin library, running in Docker on a Synology NAS.

- **Library** — every film and episode checked against one spec: **MP4/M4V**, **HEVC 10-bit**, and **AAC** for every mono/stereo audio track. Anything else is flagged with the reason (MKV, H.264, 8-bit, FLAC 2.0 …), shown as a poster wall for films and an episode grid per series. Export to CSV.
- **Releases** — upload rips to a holding folder Jellyfin can't see, give them a release moment, and Marquee moves them into the library on the minute and asks Jellyfin to scan. Series can drip out on a rhythm, e.g. one episode every Sunday at 20:00.
- **Upload** — press *Upload* or drop files on the page. Uploads go in 32 MB chunks and resume where they stopped (pick the same file again). Half-finished files stay hidden in `_pending/.uploads` until complete. Episodes without an `S01E01` code are numbered in order, continuing after the last episode Jellyfin or holding already has; subtitles with the same name follow their episode.

## Install on Synology (Task Scheduler)

1. In Jellyfin: **Dashboard › API Keys › +**, name it `Marquee`, copy the key.
2. In DSM: **Control Panel › Task Scheduler › Create › Scheduled Task › User-defined script**.
   - General: name `Install Marquee`, user **root**, untick *Enabled* (you run it by hand).
   - Task Settings: paste the contents of [`install-synology.sh`](install-synology.sh) and fill in the settings block at the top.
3. Save, select the task, press **Run**. Open `http://<nas-ip>:8484`.

Run the same task again whenever you change a setting. Updates arrive through Watchtower (below).

If you put Marquee behind DSM's reverse proxy, allow request bodies of at least 32 MB.

### Folder layout

```
/volume1/video/
├── Films/                      ← Jellyfin film library
├── Series/                     ← Jellyfin series library
└── _pending/                   ← holding, NOT added to any Jellyfin library
    ├── Films/
    │   └── Paddington in Peru (2024)/Paddington in Peru (2024).mp4
    └── Series/
        └── Dark/Season 02/Dark S02E01.mp4
```

A film (folder or single file) moves to `Films/` as-is. An episode moves to the same `Show/Season XX/` path under `Series/`, with its subtitles and thumbnails (files starting with the same name). Show and season artwork (`poster.jpg`, `tvshow.nfo`…) is copied along with the first episode.

`_pending` must not be inside a folder that a Jellyfin library points at. The installer also drops a `.ignore` file in it as a second guard.

Mount the whole share once (`/volume1/video:/media`) so a release is an instant rename. Separate mounts still work, but every release becomes a full copy.

## Updates with Watchtower

Every push to `main` builds `ghcr.io/ianbauters/marquee:latest` with GitHub Actions. The container carries the label `com.centurylinklabs.watchtower.enable=true`, so a Watchtower running with `--label-enable` (or watching all containers) pulls new versions by itself.

One-time step after the first build: on GitHub open **Packages › marquee › Package settings** and set visibility to **Public**, so the NAS can pull without logging in.

## Settings

| Variable | Default | |
|---|---|---|
| `JELLYFIN_URL` | `http://jellyfin:8096` | |
| `JELLYFIN_API_KEY` | — | required |
| `PENDING_DIR` | `/media/_pending` | holding folder, with `Films/` and `Series/` inside |
| `MOVIES_DIR` / `SERIES_DIR` | `/media/Films` / `/media/Series` | library folders |
| `JELLYFIN_PATH_MAP` | — | `ourPrefix=jellyfinPrefix`, e.g. `/media=/data/video`. When set, Jellyfin scans only the new file instead of the whole library |
| `NTFY_URL` | — | ntfy topic URL for a phone notification on every release |
| `DASHBOARD_PASSWORD` | — | turns on a password prompt |
| `AUDIT_INTERVAL_MINUTES` | `60` | how often the library is re-read |
| `TZ` | `Europe/Brussels` | release times follow this clock |

State (schedules, history) lives in `/data/state.json`.
