# Halo: maps come when they are needed, with a progress bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the web build, a level whose map is not in the storage is downloaded when it is chosen (the menu waits, with a progress bar and a Cancel), the next campaign level's map is fetched in the background while a level is played, and every download the page makes shows percent, MB done of MB total, speed and time left.

**Architecture:** The page measures a download (`map-download-meter.js`) and writes one details line for every bar. The engine's level start (`main_change_map_name`, `main_setup_connection`) asks one port function, `map_page_download_level_start`, which reuses stage 2's request to the page and answers start, wait or back; waiting holds the menu and asks again each frame. After a campaign level has loaded, `map_page_download_prefetch_next` asks the page for the next level's map and forgets it; the level start reads the answer later. The player's Cancel is a new state of the request.

**Tech Stack:** Browser modules and `node:test`; C in `port/web/src` and `port/linux/game` and marked call sites in `source/main/main.c`; the engine harness; `wasm/shell-check.mjs` on the real engine.

**Spec:** `wasm/docs/superpowers/specs/2026-12-19-halo-map-on-demand-design.md`. **Starts from** the level-start change (`2026-12-19-halo-map-download-level-start.md`: `map_page_download_level_missing`, `map_page_download_say`, the two call sites and their harness tests), which must be in the tree.

## Global Constraints

- **Owner's approval first** for the OpenCE-owned files (`source/main/main.c`, `port/linux/game`, `port/linux/src/port_config.c`, `port/web/src`): the owner approved the design; no task starts before the owner says to run this plan.
- The level-start change (still uncommitted) goes in first, so that each task's commit holds its own change; Task 5 rewrites its function, test files and call sites.
- Whole maps only: no chunks, no ranges inside a map. The checks of a download stay as they are (chunk hashes, header, rename when whole, the sign last).
- The game thread never waits for the network: waiting is the menu held and the level start asked again each frame.
- Web build only: every new engine function answers "start now" or does nothing in other builds. `HALO_PORT_NETWORK_VERSION` stays.
- `source/` changes few, each marked `port:`, C89 (declarations first). The background fetch has a setting (`network.map_prefetch`, on by default), documented in the settings table of `port/linux/README.md`.
- No local paths, folder names, account names or hardware in committed text; the project's rules in `AGENTS.md`. The pull request shows the bar before and after (a picture).
- Tests stay green after every task: `node --test "wasm/test/*.test.mjs"` (197 pass in a clean checkout), `node --test "port/web/tests/*.test.js"` (87), the engine harness, and the whole browser check (26 cases now). A commit is made only when the owner says so, by path, as Emupedia-Bot, with the Co-Authored-By line.

## Review Focus

- **A map that is there** (every level of a player who has the maps): start now, nothing asked, nothing held. Tasks 5 and 6.
- **Cancel:** during a wait it returns to the menu with no message and the menu is let go; a cancelled background fetch is forgotten and the level start asks again. Tasks 3, 4 and 5.
- **The menu is always let go, and a level named at start-up is not lost:** start, back, cancel, failure and decline each release `ui_widgets_inhibit_processing`; no path leaves the menu dead; a `?map=` level whose map is coming is begun once the menu is up (the menu's own load of the last level would otherwise replace its name). Task 5.
- **A slow, stalled or resumed download** shows honest numbers: a stall shows "waiting for data", a resumed one measures from where it resumed. Task 1.
- **The next level of the last campaign level** (d40) has no next; a lobby's request for another map queues behind a background fetch and loses neither. Tasks 3 and 6.

## Task 1: The meter and the details line

**Files:**
- Create: `wasm/web/map-download-meter.js`, `wasm/test/map-download-meter.test.mjs`
- Modify: `wasm/web/map-download-view.js`, `wasm/test/map-download-view.test.mjs`

**Interfaces:**
- Consumes: `formatSize(bytes)` of `map-download-view.js` (whole MB: "66 of 174 MB").
- Produces: `createMeter({ now = () => performance.now(), windowMs = 5000, stallMs = 3000 }) -> { add(done, total), read(), reset() }`; `read()` answers `{ done, total, percent, speed, eta, state }` with `state` one of `'calculating'` (less than 1000 ms of samples), `'running'`, `'stalled'` (no increase for `stallMs`) or `'done'`; `speed` is bytes a second over the samples of the last `windowMs`, `eta` the seconds left (null unless running). In `map-download-view.js`: `formatSpeed(bytesPerSecond)` ("4.2 MB/s", "850 KB/s"), `formatDuration(seconds)` ("26 s", "2 min 10 s", "1 h 5 min") and `detailsText(reading, { file, index, count, ahead })` -> `Downloading a10.map (2 of 3)   38%   66 of 174 MB   4.2 MB/s   26 s left`; "calculating..." replaces speed and time while calculating, "waiting for data..." when stalled, `Next level: a30.map` replaces `Downloading` when `ahead` is true, and `(i of n)` appears only when `count > 1`.

- [x] **Step 1: Write the failing tests** with a fake clock. Meter: steady 1 MB each 250 ms reads 4 MB/s and a time left that is remaining over that; fewer than 1000 ms of samples is `calculating` with no speed; a window forgets old samples (a fast start then a slow stretch reads the slow speed); no increase for 3000 ms is `stalled` and speed falls to 0, then increases again and it runs; a first sample at a resumed offset (8 of 23 MB) measures from there, not from zero; `done == total` is `done`; `reset()` starts again. View: the three formatters at their edges (999 KB, 1.0 MB, 59 s, 60 s, 3600 s) and `detailsText` for each state, with and without `count` and `ahead`.
- [x] **Step 2: Run** `node --test wasm/test/map-download-meter.test.mjs wasm/test/map-download-view.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the meter and the formatters (the window is a short array of `[time, done]`).
- [x] **Step 4: Run** the two files, then the whole suite. Expected: PASS, 197 plus the new tests.
- [ ] **Step 5: Commit** (when the owner says so): the four files; subject "Halo: a download's speed and time left are measured".

## Task 2: Progress often enough for a bar

**Files:**
- Modify: `wasm/web/map-download-core.js`, `wasm/test/map-download-core.test.mjs`

**Interfaces:**
- Consumes: `downloadMap`'s read loop (it calls `onBytes(done)` once for each verified chunk).
- Produces: `downloadMap({ ..., onReceived = () => {} })` calls `onReceived(done + pending)` as pieces come, at most every 250 ms and once at the end of each chunk; `downloadMaps`' `onProgress` gets `done`, `doneAll` with those received bytes (a bar that moves) and keeps `index`, `count`, `total`, `totalAll`. `onBytes` and what a resume starts from are unchanged.

- [x] **Step 1: Write the failing tests** (a fake fetch that gives a chunk in many small pieces, and a fake clock for the 250 ms): the received count rises between two verified chunks and never decreases; at most one call each 250 ms (and one at a chunk's end); a resumed download's first report is the verified prefix; a bad chunk fetched again does not report a count below what was reported.
- [x] **Step 2: Run** the file. Expected: FAIL.
- [x] **Step 3: Implement** `onReceived` in the read loop (a timestamp of the last call; the count of bytes of the chunk so far is `filled`), and pass it through `downloadMaps`.
- [x] **Step 4: Run** the file and the suite. Expected: PASS; the worker's progress messages are the same shape.
- [ ] **Step 5: Commit** (when the owner says so): `wasm/web/map-download-core.js wasm/test/map-download-core.test.mjs`; subject "Halo: a download reports its progress as the bytes come".

## Task 3: The panel, Cancel, and the details line in both places

**Files:**
- Modify: `wasm/web/map-download-game.js`, `wasm/web/map-download.js`, `wasm/web/boot.js`, `wasm/web/index.html`, `wasm/web/style.css`, `wasm/web/shell-config.js` (nothing new if the strip keeps its id), `wasm/test/map-download-game.test.mjs`, `wasm/test/map-download.test.mjs`, `wasm/test/page.test.mjs`

**Interfaces:**
- Consumes: Task 1's meter and `detailsText`; Task 2's finer `progress` messages (`doneAll`, `totalAll`).
- Produces: `gameMapDownload({ ..., panel })` with `panel.show({ details, fraction })`, `panel.hide()` and `panel.onCancel(fn)` in place of `show(text)`; `request(name, report, { ahead = false })` (the third word is new: the engine asked for the map ahead, and the details line says `Next level: ...`) and `cancel()`, which stops the worker (the grace of stage 1) and reports `'cancelled'` for the map in flight only (a queued map still runs). `#map-progress` is `role="progressbar"` with `aria-valuenow`, a fill element, the details line and a Cancel button (the panel takes clicks only on that button); the launcher's `#download-progress` shows the same details line from the same meter.

- [x] **Step 1: Write the failing tests.** Game module: a progress message gives `panel.show` with the details line and the fraction of `doneAll / totalAll`; the meter is reset for each map of the queue; `cancel()` during a download ends the worker, releases the lock, reports `cancelled` once and the next queued map still runs; a download that ends hides the panel; a request for another map while one downloads queues behind it and both finish, and a second request for the same map joins the first (one worker); an `ahead` request shows `Next level: ...`. Launcher: its progress line is the details text. `page.test.mjs`: the panel's elements and ids, `role="progressbar"`, the Cancel button inside it, and that no rule for them leaves `#launcher`'s style tests broken.
- [x] **Step 2: Run** the three files. Expected: FAIL.
- [x] **Step 3: Implement** them, `boot.js` giving the game module a DOM panel (`domPanel(document)`) and `map-download.js` using the meter.
- [x] **Step 4: Run** the suite. Expected: PASS. Look at the panel in the embedded browser with a forced line (a picture for the pull request).
- [ ] **Step 5: Commit** (when the owner says so): the files above; subject "Halo: the page shows a progress bar with speed and time left".

## Task 4: The player's Cancel, in the engine's request

**Files:**
- Modify: `port/web/src/web_map_download.h`, `web_map_download.c`, `web_map_download_library.js`, `port/web/tests/web_map_download_test.c`, `port/web/tests/web_map_download.test.js`, `port/web/tests/web_map_download_library.test.js`

**Interfaces:**
- Produces: `_web_map_download_cancelled = 6`; the library maps the page's `'cancelled'` to it; `web_map_download_take` clears it like `done`; `ask` for the same name after it is allowed at once (no quiet time). `int web_map_download_ask_ahead(char const *name);` (the same as `ask`, for a map that the game wants for later), both over one static `ask(name, ahead)`; `web_js_map_download(name, words, generation, ahead)` and the page's `Module.haloMapDownload(name, report, { ahead })`.

- [x] **Step 1: Write the failing tests** (the C unit's cases and the library's): `cancelled` is read as state 6 with no message; `take` clears it and an `ask` of the same name calls the page again at once; the library writes state 6 for `'cancelled'` and the header's number agrees; `ask_ahead` passes `ahead` 1 and `ask` passes 0, and the library hands the page `{ ahead: true }` only for the first.
- [x] **Step 2: Run** them (emcc as in stage 2). Expected: FAIL.
- [x] **Step 3: Implement** the state in the three files.
- [x] **Step 4: Run** the two node tests. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the six files; subject "Halo web: the player can cancel what the game asked the page for".

## Task 5: The level start waits for the page

**Files:**
- Modify: `port/linux/game/map_page_download.c`, `port/linux/game/map_page_download.h`, `source/main/main.c`, `tools/harness/tests/test_map_page_download.py`, `tools/harness/tests/map_page_download.c`, `tools/harness/tests/map_level_missing.c` and `test_map_level_missing.py` (renamed to `map_level_start.c`, `test_map_level_start.py`), `tools/harness/tests/main_level_start.c`, `test_main_level_start.py`

**Interfaces:**
- Consumes: Task 4's `cancelled`; `ui_widgets_inhibit_processing(boolean)`; `main_globals.main_menu_scenario_loaded`.
- Produces: `short map_page_download_level_start(char const *map_name);` answering `_map_page_download_level_start_now` (not the web build, not a stock name, the map is loaded or its file is there and the page is not fetching it), `_map_page_download_level_start_wait` (the page has it or has just been asked, or the file is not yet seen) or `_map_page_download_level_start_back` (declined, failed, never seen, or cancelled while waiting; the player is told at the main menu with the page's reason or the game's own message, and for a cancel with nothing). It shares one static step with `map_page_download_poll` (`map_page_download_step(name, network)`), which leaves the network game alone when `network` is FALSE; a `cancelled` answer that arrives when the last answer was not a wait is forgotten and the map is asked again. `map_page_download_level_missing` is removed (its cases move to `level_start`). A level named at start-up whose map is coming and a level begun from a level that is played (the campaign's next level) are kept by `map_page_download_keep_startup_level(name, allow_persistent_storage)` and given back once by `map_page_download_take_startup_level(name, size, &allow_persistent_storage)`, because the menu's own load of the last solo level (`main_load_last_solo_map`) replaces `soloplayer_map_name` and clears `defer_map_change`; `main_load_last_solo_map` begins that level again afterwards with `main_set_map_name` (marked `port:`), which sets `defer_map_change` and lets `main_change_map_name` take over, and puts the saved-game flag back as it was (`main_set_map_name` allows one; the next level of a campaign takes none).

- [x] **Step 1: Write the failing tests.** `test_map_level_start.py`: now when there is a file or the map is loaded, with nothing asked; wait (asked once, then again with no second ask) while asked or fetching, and **a file seen while the page still fetches is not the map**; back with the page's reason once for failed, with the game's own message for declined and for a done whose file is never seen, with nothing for cancelled during a wait, and a cancelled answer after a non-wait asks again; Custom Edition, MCC, empty names answer now; the other build answers now. `test_main_level_start.py` (functions from `main.c`): `wait` with the menu loaded holds it once (`ui_widgets_inhibit_processing(TRUE)`), does not fade, does not precache and keeps `defer_map_change`; with no menu loaded (the campaign's next level, begun from the level that was played) it goes to the menu and keeps the level and its saved-game flag, and holds nothing; the call after `now` or `back` lets it go (`FALSE`) exactly once, and a `back` after a cancel, a failure and a decline each let it go; `back` drops the change and goes to the menu; at start-up `wait` loads the menu (`want_to_be_at_main_menu`) and remembers the name, and `main_load_last_solo_map` then begins that level again (the name restored, `defer_map_change` set) exactly once; `now` at start-up starts it as before. Negative controls for each.
- [x] **Step 2: Run** the harness tests. Expected: FAIL.
- [x] **Step 3: Implement** `map_page_download_level_start`, the shared step, and the two `main.c` call sites: in `main_change_map_name`, `switch` on the answer (wait: return; back: `defer_map_change = FALSE`, `main_goto_main_menu()`, return), still before the fade starts and only while `map_change_load_timer` is 0; `static boolean held` there holds (only when `main_menu_scenario_loaded`) and lets go of the menu. In `main_setup_connection`, wait sets `want_to_be_at_main_menu` and the function remembers the name; in `main_load_last_solo_map`, after its own `defer_map_change = FALSE`, `map_page_download_startup_name()` gives the name back to `main_set_map_name`.
- [x] **Step 4: Run** all the harness tests of the module. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the files above; subject "Halo web: a level whose map is not in the storage waits for the page's download".

## Task 6: The next level in the background, and its setting

**Files:**
- Modify: `port/linux/game/map_page_download.c`, `map_page_download.h`, `source/main/main.c`, `port/linux/src/port_config.c`, `port/linux/README.md`, `port/web/README.md`
- Test: `tools/harness/tests/map_prefetch_next.c`, `tools/harness/tests/test_map_prefetch_next.py`, `tools/harness/tests/test_main_level_start.py`

**Interfaces:**
- Consumes: `short main_get_solo_level_from_name(char const *)` (not declared in a header: a local prototype in `map_page_download.c`, as `platform_log` has) and `char const *main_get_solo_level_name(short)` (`main.h`; the campaign order, levels 0 to 9, NULL after the last), `config_boolean`, Task 4's `web_map_download_ask_ahead`.
- Produces: `void map_page_download_prefetch_next(char const *level_name);` in the web build with `network.map_prefetch` on, when `level_name` is campaign level `i` and `i + 1` exists and its map is neither loaded nor in the storage, asks the page for it and ignores the answer. The setting `network.map_prefetch` (boolean, `true`, `HALO_NET_MAP_PREFETCH`, all platforms) with its comment. `main.c` calls it after a stock level has loaded, at both call sites, after `main_new_map`.

- [x] **Step 1: Write the failing tests.** The function: each campaign level asks for the one after it when that map is missing (a10 asks a30 ... d20 asks d40), d40 asks nothing, a next map that is there or loaded is not asked, the setting off asks nothing, a name that is not a campaign level (Blood Gulch, a Custom Edition name) asks nothing, and a refused ask is ignored; with `HALO_WEB` undefined nothing is called. `main.c`: the call comes after `main_new_map` at both sites and not on a start that went back to the menu. The setting is in `port_config.c` and the README table (a test that reads both, as the project's settings tests do).
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement** the function, the setting, the two calls and the two README entries.
- [x] **Step 4: Run** the harness and `tools/test_port_settings` (or the settings test the project has). Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the files above; subject "Halo web: the next campaign level's map is fetched while a level is played".

## Task 7: On the real engine, and the documents

**Files:**
- Modify: `wasm/shell-check.mjs`, `wasm/README.md`, `port/web/README.md`, the on-demand design's status line, the level-start and stage 2 specs' limits, this plan's checkboxes

- [x] **Step 1: Build and pack** (`python tools/ci_build.py web release`, then `node wasm/pack-web.mjs --site=build/web/site`). Expected: it links and packs.
- [x] **Step 2: Write the cases** (last, each with the helper of the hosted cases and an address `?map=<map>`; the maps are Blood Gulch, so that a run copies 23 MB): the menu waits and the level plays (ui.map only stored, the manifest has the map: the panel is shown with `role="progressbar"`, a details line with a percent and "of ... MB" is seen, `aria-valuenow` rises, and the level starts; the check's server is not slowed, so the speed and time words are covered by the unit tests); Cancel during the wait returns to the menu, no message, no `bloodgulch.map` in `maps/`, the panel hidden, and picking the level again downloads it and starts it; a 404 shows the page's reason at the menu; a manifest without the map gives the game's own message. Run them on an engine without Task 5 first: they fail.
- [x] **Step 3: Run** the cases and then the whole check on the hidden desktop. Expected: all pass (26 and the new ones), nothing on the screen, no focus taken, nothing left in Temp.
- [ ] **Step 4: Try the campaign by hand in the embedded browser** with a10 and a30 in the manifest (174 and 153 MB): Campaign > New Game waits at the menu with the bar, speed and time left, the level starts, and a30 comes while a10 is played (the panel says "Next level: a30.map"); end a10 (play it, or the developer console's win) and see that the menu offers a30 and starts it with no wait. Then repeat with a30 not yet whole (the link slowed with the browser's own throttle, which also shows the speed and time words): the menu waits, Cancel returns to the menu with no message. Report what was seen. Also try `?map=a10` with nothing stored: it waits at the menu and then starts (if the page's handler is not yet attached at start-up, the answer is "declined" and the game's own message shows: then the attach in `boot.js` moves earlier, and the engine stays as it is).
- [x] **Step 5: Documents.** `wasm/README.md` and `port/web/README.md`: maps come when needed, the background fetch and its setting, Cancel and the bar; the specs' limits (a level whose map is missing is fetched, not refused, when the page can). Tick this plan's boxes.
- [x] **Step 6: Run everything once:** the page and web suites, the harness tests, and the whole check. Expected: all pass; report what was skipped and why (the Linux, Windows and Android builds are CI's).
- [ ] **Step 7: Commit** (when the owner says so): the files above; subject "Halo web: maps come when they are needed, with a progress bar".

## Rulings in this plan

1. **One step for the lobby and the level start** (`map_page_download_step`), with a flag for the network game, so that the two cannot drift; stage 2's `poll` keeps its answers and its tests.
2. **Cancel is silent while the menu waits, and forgotten when it was a background fetch**: a player who cancelled a fetch they never saw as a wait is not turned back to the menu at the change of level; the map is asked for again then.
3. **The panel shows Cancel for every download the page makes for the game**, the background one too, because the player may not want the data; the engine does not need to tell the page which one it is.
4. **Start-up waits through the menu, and the name is kept**: `main_setup_connection` runs once, and the menu's load of the last solo level replaces the name, so a start-up map that is coming is remembered by `map_page_download_startup_name` and begun again after that load (one `port:` call in `main_load_last_solo_map`). If it proves too invasive, the fallback is to ask the page at start-up and leave the player to pick the level at the menu, which then waits as any other.
5. **The browser check does not slow the link**: speed and time left are covered by the meter's tests and by hand, not by a throttled server.
6. **A level the player picks waits behind a background fetch that is in flight** (the page's queue is in the order asked, as the design says); Cancel on the panel ends the one in flight and the queue goes on. The partial file of a cancelled fetch is kept, so a later ask resumes it. A better rule, which the design does not have: a level the player picks pushes a background fetch aside at once. It costs one more flag in the page's queue; say if wanted.
7. **A level change from a level that is played** (the campaign's next level: `ui_set_next_level` calls `main_set_map_name`, so no menu is up) goes to the menu and is begun again there, as a level named at start-up is, with the saved-game flag it had (the next level takes none). The first version waited with no menu and left the finished level running; the review found it, and the browser-check cases do not reach it (a10 is not played to its end): the harness tests of `main_change_map_name` and `main_load_last_solo_map` and the hand try of Task 7 do.
