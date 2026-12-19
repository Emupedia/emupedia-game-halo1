# Halo in EmuShell: maps downloaded when they are first played: design

Date: 2026-12-19, revised the same day for maps stored in parts. Status: for the owner's approval. Built so far: stage 1, the launcher's list and download (`wasm/web/map-download*.js`: tested without a browser, and by the browser check `--only=downloads`, which downloads two maps through the service worker and plays Blood Gulch on them). Stage 2, the game's request for a map its lobby or its join names, is built (`port/web/src/web_map_download.*`, `port/linux/game/map_page_download.*`, `wasm/web/map-download-game.js`; `2026-12-19-halo-map-download-stage-2.md` says what was done differently from the text below). The manifest that the page downloads by is not in this repository (git ignores `wasm/web/maps.json`); the tests use a made-up one.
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
- Where the maps are served from, and how the manifest is made: the page reads whatever the manifest names.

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

`{ "build": [..], "chunk": 4194304, "maps": { "<name>.map": { "bytes": n, "base": "<address>", "parts": [n, ...], "sha256": ["<hex per chunk>"] } } }`, made from the Xbox maps of a disc the owner has checked.
`parts` is there only for a map stored in parts: the length of each, 32 MiB except the last. 32 MiB is a whole number of chunks, so a chunk never straddles two parts.
It is part of the site (`pack-web.mjs` carries it, so `version.json` names it like the page's other files), so the host cannot change what is valid: it only serves bytes by name. Each map names its own `base`, the address that its files are under: absolute, or relative for the checks, which serve maps from the page's own origin.
No `maps.json` in the site: the page does not offer the download and nothing changes. The manifest also holds `loading.tga`'s bytes if the owner serves it (the importer cuts it from the disc's `default.xbe`; without it the loading light sweeps over black).

### Maps stored in parts

A map may come in parts that are joined, named `<name>.map.000`, `.001`, ...; the manifest's `parts` says so, and a map that is not in parts is whole. `wasm/test/split-maps.mjs` writes maps in that layout, with their manifest, for the browser check.
The tests use a made-up manifest (`wasm/test/fixture-manifest.mjs`: the real lengths of the maps, made-up hashes, an address of `example.test`).

### The downloader (`wasm/web/map-download.js` and a worker, as the importer is one)

- Fetches a map (its parts one after the other, when it is stored in parts) with ranges (`Range: bytes=<bytes so far>-`), `cache: 'no-store'`, writes `maps/<name>.map.partial` through a synchronous access handle, and checks each chunk against the manifest; a bad chunk is fetched again (three tries), then the download stops with a message. A request that gives no data for 30 s is ended as a network error (the time starts again at every piece that comes), and a Stop that the worker has not answered in 5 s ends the worker; what was verified stays in the partial file.
  An interrupted download resumes from the partial file's length (whole chunks only), in the part that holds that byte.
- When the partial file is as long as the manifest says: header check (`isMapHeader` of `data-guard.js`, and the build list of the importer, `MAP_BUILDS` of `xiso-worker.js`), rename to `<name>.map` (OPFS `move()`; where the browser has none, a copy and a remove; a copy that does not end, a full disk say, leaves no half file, and the partial file, which is whole and checked, stays for the next try), then **the sign last**: `maps/.complete` is rewritten with all the whole files and their total bytes.
  So `data-guard.js` needs no change: it never sees a partial file (the sign does not name it), and `ui.map` is always the first file. A partial file left behind is removed by the next download of that map. A map of the other build that the importer takes (a disc copy of the beta, `01.01.14.2342`) counts as there and is never replaced: it is the player's, and the two builds must not be mixed.
  The sign is written over the old one and then cut, so that a write that does not fit leaves the old sign; when no map is there, no sign is written (a sign that names nothing would pass for data), and a map that was cut short and could not be repaired is taken out of the sign. A Stop is seen before each map and after the checked part of a partial file, as well as after each chunk. `Content-Range` of an answer is checked when the browser can read it (the same origin, or a host that exposes it); the chunk hashes decide when it cannot.
- Asks `navigator.storage.persist()` before the first map and checks `estimate()` once, before the first byte, against what is still to be fetched (and 64 MiB over); says so in the line when there is no room.
- When the download ends, once and not after each map (the launcher would enable Play halfway), calls `refreshData()` (as `data-guard.js` does), so `canPlay()` and the launcher's line follow.
- Locks: stage 1 takes `opence-game-data` exclusively, as an import does (no game open). Stage 2 has a game open, which holds it shared, so the downloader takes a lock of its own (`opence-map-download`, exclusive among downloads) and `opence-game-data` shared; an import that wants the exclusive lock then finds it busy.

### Stage 1: the launcher (page only)

- The Game data block gets a second source beside "Choose your disc image" and "Choose a maps folder": **Download maps**, with a list of the 24 maps (name, size, "ready" or "not downloaded") and a button for the ticked ones. It is shown only when `maps.json` is in the site.
- What Play lacks (`ui.map`, and the map that `?map=` names) has a button of its own in the Ready to play panel ("Download ui.map and bloodgulch.map (37 MB)"). Play stays the launcher's: it is disabled while there is no data, and taking over its click is fragile (`joinServer` calls `play()` itself).
  While a download runs, a click on Play is stopped with the reason (the launcher enables Play whenever it looks at the data, and the click would only fail with its "Map storage is busy"), and the list follows the launcher's line about the data (Delete data takes the maps, an import brings them) without waiting for a download. After a download the page says "press Play" and does not start the game: a download lasts longer than a click's user activation, which the game's sound and pointer lock want. A server joined from the Servers panel starts as soon as `ui.map` is there; its map is stage 2's.
- **Changed later, so that the game works without asking for data:** with no `ui.map` in the storage, Play is the way to get it. The launcher's row says "Downloads on Play" in place of "Needed first", Play can be pressed, and pressing it downloads the menus (and the map of `?map=`; the separate row for what Play lacks is then not shown), with the progress and a Stop on the Ready to play screen, and ends by pressing the launcher's own Play, so the game starts by itself (a click on Play is not a gesture that has to be fresh: the sound only wants one that has happened, and the pointer lock is taken from a click on the canvas). `app.js` stays as OpenCE wrote it: the page takes the click on Play in the capture phase, ahead of the launcher's listener, and puts the row, the note and the button right whenever the launcher has written them (a `MutationObserver`; `joinServer`'s added sentence is kept). The earlier worry about `joinServer` calling `play()` itself does not arise: a joined server that finds no data sets the address and the note, and Play then downloads and joins. With `ui.map` there, Play is the launcher's again; the Download buttons never start the game.
- The page's own line (`#download-status`) says "ui.map and 2 maps (57 MB) are ready; 22 more can be downloaded". The launcher's line (`#data-status`, which `data-guard.js` reads) is left to the launcher: it says "N files of maps (...), ready." once the launcher has looked again.
- Delete data removes the maps and the cache files as it does (`app.js`), the partial files with them.

### Stage 2: in the game

- `cache_files_map_present`, for a stock map whose file cannot be opened, in the web build only: asks the page to fetch it (`web_js_map_fetch`, the mailbox pattern of `web_js_mcc_storage`; the page's `haloMapFetch` option, which `app.js` gives the game, passes it to the downloader) and answers TRUE while it is being fetched, as `mcc_share_game_downloading` does for a package.
  The change in `source/` is that one call, marked `port:`; the rest is in `port/web/src` and the page. Not a web build, or no answer: the message it gives now.
- `cache_files_give_time_to_precache` keeps the level waiting while the file is not whole; the lobby shows "Downloading <map>: 12 of 21 MB" from a progress word the page writes (the mailbox's way), and a failed download says why and lets the player pick again.
  As built: every machine of a game that is being set up, the host's own included, asks this once a second, so the host's pick is covered by the same call; the progress is a strip of the page's own (`#map-progress`), not the game's menu; a failed download, a map that the page declines (OpenCE's own page has no handler) and a file that is never seen show their reason, or the game's own "You don't have the map", at the main menu and leave the network game, as `download_fail` in `map_share.c` does, and the engine does not go on to the precache of a map that is not there (which ends in the damaged disc error); a file that the page says is whole is waited for, up to 5 s, until the storage shows it; the names say "download" (`haloMapDownload`, `web_js_map_download`), because the netcode already calls a machine that downloads a map from its host a "map fetcher"; campaign levels are not downloaded on demand (a co-op host's pick of a campaign map is asked for like any other). A level that is chosen from the menu, named by `?map=` or reached as the next level of a campaign, whose map is not in the storage, says so at the main menu and stays there (`map_page_download_level_missing`, from `main_change_map_name` and `main_setup_connection`; `2026-12-19-halo-map-download-level-start.md`), where before it ended in the damaged disc error and a black screen; the on-demand design (`2026-12-19-halo-map-on-demand-design.md`) fetches it instead (`map_page_download_level_start`, which replaced `map_page_download_level_missing`).
- A client joining a game on a map it does not have takes the same road; the game's own wait for precache is what holds the join.

## What changes outside `wasm/` (stage 2 only; the owner approved it when the plan was run)

`port/web/src/web_map_download.c`, `.h` and `web_map_download_library.js` (new, the request), the unit and the library in `tools/web_build.py`, `port/web/README.md`, `port/linux/game/map_page_download.c`, `.h` (new), `tools/harness` (the game's side with fakes) and
`source/cache/cache_files.c`, `.h` (two `port:` calls and one helper). Other builds are not affected: the new function answers FALSE where there is no page.
`port/web/site/app.js` is not changed: `boot.js` sets the handler on the game's module, so `wasm/upstream.json` stays as it is. Stage 1 changes none of these files.

## Testing

- `node:test`, no game: `split-maps.mjs` on made-up maps (a header with a build's name) with a small part size: a map that is long enough is split and the rest are whole, `parts` and the chunk hashes agree with the bytes; the downloader against a fake storage root and a fake `fetch`: a whole map; a map in parts; resuming from a partial file, also across the boundary of two stored parts; a flipped byte in a chunk is fetched again and then refused; a short map; a bad header; the sign is written last and names only whole maps; a partial file is not in the sign; the lock names; no room; `data-guard.js` on the result.
- `tools/harness`: `cache_files_map_present` with a fake fetch (present, being fetched, failed, not a web build).
- The browser check (`wasm/shell-check.mjs`, the hidden desktop, the real GPU, nothing left in Temp): the check's own server serves `maps.json` and the maps from `assets/maps` (slowly); a profile with no data presses Play with `?map=bloodgulch`, `ui.map` and the map come, the level draws frames;
  a lobby pick of another map fetches it and the level starts; a download cut in the middle resumes; with no `maps.json` the launcher is as now.
- Not covered by anything here: the live host, its CORS headers and ranges.

## Risks

- **Settled by a probe (2026-12-19), before stage 2 is built:** a small program built with the web build's flags (WasmFS on the browser's private storage, mounted as `/data`, run on a thread as the game is), in Chrome, with a page that adds files while it runs. (1) A file that the program looked for before it existed (not found) is found 34 ms after the page adds it: WasmFS does not remember a name that was not there. (2) A file that the page writes as `<name>.partial` and then renames (`move()`) to its final name is never seen part written: it appears whole, and the partial name is gone. (3) A file that the page writes under its final name is seen at once, with size 0, and a presence test passes on it: so a map is never written in place while the game runs, and the browser that has no `move()` (stage 1's copy) must not be used for it unless the engine waits for the page to say that the file is whole (the engine's "being fetched" state does: it opens nothing until then). (4) A file that the program had opened, and that the page then deleted and wrote again, longer and different, is seen new (its size and its bytes). Not tested: Firefox and Safari; Emscripten 6.0.10 (the probe used 6.0.12); a worker with synchronous access handles as the writer (the probe's page used `createWritable`); and listing a folder, because `opendir` fails in the probe's build (errno 29), as it would in the game's: the engine then falls back to the exact name, so the lookup of a map does not list the folder.
- **The host.** It needs ranges, and CORS when the maps are not on the page's origin (the page is cross-origin isolated): it must answer a Range request with 206 and send `Access-Control-Allow-Origin`.
  When the maps are on the page's own origin, `sw.js` answers every same-origin request (it passes it on with its isolation headers and keeps only what `version.json` names), so the downloader's ranged requests go through it: the browser check serves the maps from the page's own origin, and they come through it.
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
7. What Play lacks has a button of its own: Play is not intercepted (the launcher disables it without data, and `joinServer` calls `play()` itself), and nothing starts the game after a download.
8. A map may come in parts, and the downloader treats the parts as one byte range; a download in progress is `<name>.map.partial`, as the importer's join names its own.

## Left to the builder

- The names of the progress words and the request's, and how many downloads at once (one is the default).
- The look of the list, the wording, the order of the Game data block.
- How the partial file is renamed where `move()` is missing, and how many bytes a worker holds at once.
- The test of the file system's view of a file added late (the first risk), and what the lobby shows while a map arrives.
