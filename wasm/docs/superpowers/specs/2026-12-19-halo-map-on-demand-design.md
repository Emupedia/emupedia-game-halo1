# Halo in EmuShell: maps come when they are needed, with a progress bar: design

Date: 2026-12-19. Status: approved; built as `plans/2026-12-19-halo-map-on-demand.md` says (not committed). Follows `2026-12-19-halo-map-download-design.md` (stage 1, the launcher's list; stage 2, a lobby or a join asks the page) and `2026-12-19-halo-map-download-level-start.md` (a level whose map is missing says so). Repository: this one. It changes the web build's engine (OpenCE's `source/main/main.c` and `port/linux/game`, `port/web/src`) and the page (`wasm/web/`).

## Why

Upstream OpenCE copies the whole disc (1.86 GB) into the browser before anything plays. The owner wants the maps to come while the player plays, and a visible, trustworthy progress display. The measured reading of a level (stage 1's spec) shows that parts of a map cannot be fetched on their own (the game unpacks a whole map before it reads it), and the owner has settled that **a whole map is the unit**: no chunks, no ranges inside a map.

So "streaming" here means: a map is fetched at the moment a level needs it, and, while a campaign level is played, the next level's map is fetched in the background, so that a player pays for the levels they reach and not for the ones they never open.

## Goals, non-goals, anti-goals

Goals
- Choosing a level whose map is not in the storage (the menu's Campaign, `?map=`, the next level) starts that map's download; the menu stays up and the level starts when the map is whole.
- While a campaign level is played, the next level's map is fetched in the background.
- A progress bar with **percent, MB done of MB total, speed and time left**, for every download the page makes (the launcher's, a lobby's, a level's, the background one), and a way to cancel a download that the player is waiting for.

Non-goals: chunks or ranges inside a map; multiplayer prefetch (a lobby asks at the pick, as now); Custom Edition and MCC maps; fetching every map in advance.

Anti-goals
- A download the player cannot see or stop: every one shows the bar, and the one that holds the menu has Cancel.
- The game thread waiting for the network: while a map comes the frames go on (the menu is held, not the thread).
- A failure that ends in the damaged disc error and its loop: a decline, a failure and a cancel all end at the menu.

## Constraints

Whole maps, checked as now (chunk hashes, header, rename when whole, the sign last). One download at a time, in the order asked (stage 2's queue). Nothing is sent between machines (`HALO_PORT_NETWORK_VERSION` stays). Web build only; other builds keep the original error. A setting for the background fetch (AGENTS.md: a departure from stock behaviour is a setting), on by default because the owner asked for it. `source/` changes stay few, marked `port:`.

## Approaches considered

1. **Chunks of a map, fetched as the game reads it.** Rejected by the owner: a whole map is fine, and it needs a new hosting format and a change to the engine's file reads.
2. **Whole map when the level is chosen, and the next level in the background** (chosen). Reuses stage 2's request and the level-start message; the level start asks the page, and waits at the menu when the map is coming.
3. **Whole map when the level is chosen only.** Simpler, but every campaign level change waits for 77 to 187 MB.

## Design

**The level start (engine).** `main_change_map_name` and `main_setup_connection` ask one port function, `map_page_download_level_start(name)`, which answers *start now* (the file is there or loaded, not the web build, or a name that is not a stock map's), *wait* (the page has it, or has just been asked: asked once, by stage 2's `map_page_download_poll`) or *refused* (the page declined or failed, or the file was never seen: the game's own message, or the page's reason, queued for the main menu, and no network game is touched). *Wait* leaves `defer_map_change` set and returns before the fade, with menu input held (`ui_widgets_inhibit_processing`) until the map is whole, and the check runs again each frame; *refused* goes back to the menu as the level-start message does now. A cancel by the player is a fourth page state (`cancelled`) that returns to the menu with no message.

**The background fetch (engine).** After a stock campaign level has loaded (both call sites), `map_page_download_prefetch_next(name)` finds the next level in the game's own campaign order (`scenario_paths` of `main.c`: a10, a30, a50, b30, b40, c10, c20, c40, d20, d40) and, when its map is missing and the setting is on, asks the page for it and forgets it: the answer is read later by the level start for that name (done: the file is there; failed or declined: the message at the change of level). The last level has no next. A request for another map, a lobby's say, replaces it in the engine's one slot; the page finishes the first.

**The page.** `map-download-game.js` gains `cancel()` (ends the worker and reports `cancelled`) and reports progress with the sizes the bar needs. A new pure module, `map-download-meter.js`, takes `(bytes done, bytes total, time)` samples and answers percent, MB done and total, speed (bytes over the last 5 s, so a stall shows as a fall) and the time left (remaining over speed; "calculating" for the first second, "stalled" after 3 s with no bytes). `map-download-view.js` writes the details line from it: `Downloading a10.map   38%   66 of 174 MB   4.2 MB/s   26 s left`, `(2 of 3)` for a queue, and `Next level: a30.map` when the engine asked for it ahead. The worker reports at least four times a second while bytes come (it reports per 4 MiB chunk now, which is a line every few seconds on a slow link).

**The bar.** The in-game strip becomes a panel: a bar (`role="progressbar"` with `aria-valuenow`), the details line and, while the menu waits for the map, a Cancel button; it takes clicks only on that button. The launcher's `#download-progress` gets the same details line. Both read the same meter.

## Testing

`node:test`: the meter (a fake clock: steady, resumed from a partial, stalled, finished, fewer than a second), the details line, the panel's state for waiting, ahead, cancelled. Engine harness (functions taken from `main.c` and `map_page_download.c`, as `test_main_level_start.py` does): start now, wait (menu held, no fade, no precache), refused, cancelled; the next level of each campaign level and none after the last; the setting off. Browser check: `?map=bloodgulch` with only `ui.map` stored waits at the menu with the bar, the details line shows all four numbers, and the level plays; a cancel returns to the menu with no message; a 404 shows the page's reason. The background fetch of a campaign map is tried by hand in the embedded browser (a10 is 174 MB).

## Risks

- **A slow link at the first level** is a visible wait (77 to 187 MB); the bar and Cancel are the answer, the background fetch hides it for every later level.
- **A background fetch that fails** surfaces at the change of level, not when it fails; the message then says so.
- **The browser's storage room**: the campaign is about 1.2 GB; the page's room check (estimate before the first byte) stands, and a refusal for room is shown when the level is chosen.

## Left to the builder

The setting's name and its place in `port_config.c` and the settings table of the README; the look of the panel; how Cancel is told to the engine (a word of the request's, as stage 2's state words are); the meter's window and the thresholds above, if a measurement on a slow link says otherwise.
