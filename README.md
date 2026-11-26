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

Holding (`_pending`) sits inside your media folder and mirrors it. A release moves an item to the same path without `_pending/`.

```
/volume1/docker/jellyfin/media/
├── Movies/
│   ├── 3-Iron (2005)/3-Iron (2005).mp4
│   └── 28 Days Later (franchise)/
│       └── 28 Years Later (2025)/28 Years Later (2025) - 4K HDR.m4v, trailers/
├── Shows/
│   └── De Smaak Van de Keyzer/S01/De smaak van De Keyser - S01E01 - Episode 1.mp4
├── The Internet/
│   └── Apple TV+/
│       └── Silo/S01/Silo - S01E01.mp4
├── Kids/  Documentaries/  …
├── Books/  Music/                     ← skipped (LIBRARY_EXCLUDE)
└── _pending/                          ← holding
    ├── Movies/28 Days Later (franchise)/28 Weeks Later (2007)/…
    └── The Internet/Apple TV+/Silo/S02/Silo - S02E01.mp4
```

Every top-level folder is a library. Inside a library Marquee recognises:

- **`<Name> (franchise)`** — holds film folders.
- **A show** — a folder holding season folders (`S01`, `Season 01`, `Specials`) or `S01E01` files.
- **A source folder** — a folder holding only shows (`Apple TV+`, `BBC`, `Netflix` …).
- **A film** — any other folder (extras like `trailers/` move along), or a loose video file.

Every item in holding shows its final path. **Change** moves it within holding — library, franchise or source folder, name — with a live check against the library; the schedule follows.

Films move as a whole. Episodes move one by one, with their subtitles and thumbnails (files starting with the same name); show and season artwork (`poster.jpg`, `tvshow.nfo` …) is copied along with the first episode. Empty franchise, source and show folders are cleaned out of holding afterwards.

The upload form fills this in: pick a library, optionally a franchise (the ` (franchise)` suffix is added) or source folder. For a show that already exists, its library and source folder are filled in, the season folder follows the show's own style (`S02` next to `S01`), and episode numbering continues after the last one you have.

`_pending` must not be inside a folder that a Jellyfin library points at. The installer also drops a `.ignore` file in it as a second guard.

Mount the media folder once (`/volume1/docker/jellyfin/media:/media`) so a release is an instant rename. Separate mounts still work, but every release becomes a full copy.

## Updates with Watchtower

Every push to `main` builds `ghcr.io/ianbauters/marquee:latest` with GitHub Actions. The container carries the label `com.centurylinklabs.watchtower.enable=true`, so a Watchtower running with `--label-enable` (or watching all containers) pulls new versions by itself.

One-time step after the first build: on GitHub open **Packages › marquee › Package settings** and set visibility to **Public**, so the NAS can pull without logging in.

## Settings

| Variable | Default | |
|---|---|---|
| `JELLYFIN_URL` | `http://jellyfin:8096` | |
| `JELLYFIN_API_KEY` | — | required |
| `MEDIA_DIR` | `/media` | the media folder; every top-level folder is a library |
| `PENDING_DIR` | `$MEDIA_DIR/_pending` | holding folder |
| `LIBRARY_EXCLUDE` | `Books,Music` | top-level folders to ignore |
| `JELLYFIN_PATH_MAP` | — | `ourPrefix=jellyfinPrefix`. If Jellyfin sees the media folder at `/media` too, use `/media=/media`. When set, Jellyfin scans only the new file instead of everything |
| `NTFY_URL` | — | ntfy topic URL for a phone notification on every release |
| `DASHBOARD_PASSWORD` | — | turns on a password prompt |
| `AUDIT_INTERVAL_MINUTES` | `60` | how often the library is re-read |
| `TZ` | `Europe/Brussels` | release times follow this clock |

State (schedules, history) lives in `/data/state.json`.
