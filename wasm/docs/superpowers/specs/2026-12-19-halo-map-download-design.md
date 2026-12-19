# Halo in EmuShell: maps downloaded when they are first played: design

Date: 2026-12-19. Status: for the owner's approval; nothing of it is built.
Follows `2026-12-13-halo-step-2-setting-mailbox-design.md`. Repository: this one. Stage 1 changes only the page (`wasm/web/`); stage 2 also changes the engine's web build and one function of `source/` (listed below).

## Why

The page takes the game's data from one place: the player's own disc image or maps folder, copied once into the browser's storage (24 maps, 1.86 GB). A player who only wants one level has to own and find that disc first.
The owner asked whether Halo has to load all its data first or can fetch what a level needs. A measurement of the packed page in Chrome answered it (below): one whole map is needed before its level starts, and no more than that.
The maps can therefore be fetched one at a time, the first time they are played.

## What was measured (2026-12-19, the packed page, real GPU, 30 frames a second, idle after the player spawned, 45 to 60 s)

- **How a map is read.** The Xbox maps are kept zlib-compressed (`maps/<name>.map`: 20 to 24 MB for a multiplayer map, 77 to 187 MB for a campaign map, 13.5 MB for `ui.map`; the header's length is the length after inflating).
  Starting a level inflates the whole file, in order, in 128 KB reads, into one of six cache files in the browser's storage (`save/z/cache000.map` to `cache005.map`: two of 278 MB for the campaign, one of 35 MB, three of 47 MB; `cache_copy_begin`, `source/cache/cache_files_decompress_windows.c`).
  A map that is already in a cache file is not copied again; the compressed file then only gets a 2 KB header read. The level reads the cache file in small random reads (median 64 to 88 KB, at most 256 KB).
- **How much of it.** Blood Gulch (cache hit): 16.7 of 47 MB (36%) in 194 reads, 15 MB in the first 2 s. Prisoner (cache miss): the compressed file 100% in 165 sequential reads in 0.6 s, then 18.3 of 47 MB (39%) in 180 reads. a10 (campaign, cache hit): 50.7 of 278 MB (18%) in 422 reads, 36 MB by 5 s and 50 MB by 60 s, still growing.
- **Not measured.** How long a campaign map's first inflate takes; whether a level can start before the copy into its cache file ends; play beyond the spawn (these numbers are lower bounds).

So the unit is a whole compressed map. Byte ranges inside a map do not pay: the inflate pass reads all of it, and serving ranges of the inflated copy would mean serving files two to six times larger and stalling the game thread on the network.
A multiplayer game then costs about 35 to 40 MB the first time (`ui.map` plus the map) instead of 1.86 GB.

## What is there now (read on 2026-12-19)

- The launcher (OpenCE's `app.js`) copies the disc's maps with `xiso-worker.js` into `maps/` of the origin's private storage and writes `maps/.complete` last (`{"files":[...],"bytes":n}`). `refreshData()` takes the data as ready when that file is there; Play needs it (`canPlay()`).
  `wasm/web/data-guard.js` looks at the sign again when the launcher says ready: every named file is there, together as long as the sign says, each map begins like an Xbox map, and `ui.map` is among them.
- The importer and the game share a lock (`HaloMapStorage`, `map-import-storage.js`): an import takes `opence-game-data` exclusively and only if it is free; the game takes it shared for as long as it runs. Nothing copies while a game is open.
- The game lists 13 stock multiplayer maps in the lobby whether their files are there or not (`multiplayer_levels[13]`, `source/interface/ui_widget_event_handler_functions.c`).
  `cache_files_map_present` (`source/cache/cache_files.c`) tests only that `maps/<name>.map` can be opened, and otherwise says "You don't have the map ...". A client joining a game runs the same test (`network_client_manager.c`).
- The engine already knows "missing, being fetched, present" for Custom Edition maps (`map_share_download_begin`) and for MCC packages (`mcc_share_game_downloading`), which `cache_files_map_present` takes as present while they come. On the web the engine asks the page for storage work through an
  asynchronous import with a mailbox (`web_js_mcc_storage`, `port/web/src/web_mcc_library.js`, the page's `haloMccStorage` option); the page owns the Web Locks, the quota and the journals.
- The service worker `sw.js` leaves cross-origin requests alone and answers same-origin ones itself. The page is cross-origin isolated.
- Today a player with no data sees "choose your disc image"; `?map=<name>` writes `init.txt` and starts that level.

## Goals, non-goals, anti-goals

Goals
- A player with no disc can press Play and get `ui.map` and, when the address names one (`?map=`), that map: about 36 MB for a multiplayer map.
- Stage 1, the launcher: a list of the maps with their sizes, from which the player downloads the ones they want; the data line says what is there.
- Stage 2, the game: a map the lobby offers or a game joined names, whose file is not there, is fetched at that moment, with its progress in the lobby; the level starts when it is whole.
- Every map is checked against a checksum the site carries, and its header the way the importer checks it; nothing half written can be taken for a map.
- With no map source configured, the page is as it is now.

Non-goals (this design)
- Fetching ranges inside a map, or the cache files (they stay local and are made as now).
- Campaign prefetch (fetching level N+1 while N plays): a follow-up; it is a download the player did not press, so it needs the owner's decision on its own.
- Custom Edition and MCC maps, mods: their own sharing is unchanged.
- Where the maps are served from. The page reads a source the owner gives it.

Anti-goals
- Any change for a player who brings a disc image: that path, its sign and its checks stay as they are.
- A map source that can change what the page trusts: checksums come with the site, never from the host.
- A download that the player did not ask for or cannot see, or that fills the browser's storage unasked.
- A game thread that waits for the network or for the page: the engine asks and polls, as it does for MCC.
- Anything that changes what machines send each other: `HALO_PORT_NETWORK_VERSION` stays.

## Approaches considered

1. **Page only, before Play** (stage 1). No engine change. But players choose maps inside the game's menus, which the launcher cannot see: the other 12 lobby maps stay refused until the player goes back to the launcher.
2. **Engine and page, at the moment of need** (stages 1 and 2). The lobby behaves as for a Custom Edition map. One new engine-to-page request and one marked change in `source/`.
3. **Everything in the background after the first level.** The simplest to explain, and it gives up the saving (1.86 GB), the reason for the design.

Chosen: 2, built in two stages, because stage 1 is useful alone and stage 2 only needs its downloader. The owner has not decided this.

## Design

### The manifest (`maps.json`, a file of the site)

`{ "build": [..], "base": "<address>", "chunk": 4194304, "maps": { "<name>.map": { "bytes": n, "sha256": ["<hex per chunk>"] } } }`, made from the Xbox maps of a disc the owner has checked.
It is part of the site (`pack-web.mjs` carries it, so `version.json` names it like the page's other files), so the host cannot change what is valid: it only serves bytes by name. `base` is an absolute address or a relative one (the checks serve maps from the page's own origin).
No `maps.json` in the site: the page does not offer the download and nothing changes. The manifest also holds `loading.tga`'s bytes if the owner serves it (the importer cuts it from the disc's `default.xbe`; without it the loading light sweeps over black).

### The downloader (`wasm/web/map-download.js` and a worker, as the importer is one)

- Fetches a map with ranges (`Range: bytes=<part length>-`), `cache: 'no-store'`, writes `maps/<name>.map.part` through a synchronous access handle, and checks each chunk against the manifest; a bad chunk is fetched again (three tries), then the download stops with a message.
  An interrupted download resumes from the part file's length (whole chunks only).
- When the part is as long as the manifest says: header check (`isMapHeader` of `data-guard.js`, and the build list of the importer, `MAP_BUILDS` of `xiso-worker.js`), rename to `<name>.map` (OPFS `move()`; where the browser has none, a copy and a remove), then **the sign last**: `maps/.complete` is rewritten with all the whole files and their total bytes.
  So `data-guard.js` needs no change: it never sees a part file (the sign does not name it), and `ui.map` is always the first file. A part file left behind is removed by the next download of that map.
- Asks `navigator.storage.persist()` before the first map and checks `estimate()` against the size before each; says so in the line when there is no room.
- After the sign, calls `refreshData()` (as `data-guard.js` does), so `canPlay()` and the data line follow.
- Locks: stage 1 takes `opence-game-data` exclusively, as an import does (no game open). Stage 2 has a game open, which holds it shared, so the downloader takes a lock of its own (`opence-map-download`, exclusive among downloads) and `opence-game-data` shared; an import that wants the exclusive lock then finds it busy.

### Stage 1: the launcher (page only)

- The Game data block gets a second source beside "Choose your disc image" and "Choose a maps folder": **Download maps**, with a list of the 24 maps (name, size, "ready" or "not downloaded") and a button for the ticked ones. It is shown only when `maps.json` is in the site.
- Play with a missing `ui.map`, or a missing map named by `?map=`, downloads first (progress bar and Cancel in the Game data block's own row), then starts. The check is a capture-phase listener on Play, so `app.js` is not edited.
  A server joined from the Servers panel (`joinServer` calls `play()` itself when `canPlay()`) starts as soon as `ui.map` is there; its map is stage 2's.
- The data line reads "ui.map and 2 maps (57 MB) ready; 22 more can be downloaded" when only some are there, and "N files of maps (...), ready." as now when all are.
- Delete data removes the maps and the cache files as it does (`app.js`), the part files with them.

### Stage 2: in the game

- `cache_files_map_present`, for a stock map whose file cannot be opened, in the web build only: asks the page to fetch it (`web_js_map_fetch`, the mailbox pattern of `web_js_mcc_storage`; the page's `haloMapFetch` option, which `app.js` gives the game, passes it to the downloader) and answers TRUE while it is being fetched, as `mcc_share_game_downloading` does for a package.
  The change in `source/` is that one call, marked `port:`; the rest is in `port/web/src` and the page. Not a web build, or no answer: the message it gives now.
- `cache_files_give_time_to_precache` keeps the level waiting while the file is not whole; the lobby shows "Downloading <map>: 12 of 21 MB" from a progress word the page writes (the mailbox's way), and a failed download says why and lets the player pick again.
- A client joining a game on a map it does not have takes the same road; the game's own wait for precache is what holds the join.

## What changes outside `wasm/` (stage 2 only; the owner has not decided)

`port/web/src/web_map_fetch.c` and `web_map_library.js` (new, the request and the progress words), the export and the new file in `tools/web_build.py`, `port/web/site/app.js` (one option, `haloMapFetch`), `port/web/README.md`, `tools/harness` (the engine side with fakes) and
`source/cache/cache_files.c` (one `port:` call in `cache_files_map_present`). Other builds are not affected.
`wasm/upstream.json` names `app.js`, so the pack step stops on its new hash until it is recorded again (`--record-upstream`). Stage 1 changes none of these files.

## Testing

- `node:test`, no game: the manifest's reader on a made-up manifest; the downloader, on made-up maps (a 0x800-byte Xbox header as `isMapHeader` reads it: `daeh` at 0, 5 as a 32-bit number at 4, `toof` at 0x7FC), against a fake storage root and a fake `fetch`: a whole map; resuming from a part; a flipped byte in a chunk is fetched again and then refused; a short map; a bad header; the sign is written last and names only whole maps; a part file is not in the sign; the lock names; no room; `data-guard.js` on the result.
- `tools/harness`: `cache_files_map_present` with a fake fetch (present, being fetched, failed, not a web build).
- The browser check (`wasm/shell-check.mjs`, the hidden desktop, the real GPU, nothing left in Temp): the check's own server serves `maps.json` and the maps from `assets/maps` (slowly); a profile with no data presses Play with `?map=bloodgulch`, `ui.map` and the map come, the level draws frames;
  a lobby pick of another map fetches it and the level starts; a download cut in the middle resumes; with no `maps.json` the launcher is as now.
- Not covered by anything here: the live host, its CORS headers and ranges.

## Risks

- **First, before stage 2 is built:** a file the page adds to `maps/` while the game runs must be found by the game's own open (the game's file system mounts the private storage and may keep what it listed). If it is not found, stage 2 needs the request to come back through the game (it creates the file) or a restart of the level. A spike of one afternoon settles it.
- **The host.** It needs CORS (the page is cross-origin isolated) and ranges. A map may come in parts, which also give resume points. Where the maps are served from is the owner's.
- **Storage.** The compressed map stays next to its cache file (the engine tests that it can be opened, and probes its header); a player of all 24 maps ends with the 1.86 GB plus the cache files. Browsers' quotas differ and are not measured here.
- **Two copies of the manifest.** The checksums come from one disc's maps; a map of another build or language is refused by the header check, and the page says which build it expected.
- The game's inflate of a campaign map right after a 187 MB download may stall the first frames; not measured.

## My calls (the owner has not decided these)

1. The unit is one whole compressed map; no ranges inside maps.
2. Two stages, with stage 2 as the goal.
3. `maps.json` is in the site, so checksums are not the host's to change, and there is no query parameter that names a source.
4. The sign is rewritten after every whole map, so `data-guard.js` and `refreshData()` are used as they are.
5. Chunks of 4 MiB with a SHA-256 each: the unit of resume and of a retry.
6. No prefetch, and no download without a press or a lobby pick.
7. The stage 1 hook is a listener on Play, not an edit of OpenCE's `app.js`.

## Left to the builder

- The names of the progress words and the request's, and how many downloads at once (one is the default).
- The look of the list, the wording, the order of the Game data block.
- How the part file is renamed where `move()` is missing, and how many bytes a worker holds at once.
- The test of the file system's view of a file added late (the first risk), and what the lobby shows while a map arrives.
