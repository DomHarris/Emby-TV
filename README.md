# Emby Guide

A self-hosted, always-on TV guide built from your Emby library. Emby Guide
turns movies, series, anime, stand-up, and theatre into deterministic channels
that every viewer sees at the same time.

Browse what is on, save an upcoming programme for 24-hour catch-up, open it in
the Emby web player, or send it to an active Emby device on your network.

## Quick start with Docker

You need Docker Engine with the Compose plugin and an existing Emby server.
From this repository, run:

```sh
docker compose up -d --build
```

Open [http://localhost:8687](http://localhost:8687). On the first-run screen,
enter:

- The Emby address reachable **from the server container**. With Docker
  Desktop, `http://host.docker.internal:8096` is commonly suitable. On Linux,
  use the host's LAN address, such as `http://192.168.1.20:8096`.
- An administrator API key created in Emby under **Settings → Advanced → API
  Keys → New API Key**.

The app verifies the connection, encrypts the API key in its SQLite database,
and never returns it to a browser. Other viewers go straight to the Emby
profile picker and sign in with their own profile.

To use another host port or timezone:

```sh
GUIDE_PORT=8080 SCHEDULE_TZ=Europe/London docker compose up -d --build
```

`SCHEDULE_TZ` accepts an IANA timezone and controls day-based scheduling. The
default is `Etc/UTC`.

## Updating, stopping, and backing up

```sh
git pull
docker compose up -d --build
```

Stop the app with `docker compose down`. That command preserves the named data
and master-key volumes. Do not use `docker compose down --volumes` unless you
intend to erase the installation.

Back up both named volumes:

- `emby-guide_emby-guide-data` contains the SQLite database.
- `emby-guide_emby-guide-secrets` contains the separate encryption master key.

You need both to restore the saved Emby connection. Never publish either one.

## Configuration

The browser setup is the recommended path. The Compose file also accepts these
optional values from your shell or a local `.env` file:

| Variable | Default | Purpose |
| --- | --- | --- |
| `GUIDE_PORT` | `8687` | Port exposed by the web client |
| `SCHEDULE_TZ` | `Etc/UTC` | IANA timezone for day-based scheduling |
| `CACHE_TTL_MINUTES` | `360` | Emby library refresh interval |
| `SAVED_MAX_PER_USER` | `5` | Maximum saved programmes per user |
| `LIB_MOVIES` | `Movies` | Emby movie-library name |
| `LIB_TV` | `TV Shows` | Emby TV-library name |
| `LIB_ANIME` | `Anime` | Emby anime-library name |
| `LIB_STANDUP` | `Stand Up` | Emby stand-up-library name |
| `LIB_THEATRE` | `Theatre` | Emby theatre-library name |
| `PUBLIC_EMBY_URL` | Emby setup URL | Browser-reachable URL for web-player links |

Set `PUBLIC_EMBY_URL` when the server container reaches Emby through an
internal address that browsers cannot use. See [.env.example](.env.example)
for the complete application configuration and unattended-install options.
Keep API keys out of `.env`; use `EMBY_API_KEY_FILE` when automating setup.

## Run without Docker

You need Node.js 24 and npm.

```sh
npm install
npm run build
npm start
```

Open `http://localhost:8687` and complete the same first-run setup. Local data
is stored under `data/` by default. Development mode is `npm run dev`; the Vite
client runs on port 5173 and proxies `/api` to the backend on port 8687.

## How it works

- The Fastify and TypeScript backend snapshots the Emby library, derives a
  channel lineup from library and genre data, and computes schedules on demand.
- Each channel uses a seeded shuffle and real media runtimes, so its schedule
  is deterministic without storing every airing.
- The Svelte client presents a windowed, two-axis guide with detail, playback,
  casting, profile selection, and saved-programme views.
- Sessions, preferences, saved items, and encrypted setup data live in SQLite.
  The admin key stays on the backend.

## Network and security notes

Emby Guide is designed for a trusted household network. The profile picker is
visible to anyone who can reach the app, and the app can control active Emby
devices. Before exposing it to the internet, complete first-run setup and put
it behind HTTPS plus an authentication layer. See [SECURITY.md](SECURITY.md).

The client is the only service published by Compose. It serves the web app and
proxies `/api` to the private backend service, so you do not need a separate
public API hostname.

## Project commands

- `npm run dev` — run the backend and Vite development server.
- `npm run build` — build the client and server.
- `npm run check -w client` — type-check the Svelte client.
- `npm test` — run the backend test suite.

## License

[MIT](LICENSE)
