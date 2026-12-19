# Halo: a level start with a missing map says so Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the web build, choosing a level whose map file is not in the browser's storage (Campaign from the menu, `?map=`, the next level of a campaign) tells the player which map is missing and keeps them at the main menu, instead of a black screen.

**Architecture:** Today a level start runs `game_precache_new_map(..., TRUE)`, which cannot find the file, ends in `display_error_damaged_media()` and a loop that never returns (a black screen). The two places in `main.c` that start a level from a chosen name (`main_change_map_name`, `main_setup_connection`) first ask a new port function whether this machine lacks the map; if it does, the game's own text is queued for the main menu (as `cache_files_map_present` does for a lobby) and the main loop's existing `want_to_be_at_main_menu` branch loads the menu, which shows it. Nothing asks the page to download the map; that is a separate step (see Not in this plan).

**Tech Stack:** C in `port/linux/game` and two marked call sites in `source/main/main.c`, the engine harness (`tools/harness`), `wasm/shell-check.mjs` on the real engine.

**Spec:** `wasm/docs/superpowers/specs/2026-12-19-halo-map-download-design.md` (stage 2's limit: campaign levels are not covered) and `2026-12-19-halo-map-download-stage-2.md`.

## Global Constraints

- **Owner's approval first.** The plan changes OpenCE-owned files (`source/main/main.c`, `port/linux/game`). No task starts before the owner says yes.
- **Web build only.** The new function answers FALSE in every other build, so Linux, Windows and Android keep the original error. (A player there has the maps from a disc; the damaged disc error is the original's answer to a missing one. The owner may widen it.)
- `source/` changes as little as possible: one `#include` and two `port:` call sites, in the file's style (C89, declarations first).
- Only a stock map name is ever judged: a Custom Edition name (`custom_edition_level_name`), an MCC name (`mcc_level_name`) and an empty name never are. A map that is in a cache slot (`cache_files_precache_map_loaded`) is not missing. Nothing is special-cased for one map.
- The check has no side effect: it does not ask the page for anything, and does not touch the network game.
- Nothing is sent between machines; `HALO_PORT_NETWORK_VERSION` stays.
- Style of the neighbouring files; the project's rules in `AGENTS.md` (no local paths, folder names, account names or hardware in committed text). The pull request shows the message before and after (a picture, in place of the black screen).
- Tests: `node --test "wasm/test/*.test.mjs"` (197 pass in a clean checkout) and `node --test "port/web/tests/*.test.js"` (87) stay green; the engine harness (`tools/harness`, CI's `python -m pytest -q tools/harness`); the real-engine check follows `wasm/README.md` (hidden desktop, real GPU, capped frame rate, muted, nothing left in Temp). A commit is made only when the owner says so, by path, as Emupedia-Bot, with the Co-Authored-By line.

## Review Focus

- **A level whose file is there** (every level of a player who has the maps, or who downloaded it from the launcher's list): the new check answers FALSE, nothing is queued, and the level starts as it did. Tasks 1 and 2.
- **A map that is loaded in a cache slot but whose file is gone** (deleted while the game runs): not missing, plays as it did. Task 1.
- **The next level of a campaign is missing** (the end of a mission): back to the menu with the message, not a black screen. Task 2's call site is the one that handles this (`main_set_map_name(next)` goes through `defer_map_change`).
- **The message is shown once, and the player can try again:** after the menu loads, `defer_map_change` is clear and picking Campaign again with the map now in the storage starts it. Task 2.
- **Custom Edition, MCC and lobby maps** are not touched by it. Tasks 1 and 2.

## Task 1: Whether a level's map is missing, and saying so

**Files:**
- Modify: `port/linux/game/map_page_download.c`, `port/linux/game/map_page_download.h`
- Test: `tools/harness/tests/map_level_missing.c`, `tools/harness/tests/test_map_level_missing.py`

**Interfaces:**
- Consumes: `cache_files_precache_map_loaded`, `cache_files_map_file_present`, `custom_edition_level_name`, `mcc_level_name`, `display_error_text_when_main_menu_loaded`, `platform_log` (all there already).
- Produces: `boolean map_page_download_level_missing(char const *map_name);` TRUE, after queueing the game's own text for the main menu ("You don't have the map %.64s.map. If you have it, copy it into maps.", the name's last path component) and logging `map missing: <name>`, when this is the web build, the name is a stock map's, it is not loaded in a cache slot and its file is not there; FALSE in every other case. The text is built by a static `map_page_download_say(char const *map_name, char const *reason)` that `map_page_download_leave` (stage 2) now also uses, so that both say the same words.

- [x] **Step 1: Write the failing harness test** (`test_map_level_missing.py` takes `map_page_download_say`, `map_page_download_leave` and `map_page_download_level_missing` from the source with `HALO_WEB` defined, and the cache, level-name, display and log functions as fakes that count their calls). Cases: a stock level whose file is not there and that is not loaded answers TRUE once, queues one text that names the map by its last path component (`a10`) and says to copy it into maps, and logs; a file that is there, or a map that is loaded in a cache slot, answers FALSE and queues nothing; a Custom Edition name, an MCC name, an empty name and NULL answer FALSE; with `HALO_WEB` undefined the answer is FALSE; the stage 2 `leave` still queues its text and calls `network_game_abort` (so the refactor is covered). Negative controls (`mutated`): no test of the cache slot, no test of the file, a Custom Edition name judged, the text not queued.
- [x] **Step 2: Run** the harness test. Expected: FAIL. (Run it with the compiler at hand, as stage 2's was, and say so if it is not CI's clang with `-m32` under pytest.)
- [x] **Step 3: Implement** `map_page_download_say` (moved out of `leave`) and `map_page_download_level_missing`, with the header's doc comment. Keep `map_page_download_poll` unchanged.
- [x] **Step 4: Run** the harness test and the other harness test of the module (`test_map_page_download.py`). Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the four files; subject "Halo web: a level whose map is not in the storage can be told apart".

## Task 2: The two level starts, checked on the real engine

**Files:**
- Modify: `source/main/main.c`, `wasm/shell-check.mjs`, `wasm/README.md`, `port/web/README.md`, the design spec (its limit on campaign levels), this plan's checkboxes
- Test: `tools/harness/tests/main_level_start.c`, `tools/harness/tests/test_main_level_start.py` (added after the review: `main_change_map_name` and `main_setup_connection` taken from `main.c`)

**Interfaces:**
- Consumes: Task 1's `map_page_download_level_missing`; `main_goto_main_menu`, the main loop's `if (want_to_be_at_main_menu) main_menu_load();`, `main_screen_shell_load` (which shows the queued text, `ui_widget.c`).
- Produces: nothing for other tasks.

- [x] **Step 1: Write the failing check case** in `shell-check.mjs`, last, as "a level whose map is not in the storage says so and keeps the menu": the helper of the hosted cases takes the address's query as an option (`?map=a10`), the manifest names `ui.map` alone, so that the launcher's button is for ui.map and storage holds ui.map only. After Play, assert: the log has `map missing: a10` (the new function's line) once, has no line `couldn't find map 'a10' on the DVD` (the precache is never begun), the game keeps showing frames, the strip stays hidden, `maps/` holds `ui.map` and the sign only, and there are no page errors. Run it on the engine as it is. Expected: FAIL (the old engine goes on to the precache and the damaged disc error).
- [x] **Step 2: Implement** the two call sites in `main.c`, with `#include "map_page_download.h" /* port: port/linux/game/map_page_download.c */`: in `main_change_map_name`, first thing, `if (map_page_download_level_missing(main_globals.soloplayer_map_name)) { main_globals.defer_map_change = FALSE; main_goto_main_menu(); return; }` (before the fade starts, so the menu is not faded out and back); in `main_setup_connection`, after the `playback_last_recording` test, `if (!main_globals.want_to_be_at_main_menu && !main_globals.playback_last_recording && map_page_download_level_missing(main_globals.soloplayer_map_name)) main_globals.want_to_be_at_main_menu = TRUE;`, so that the branch below it loads the menu. Each with a `port:` comment naming what it avoids (the damaged disc error and its loop).
- [x] **Step 3: Build and pack** (`python tools/ci_build.py web release`, then `node wasm/pack-web.mjs --site=build/web/site`) and run the new case, then the whole check. Expected: the new case passes and all the others do (25 and this one); the run's last line reports nothing on the screen, no focus taken, nothing left in Temp. Also try the menu's own Campaign button in the embedded browser with only `ui.map` stored (that is the site that `?map=` does not exercise as the player does): the menu stays, the message shows, and Campaign can be chosen again.
- [x] **Step 4: Documents.** `wasm/README.md` and `port/web/README.md`: a level that is chosen with its map missing says so at the menu (web build); the spec: the limit on campaign levels now says that the start is refused with a message and that downloading it on demand is not built. Tick this plan's boxes.
- [x] **Step 5: Run everything once:** the page and web suites, the harness tests, and the whole browser check. Expected: all pass; report what was skipped and why (the Linux, Windows and Android builds are CI's).
- [ ] **Step 6: Commit** (when the owner says so): `source/main/main.c wasm/shell-check.mjs wasm/README.md port/web/README.md` and the spec and plan; subject "Halo web: a level start with its map missing says so, and keeps the menu" (with `tools/harness/tests/main_level_start.c`, `test_main_level_start.py` and `map_level_missing.c`, `test_map_level_missing.py`, `test_map_page_download.py`).

## Rulings in this plan

1. **Web build only.** Other builds keep the original damaged disc error: the original has it for a missing map, and a player with a disc or a maps folder does not meet it. Cost if wrong: Linux, Windows and Android players with a missing map still see the original error; the function can be widened by removing its `HALO_WEB` test.
2. **The message is the game's own** ("You don't have the map ...", as the lobby gives), not one that sends the player to the launcher's list: the engine cannot know whether the site has such a list. The pull request may want a line of its own for the web.
3. **Two call sites, not one in the precache.** The precache blocks the game thread and cannot unwind to the menu; the callers that choose a level can. `main_change_map_name` covers the menu's Campaign and the next level of a campaign; `main_setup_connection` covers a map named at start-up, which is where `?map=` (init.txt, read at start-up) arrives, so the browser case reaches that one; `tools/harness/tests/test_main_level_start.py` takes both functions from `main.c` and covers each, and the menu's own path was tried by hand in the embedded browser (the next level of a campaign was not run).

## Not in this plan

- **Downloading the campaign map on demand.** `map_page_download_poll` (stage 2) could be asked in the same two places: waiting keeps the menu on screen with the page's strip while the map comes (the level then starts), left says why and keeps the menu. It is a small step after this one, but it starts a download of 77 to 187 MB from a menu choice, which is the owner's decision.
- Co-op: a co-op host's pick of a campaign map already asks the page (stage 2).
