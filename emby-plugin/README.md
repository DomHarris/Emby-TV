# EmbyGuide — Emby server plugin port

C#/.NET port of the emby-guide Node server as an Emby server plugin, so public
users can install a DLL into Emby instead of self-hosting a second service.

## Layout

- `src/EmbyGuide.Core` — the pure scheduling engine (netstandard2.0, no Emby
  dependencies). Bit-exact port of `server/src/schedule/*` plus the pure
  playback logic (gate, start position, follower state machine) and WebP icon
  validation. **This project is the frozen spec surface — behavioral changes
  here must be mirrored in `server/src` or parity breaks.**
- `src/EmbyGuide.Plugin` — Emby-facing glue (netstandard2.0, references
  `MediaBrowser.Server.Core` 4.9.1.90): plugin registration, in-process library
  snapshot, REST endpoints, follower service, JSON stores in the plugin data
  folder.
- `tests/EmbyGuide.Core.Tests` — xUnit (net9.0): golden-file parity tests plus
  ports of the Vitest suites.
- `tools/golden-dump.mjs` — generates `tests/.../golden/engine.json` from the
  Node reference implementation.

## Determinism contract

Schedules must be bit-identical to the Node server for the same inputs:

- All PRNG math is 32-bit unsigned wrapping (`Prng.cs`); seed strings are part
  of the frozen spec (channel ids, `:offset`, `:{cycle}`, `movietime:{day}`,
  `movieorder:{rotation}`, `{channel}:{series}:{cycle}`, dedup
  `{day}:{movie}:{channel}`).
- Item id lists sort ordinally (UTF-16 code units), matching JS default sort.
- Emby item Guids are normalized with `ToString("N")` (32-char lowercase hex,
  the same form the HTTP API exposes) before they enter any seed.
- Durations are integer milliseconds (`max(300, round(ticks/1e7))` seconds ×
  1000), so `long` arithmetic is exact.
- The schedule epoch is `2026-01-01T00:00:00Z` (1767225600000), frozen in
  `PluginConfiguration.ScheduleEpochMs`.

## Verifying parity

```sh
# 1. Regenerate goldens from the Node reference (after changing server/src):
cd server && npm run build && cd ..
node emby-plugin/tools/golden-dump.mjs

# 2. Run the C# suite:
export PATH="$HOME/.dotnet:$PATH"
cd emby-plugin && dotnet test
```

The golden tests cover PRNG streams (bit-level doubles), shuffles, day grids
across five DST-nasty zones, fixed/variable/daily-movie/daily-filtered
schedules, movie-dedup allocations, multipart grouping, and episode picks.

## Building the plugin

```sh
tools/build-web.sh                        # web client → Resources/web.zip
dotnet build -c Release src/EmbyGuide.Plugin
```

Copy the single `EmbyGuide.Plugin.dll` from
`src/EmbyGuide.Plugin/bin/Release/netstandard2.0/` into Emby's `plugins`
folder and restart Emby. Everything is compiled into that one assembly —
Emby byte-loads plugin DLLs, so sibling dependency DLLs never resolve
(Core's sources are compiled in; the web app is an embedded zip). Catalog
distribution comes later; manual DLL drop is the supported path for now.

Install/config/migration instructions for end users live in the
[repository README](../README.md).

## Status

- [x] Phase 0/1 — solution scaffold, ABI compile check against
  MediaBrowser.Server.Core 4.9.1.90, full pure-core port, golden parity green.
- [x] Vitest suite ports (xUnit).
- [x] Plugin glue (snapshot service, REST API, follower service, JSON stores).
- [x] Live deployment on a production Emby 4.9.3 instance. Guide output is an
  exact entry-for-entry match with the Node server against a real library
  (12h and 48h windows, all channels). Curated channels/icons/orders/pin
  migrated via `tools/migrate-sqlite.mjs`.
- [x] Web client migrated to Emby-token auth (adapter in
  `client/src/lib/api/client.ts` — consumers unchanged) and embedded into the
  plugin (`Api/WebApp.cs` serves `Resources/web.zip` at `/EmbyGuide/web`).
- [x] Engine made thread-safe for Emby's concurrent request model (per-instance
  locks; outputs unchanged, goldens stay green).
- [ ] Packaging/releases and catalog submission.

Deployment notes (learned the hard way):
- Emby **byte-loads** plugin DLLs, so dependencies in sibling DLLs never
  resolve — Core's sources are compiled into the plugin (single DLL), and the
  TimeZoneConverter package was dropped (.NET 6+ resolves IANA ids natively).
- Emby 4.x public item ids are **numeric InternalId strings**, not Guids
  (user ids ARE Guid-hex). All schedule seeds/stores use the numeric form.
- Emby's service host honours `IRequiresRequest.Request` but does not
  property-inject `IHasResultFactory` — take `IHttpResultFactory` via ctor DI.
