# Halo map download, stage 2 (the game asks for a map) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A map that the game's lobby names, or that a joined game is on, and whose file is not in the browser's storage, is downloaded by the page at that moment, and the level starts when the file is whole.

**Architecture:** In the game's pregame every machine, the host's own included, asks `cache_files_give_time_to_precache` once a second whether its map is ready, and a joining client first asks `cache_files_map_present`. For a stock map whose file is missing, both now ask a small web layer (`web_map_download`) to have the page download it, and answer "not yet" until the page says the file is whole. The page does it with stage 1's worker and rules (`map-download-game.js`), and shows the progress in a strip of its own. Nothing is sent between machines that was not before.

**Tech Stack:** C in the web runtime (`port/web/src`) and in the game's port code (`port/linux/game`, one marked call site in `source/cache/cache_files.c`), an Emscripten JS library, browser modules, `node:test`, the engine harness (`tools/harness`), `wasm/shell-check.mjs` on the real engine.

**Spec:** `wasm/docs/superpowers/specs/2026-12-19-halo-map-download-design.md` (the section "Stage 2: in the game", and the probe under Risks). Stage 1 is built (`2026-12-19-halo-map-download-stage-1.md`).

## Global Constraints

- **Owner's approval first.** This stage changes OpenCE-owned files (`port/web/src`, `tools/web_build.py`, `port/linux/game`, `source/cache/cache_files.c`); the spec says the owner has not decided it. No task starts before the owner says yes.
- `source/` changes as little as possible: two calls and one small helper in `cache_files.c`, each marked `port:` in the file's style. Other files of the game are not touched.
- Only a stock map is ever asked for: a name for which `custom_edition_level_name` or `mcc_level_name` is true never is. Nothing is special-cased for one map.
- Everything is a no-op when the page cannot do it: not a web build, OpenCE's own page (it gives no handler), a site with no `maps.json`, a map that is not in it. The game then does what it does now, with its message "You don't have the map ...". `HALO_PORT_NETWORK_VERSION` stays.
- The game thread never waits for the page: the request is an asynchronous proxy call, the answer is read from words of the game's memory, as `web_mcc_storage.c` and `web_settings.c` do.
- A map file is never written in place while the game runs (the probe): the worker writes `maps/<name>.map.partial` and renames it. While the page has not said "done", a file that is visible under the final name is not the map (a browser with no `move()` copies in place).
- Locks: the game's tab already holds `opence-game-data` shared (`HaloMapStorage.startGame`), which keeps an import out; the download takes `opence-map-download` (exclusive) and nothing else.
- Style of the neighbouring files; the project's rules in `AGENTS.md` (C89 in `source/` and `port/linux`, `port:` comments, no local paths, folder names, account names or hardware in committed text). The page's pull request shows the strip before and after (a picture).
- Tests: `node --test "wasm/test/*.test.mjs"` (187 pass in a clean checkout) stays green after every task; `python -m pytest -q tools/harness` for the engine side; the real-engine check follows `wasm/README.md` (hidden desktop, real GPU, capped frame rate, muted, nothing left in Temp). A commit is made only when the owner says so, by path, as Emupedia-Bot, with the Co-Authored-By line.

## Review Focus

- **The page cannot or will not do it** (OpenCE's own page, no `maps.json`, a name that is not in it): the engine is told "declined" once and does not ask again every second; the old message shows. Tasks 1, 2, 3.
- **The host picks another map while the first comes:** the first answer arrives for a request that is no longer the current one and must change nothing; the first map still ends up on disk. Tasks 1 and 3.
- **The download fails** (a 404, a flipped chunk, no room, another tab holds the lock): the player is told why once, the game is left as map sharing leaves it, and nothing asks again each second. Tasks 2 and 3.
- **A file is visible before it is whole** (the copy where the browser has no `move()`; a partial left by an earlier try): not taken for the map while the page says "fetching". Task 2.
- **A map that is in a cache slot but whose file is gone**, and a map whose file is there: no request. Task 2.

## Task 1: The web layer: the request, the answer and the page's handler

**Files:**
- Create: `port/web/src/web_map_download.h`, `port/web/src/web_map_download.c`, `port/web/src/web_map_download_library.js`
- Modify: `tools/web_build.py` (the unit is a C-library-side one, so it joins `WEB_POSIX_SOURCES`; the library joins the two `--js-library` options and the link's implicit inputs)
- Test: `port/web/tests/web_map_download_test.c` (the unit with the page as a fake), `port/web/tests/web_map_download.test.js` (builds and runs it as `web_settings.test.js` does, skipping without emcc), `port/web/tests/web_map_download_library.test.js` (the library, as `mcc-storage-bridge.test.js` runs `web_mcc_library.js`)

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces (`web_map_download.h`):
  - `enum { _web_map_download_none, _web_map_download_asked, _web_map_download_fetching, _web_map_download_done, _web_map_download_failed, _web_map_download_declined };`
  - `int web_map_download_ask(char const *name);` answers 1 when the page is asked or already has this name, 0 when it is not asked: declined before, or a failure of this name less than `WEB_MAP_DOWNLOAD_QUIET_MS` (5000, overridable) ago. `name` is the level name as the game has it, at most 127 bytes.
  - `int web_map_download_state(char const *name, char *message, unsigned long size);` the state of the last ask when it was for `name`, else `_web_map_download_none`; with `failed`, `message` gets the page's reason.
  - `void web_map_download_take(char const *name);` the game has taken a `done` or `failed` answer: back to none (a failure stays refused for the quiet time; `declined` stays).
  - In the page (`Module.haloMapDownload(name, report)`): `report(state, message)` with `state` one of `'fetching'`, `'done'`, `'failed'`, `'declined'`. No handler, or a handler that throws, is `declined`.
  - Words: `struct { int32_t generation; int32_t state; char message[192]; }`; the library writes the message, then the state, and only when `generation` is still the request's.

- [x] **Step 1: Write the failing tests.** C (`web_map_download_test.c`, a fake `web_js_map_download(name, box, generation)` that records the call and lets the test write the answer): ask once and the call has the name and generation 1; a second ask for the same name while asked or fetching makes no call and answers 1; a different name makes a call with generation 2, and an answer written for generation 1 afterwards (as the library would refuse it) leaves the new name asked until its own answer; `done` then `take` is none, and an ask makes a new call; `failed` gives the message, `take` clears it, and an ask for the same name inside the quiet time (defined as 50 ms for the test) answers 0 and after it answers 1; `declined` is kept by `take` and an ask answers 0 until another name is asked; `state` of another name is none; a name of 128 bytes is not asked. JS (`web_map_download_library.test.js`): with a handler, `fetching` then `done` write state 2 then 3 and a message is written before its state; an answer for a generation that is no longer in word 0 writes nothing; no handler, a throwing handler and a handler that rejects write `declined` (5); an unknown state name writes nothing.
- [x] **Step 2: Run** them. Expected: FAIL, files not found.
- [x] **Step 3: Implement** `web_map_download.h` and `.c` (one request at a time: the current name, its state and generation, the message and the time of the last failure; atomic loads and stores as `web_settings.c` does) and `web_map_download_library.js` (`web_js_map_download__proxy: 'async'`; reads `Module.haloMapDownload` on the main thread). Register the three build changes in `tools/web_build.py`.
- [x] **Step 4: Run** the three tests and `python -m pytest -q tools/test_web_build.py`. Expected: PASS (the C test skips without emcc: say so in the report, and run it where emcc is).
- [ ] **Step 5: Commit** (when the owner says so): the files above; subject "Halo web: the game can ask the page to download a map".

## Task 2: The game's side: wait for the page's download

**Files:**
- Create: `port/linux/game/map_page_download.h`, `port/linux/game/map_page_download.c`
- Modify: `source/cache/cache_files.c`, `source/cache/cache_files.h`
- Test: `tools/harness/tests/map_page_download.c`, `tools/harness/tests/test_map_page_download.py`

**Interfaces:**
- Consumes: Task 1's `web_map_download_ask/state/take` (included under `HALO_WEB`, as `mcc_share.c` includes `web_mcc_storage.h`).
- Produces: `short map_page_download_poll(char const *map_name);` answers what the caller does about the map, one of `_map_page_download_no` (go on as if there were no page: not a web build, an empty name or one too long for the page, a Custom Edition or MCC name, or the file is there and the page is not fetching it), `_map_page_download_waiting` (the page has the map, asking it to when nothing is out and the file is not there, or has said done and the storage has not shown the file to the game yet, for up to `MAP_PAGE_DOWNLOAD_VISIBLE_MS`) and `_map_page_download_left` (the page failed, declined the map or was refused by the web layer, or the file was never seen: the player is told at the main menu with `display_error_text_when_main_menu_loaded`, the page's reason if there is one and the message of a game with no page ("You don't have the map ... If you have it, copy it into maps.") if not; `network_game_abort()` is called, as `download_fail` in `map_share.c` does, and the caller does not go on to the precache, which ends in the damaged disc error and a loop that never returns). The cheap tests come first, so that no other build opens a file for it. A failure or a done is taken.
- Also produces, in `cache_files.c` and `cache_files.h`: `boolean cache_files_map_file_present(char const *map_name);` (the open-and-close test of `maps/<name>.map` that `cache_files_map_present` does inline, so that both use one), which `map_page_download_poll` calls.

- [x] **Step 1: Write the failing harness test** (`test_map_page_download.py` takes `map_page_download_poll` and its `map_page_download_leave` from the source with `HALO_WEB` defined, and the web functions, `cache_files_map_file_present`, `system_milliseconds`, `custom_edition_level_name`, `mcc_level_name`, `display_error_text_when_main_menu_loaded` and `network_game_abort` as fakes that count their calls). Cases: a missing stock map asks once and answers waiting, then waiting again with no second ask; **a file that is visible while the state is fetching still answers waiting**; done with the file there answers no, once, and takes it; done with no file to be seen waits, and goes on when it is seen, or leaves after `MAP_PAGE_DOWNLOAD_VISIBLE_MS`; `failed` leaves once with the reason and takes it, and a look inside the quiet time leaves again; `declined` leaves with the game's own message and asks nothing; a request that the web layer refuses leaves; a Custom Edition name, an MCC name, an empty name and one too long for the page never ask and answer no; with `HALO_WEB` undefined the answer is no and nothing is called. Negative controls (`mutated`): the file taken as the map while fetching, a declined map or a failure that goes on to the precache, no abort, a failure not taken, a file waited for for ever or not at all, a refusal that goes on, a Custom Edition map asked for.
- [x] **Step 2: Run** `python -m pytest -q tools/harness/tests/test_map_page_download.py`. Expected: FAIL.
- [x] **Step 3: Implement** `map_page_download.c/.h`, then the two `port:` call sites in `cache_files.c`, each with the comment style of its neighbours (`mcc_share_game_downloading`): in `cache_files_map_present`, in the stock-map branch where the file cannot be opened, waiting answers TRUE and left answers FALSE, before the message is made; in `cache_files_give_time_to_precache`, after the `map_share_downloading` test, `if (!cache_files_precache_map_loaded(map_name) && map_page_download_poll(map_name) != _map_page_download_no) return FALSE;`. Make `cache_files_map_present` use `cache_files_map_file_present` for its own test. Include the header with a note naming its file.
- [x] **Step 4: Run** the harness (`python -m pytest -q tools/harness`). Expected: PASS, nothing else changed. (`cache_files_map_present` and `cache_files_give_time_to_precache` have too many dependencies for the harness: it runs the new function, and the two call sites are read in review and run in Task 5.) The Linux, Windows and Android builds compile `port/linux/game` and `source/`: they are built by CI on each push (only the web build is run here, in Task 5); say so in the report.
- [ ] **Step 5: Commit** (when the owner says so): `port/linux/game/map_page_download.* source/cache/cache_files.c source/cache/cache_files.h tools/harness/tests/map_page_download.c tools/harness/tests/test_map_page_download.py`; subject "Halo: a game on a map this machine lacks waits for the page's download".

## Task 3: The page's download for the game

**Files:**
- Create: `wasm/web/map-download-game.js`
- Test: `wasm/test/map-download-game.test.mjs`

**Interfaces:**
- Consumes: `parseManifest`, `mapForQuery` of `map-manifest.js`; `progressText`, `messageFor` of `map-download-view.js`; the worker's messages (`{type:'download', manifest, manifestUrl, names}` in; `progress`, `done` and `error` out) of `map-download-worker.js`.
- Produces: `gameMapDownload({ loadManifest, manifestUrl, lock, startWorker, show = () => {}, log })` answering `{ request(levelName, report) }`: `loadManifest()` answers the value of `maps.json` or null (read once, on the first request); `lock()` answers a release function and rejects with a message containing "busy" when another tab holds the lock; `show(text)` is given the progress line, and `''` at the end; `report(state, message)` as in Task 1.

- [x] **Step 1: Write the failing tests** (fakes for the worker, the lock and the manifest, as `map-download.test.mjs` has them). (1) A level name of the manifest (`levels\test\ratrace\ratrace`) takes the lock, starts a worker that is sent that one map and the manifest's address, `report('fetching')` goes first, a progress message gives `show('Downloading ratrace.map: 12 of 23 MB')`, `done` gives `report('done')` and `show('')`, and the lock is released and the worker ended. (2) No manifest, a manifest that does not parse, a name that is not in it, `custom_maps\x` and an empty name give `report('declined')` with no lock and no worker. (3) A worker `error` of kind `network`, `bytes`, `room` or `header` gives `report('failed', messageFor(...))`; the lock is released and the worker ended. (4) A lock that another tab holds gives `failed` with the sentence for `busy`, and starts no worker. (5) Two requests for different maps run one after the other, in order; the second's `fetching` is not reported before the first has ended. (6) The same map asked twice while it is out is downloaded once and both reports are told. (7) The manifest is read once for many requests, and a request that came while it was being read waits for it.
- [x] **Step 2: Run** `node --test wasm/test/map-download-game.test.mjs`. Expected: FAIL, module not found.
- [x] **Step 3: Implement** `gameMapDownload`: a queue of one worker at a time; the same name joins the entry that is out. No `refreshData()` call (the launcher is not shown) and no Stop (nothing in the game's UI can press it; leaving the page ends the worker).
- [x] **Step 4: Run** the file, then `node --test "wasm/test/*.test.mjs"`. Expected: PASS, 187 plus the new tests.
- [ ] **Step 5: Commit** (when the owner says so): `wasm/web/map-download-game.js wasm/test/map-download-game.test.mjs`; subject "Halo: the page downloads a map for the game that asks for it".

## Task 4: The page: the strip and the handler on the game's module

**Files:**
- Modify: `wasm/web/boot.js`, `wasm/web/index.html`, `wasm/web/style.css`, `wasm/web/shell-config.js`
- Test: `wasm/test/page.test.mjs`, `wasm/test/shell-config.test.mjs`

**Interfaces:**
- Consumes: Task 3's `gameMapDownload`; `HaloMapStorage.lock(name)`.
- Produces: `#map-progress` (`role="status"`, hidden until there is a line to show), listed in `LAYERS` of `shell-config.js` so that the shell's fullscreen carries it with the touch controls and the invite link; `Module.haloMapDownload = (name, report) => fetcher.request(name, report)`, set where `boot.js` already keeps the game's module (`HaloNet.attach`), only when the page has `maps.json` support (`window.HaloMapStorage?.lock`).

- [x] **Step 1: Write the failing tests.** `page.test.mjs`: the element exists once, with `role="status"` and `hidden`; no new `<script>` tag (the module is imported by `boot.js`); `boot.js` assigns `haloMapDownload` on the module it is given. `shell-config.test.mjs`: `moveLayers` moves `map-download-game` into the frame with the others and tells its id.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement** the four edits. `show(text)` sets the strip's text and `hidden`. The strip is small, near the bottom, readable over a frame of the game, and does not take clicks (`pointer-events: none`). Everything is in its own `try` as the stage 1 block is, so a failure is logged and leaves the page as it is. `loadManifest` and `manifestUrl` are the ones stage 1's block uses.
- [x] **Step 4: Run** `node --test "wasm/test/*.test.mjs"`. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the four files and the two tests; subject "Halo: the page shows a download that the game asked for".

## Task 5: On the real engine, and the documents

**Files:**
- Modify: `wasm/shell-check.mjs`, `wasm/README.md`, `port/web/README.md`, the spec's status line and its Stage 2 text (what was built), this plan's checkboxes

- [x] **Step 1: Build the engine** as `port/web/README.md` says for the web build (`python tools/ci_build.py web release`), then pack it: `node wasm/pack-web.mjs --site=build/web/site`. Expected: the build links (a mismatch in the new function's type fails the link), the pack succeeds, and `app.js` has not changed (`upstream.json` needs no re-record).
- [x] **Step 2: Write the case** in `shell-check.mjs`, last, after the stage 1 case: "downloads a map that a hosted game names, while the game runs". A profile that holds only `ui.map` (made through the stage 1 download); the check's own server serves `maps.json` and the maps slowly; the page is loaded with `&set=HALO_NETWORK_TEST=host:bloodgulch` (as the pause case does). Check, in order: the strip shows "Downloading bloodgulch.map"; no `bloodgulch.map` is seen in `maps/` before it is whole, and no `.partial` is left after; the game's log says it is hosting and the frame count rises (the level started on the downloaded file); `maps/.complete` names both files; a second load downloads nothing. As built, four cases: the game downloads the maps that a hosted game names (the test game starts on Carousel, the game's first map, and changes to Blood Gulch, so the manifest names both); a partial file of 8 MiB is finished (the strip's first line for the map is at 8 MB or more, and the digest is the source's); a manifest without the maps makes the game say "You don't have the map ..." in the log and leave, with no strip and no damaged disc error; and a manifest whose files are not there (404) makes it say why and leave. A client joining a game is not covered by a case here (it needs two copies of the game).
- [x] **Step 3: Run** `node wasm/shell-check.mjs --only=downloads` (both stage 1's case and this one) on the hidden desktop. Expected: both pass, and the run's last line reports no window on the screen, no focus taken and nothing left in Temp. If the engine never sees the file (the page's synchronous writer was not covered by the probe), stop and report it: the fix is in how the worker renames, not in a longer wait. If the handler is never reached, the module the page holds is not the one the library reads: give the library a fallback to a global that the page sets, and note it in the Rulings.
- [x] **Step 4: Documents.** `wasm/README.md`: the Layout table (`map-download-game.js`) and a paragraph in Notes (what the game asks for, when the page says no, that a failure leaves the game as map sharing does, that campaign maps are not covered). `port/web/README.md`: the handler `haloMapDownload`, the three state words and that OpenCE's own page gives none. The spec: the status line says stage 2 is built, and its stage 2 text names what was done differently (the Rulings below). Tick this plan's boxes.
- [x] **Step 5: Run everything once:** `node --test "wasm/test/*.test.mjs"`, `python -m pytest -q tools/harness tools/test_web_build.py`, `node --test "port/web/tests/*.test.js"`, then the whole browser check (`node wasm/shell-check.mjs`). Expected: all pass; report any test that was skipped and why.
- [ ] **Step 6: Commit** (when the owner says so): `wasm/shell-check.mjs wasm/README.md port/web/README.md` and the spec and plan; subject "Halo: the browser check downloads a map for a hosted game, and the documents say how".

## Rulings in this plan (they differ from the spec's words)

1. **Names say "download", not "fetch".** NETCODE.md already calls a machine that downloads a map from its host a "map fetcher" (`network_game_server_hold_map_fetcher_players`). `web_map_download`, `haloMapDownload` and `map_page_download` avoid the clash.
2. **The handler is set by the page on the game's module, not by `app.js`.** `boot.js` already holds the module at `HaloNet.attach`. OpenCE's `app.js` and `wasm/upstream.json` stay as they are. Cost if wrong: Task 5 step 3 finds the module is not the one the library reads, and the library reads a page global instead.
3. **The progress is drawn by the page, not by the lobby.** The game's menu code is not touched; the engine only needs the state. Cost: the text is over the game, not in its menu.
4. **The game's own wait is the hold.** Both calls sit where every machine, the host's own included, already asks whether its map is ready; the host waits for the slowest machine as it does for a slow precache. A client with a slow connection holds the start for as long as its download takes; joining in progress, as a Custom Edition download does, is a larger change and is not here.
5. **A failure leaves the game, as map sharing does** (`download_fail`): the reason shows at the main menu. A host that fails to get the map it picked leaves its lobby. Cost if wrong: one more click for a host; the alternative leaves a lobby on a map nobody can load.
6. **Only the lobby and joins are covered.** A campaign level that is chosen from the menu, or reached at the end of another, goes through `game_precache_new_map` with a blocking copy and still gives the damaged-disc error when its file is missing. The launcher's list is the way to those maps; waiting for them in the game needs a loading screen that waits for the page, which is its own design.
7. **Only `opence-map-download` is taken**, not `opence-game-data` shared as well: the game's tab holds it already.
8. **The strip is `#map-progress`, not `#map-download-game`.** `page.test.mjs` keeps every style rule with "download" in its selector under `#launcher`, so that nothing of the launcher reaches the game bar; the strip is the game's and is named so that it does not look like one of those.
9. **A map that the page cannot give leaves the game, in the same call (found by the review).** The first version answered FALSE for a failure, a decline and a file that was not seen yet, and `cache_files_give_time_to_precache` then went on to `cache_files_precache_map_begin`, which fails for a missing file and ends in `display_error_damaged_media` and a loop that never returns (`network_game_abort` only sets a flag that is acted on a frame later). A client that joined a game on a stock map that OpenCE's own page (no handler) could not download was also no longer refused cleanly. The look is now `map_page_download_poll`, which answers no, waiting or left; a decline, a failure and a file that is never seen all tell the player (the page's reason, or the game's own "You don't have the map ... copy it into maps") and leave the network game, and a file that the page says is whole is waited for, for up to 5 s, until the storage shows it. Cost: a host that picks a map that the page cannot download now leaves its lobby with that message, where it got the damaged disc error and a loop before.
10. **The failure sentences for the game say "pick the map again"**, not "press Download again" (`messageFor(error, true)`): the player reads them at the game's main menu.
