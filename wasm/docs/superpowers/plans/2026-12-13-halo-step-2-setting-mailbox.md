# Halo in EmuShell, step 2: the setting mailbox, the game's rows and pausing: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The page reads and sets Halo's settings while the game runs, through a small mailbox in the game's shared memory, shows the game's own settings as rows in the EmuShell game bar, and pauses a game played alone while the page is hidden.

**Architecture:** The game thread polls eleven 32-bit words and two 128-byte texts once for each frame it presents (`web_frame_shown`), and does a `set NAME VALUE` or `get NAME` with the functions the game's own Settings screens use (`config_write`, `config_text`, `platform_display_apply`). The page (`wasm/web/`) is a client of those words (`settings-link.js`), a set of rows built on the client (`rows.js`), and a pause on `visibilitychange` (`auto-pause.js`). The wasm has to be built here, because OpenCE's release has no mailbox; a page with an engine that has none shows no rows.

**Tech Stack:** C (the web build's `port/web/src`, Emscripten 6.0.10, `-std=gnu11`, declarations first), ES modules and `node:test` (Node 24) in `wasm/`, EmuShell's `createCanvasShell` options, Chrome on a hidden desktop for the real-engine check.

**Spec:** [`../specs/2026-12-13-halo-step-2-setting-mailbox-design.md`](../specs/2026-12-13-halo-step-2-setting-mailbox-design.md) (approved by the owner 2026-12-13; step 1's is `2026-12-13-halo-emushell-design.md`). Run the work on branch `wasm-port`, as the Emupedia-Bot author (repo-local git config), subjects starting `Halo: `. Nothing is pushed.

## Global Constraints

- Words (32-bit, in the order the C header and `settings-link.js` share): `0 request` (page; a counter written after the text), `1 reply` (game; the counter of the last request answered), `2 status`, `3 changes` (`config_changes()` every frame), `4 pause_request` (page: 0 none, 1 pause, 2 take up), `5 pause_state` (game: 0 running, 1 paused by the page, 2 paused otherwise, 3 cannot be paused), `8` on `request_text` (128 bytes, page), then `reply_text` (128 bytes, game). Status: 0 done, 1 no such setting, 2 not allowed, 3 value does not parse as the setting's type, 5 set but not kept. 4 is never written by the game (the page's own timeout is not in memory).
- Allowed names, for `get` and for `set`: sections `audio.`, `display.`, `input.`, `controls.`, except `display.mode`, `display.fullscreen`, `display.resolution`, `display.window_size`, `display.window_scale`, `display.screen_width`.
- `set` is `config_write`, then `platform_display_apply()` for a name of `display.`. C checks name, allow-list and type; the rows check ranges.
- Pause: only a game played alone (`game_in_progress()`, `game_connection() == _game_connection_local` (0), no `cinematic_in_progress()`), a plain `game_time_set_paused(TRUE)` and only when the clock is not paused already; taking up only what the page paused, when the clock is still paused and no widget that pauses it is open. The one change in `source/` is that accessor in `ui_widget.c` / `ui_widget.h`, marked `port:`.
- The request is one at a time; each has its answer or a timeout of 1.5 s; the game never waits for the page; a slider writes about 8 times a second at most, and its last value.
- Nothing is added to `port/linux/src/port_config.c`. `HALO_PORT_NETWORK_VERSION` stays (nothing sent between machines changes). Android, Linux and Windows builds are not touched (the new files are the web build's).
- The page's CSS stays under `#launcher` and the shell's look is not changed. OpenCE's files in `port/web/site/` are not touched.
- Tests of the page need nothing else: `node --test "wasm/test/*.test.mjs"`. The browser check runs on the hidden desktop, on the graphics card, at a capped frame rate (`memory/feedback-testing-without-disturbing-the-user.md`); the build and heavy runs at below-normal priority, one at a time.

## Rulings made while writing this plan (the spec is silent or differs)

1. **The C test is `port/web/tests/web_settings_test.c` run by `port/web/tests/web_settings.test.js` (emcc, then node), not `tools/harness`.** `tools/harness` is Linux/pytest only and cannot run here, and `node --test "port/web/tests/*.test.js"` is already in AGENTS.md's test list. The wrapper skips with a message when no `emcc` (`WEB_EMCC` or the PATH) is found. Cost if wrong: the test is not in the pytest list.
2. **The rows' values are the game's own Settings screens' lists** (`tools/port_settings.py`), not the spec's first guess: Field of view Default (0) and 80 to 150 in steps of 5; Frame rate Display rate (vsync on) and 30, 60, 120, 144, 240 (vsync off); Scale Native, 75%, 50%, 25%, Original; Mouse sensitivity 0.1 to 4, Vertical sensitivity 0 (the same) to 4; volumes 0 to 100 %. Then the game's screens show what the bar set. Cost if wrong: a list in `rows.js`.
3. **Music and Sound FX are rows of `menu.sound`, not the shell's `volumes`.** `volumes` is read when the shell is built, which is before the game's module exists (`HaloP2P.attach` comes before `HaloNet.attach`), so an engine without a mailbox would still show the sliders. `menu.sound` is called each time the panel opens, and answers nothing when the link is not available. Cost: icons for the two labels are given in `menu.icons` (as Half-Life does).
4. **`get` reads under the same allow-list as `set`** (the page must not read `server.*` or `network.*`); a name outside the sections is status 2 whether it exists or not; a name inside them that does not exist is status 1; a request that is not `set NAME VALUE` or `get NAME` is 1. `reply_text` is the value the game holds after the request, for `set` too.
5. **A failed `config_write` (returns 0) is status 5 when `config_changes()` moved during the call (the value is live, `config.toml` was not written), and status 3 when it did not (nothing was set: the value does not fit).**
6. **A request that timed out blocks the next ones** until the game's `reply` word reaches its counter (they answer `timeout` at once), so a late answer is never taken for a new request's and the page never overwrites the text the game is about to read.
7. Display rate's speed is not measured by the browser check (144 frames a second on the real graphics card for nothing); its setting is.
8. **The long hidden tab is read, not measured first** (the spec put a measurement in the first task). `game_time_update` (`source/game/game_time.c`) caps the ticks of one frame (`SOME_LARGE_NUMBER_OF_TICKS`, and the connection's own limit), and a paused clock is not stepped at all; the page's pause is asked at hide and the game polls right after each swap, so it takes effect before the next update. Task 7's hide-and-show case is the measurement. Cost if wrong: a large step in a network game that is hidden for long, which is as OpenCE's own page behaves.

## Review Focus

Each line has its test in the task named.

1. A request of 128 bytes with no NUL, a value much longer than the buffer, control characters and non-ASCII text: nothing is read or written past the 128 bytes, the answer is a status (Task 1).
2. The page asks while the game shows no frames (loading, hidden): the row's promise ends in `timeout` and the panel does not hang; a late answer is not taken for a later request's (Task 3).
3. The player's own pause (menu or key) and a network game: the page's hide never pauses a game that is not played alone, never un-pauses the player's pause, and a click does not close a menu the player has open (Task 1, Task 5).
4. A setting moved by the game's own Settings screen while the panel is open, and a slider dragged for seconds: the row catches up, and the writes stay at about 8 a second (Task 4).
5. A value outside a row's list (the Settings screen's `display.max_fps` of 165, `-1`, or 0; an FOV of 0; a sensitivity of 5): the row names it, is not written back by opening the panel, and still lets the player choose (Task 4).

---

### Task 1: The mailbox in C, with its test

**Files:**
- Create: `port/web/src/web_settings.h`, `port/web/src/web_settings.c`
- Create: `port/web/tests/web_settings_test.c` (the engine's functions as fakes, and the cases), `port/web/tests/web_settings.test.js` (compiles it with emcc, runs it with node)

**Interfaces:**
- Produces, in `web_settings.h` (C89 `enum`s, the page's `settings-link.js` names the same numbers: Task 3 tests it): `_web_settings_request = 0, _web_settings_reply = 1, _web_settings_status = 2, _web_settings_changes = 3, _web_settings_pause_request = 4, _web_settings_pause_state = 5, _web_settings_request_text = 8, _web_settings_reply_text = 40, WEB_SETTINGS_TEXT_BYTES = 128, WEB_SETTINGS_WORDS = 72`; statuses `_web_settings_done = 0, _web_settings_no_such_setting = 1, _web_settings_not_allowed = 2, _web_settings_bad_value = 3, _web_settings_not_kept = 5`; pause: `_web_pause_ask_pause = 1, _web_pause_ask_resume = 2`, `_web_pause_running = 0, _web_pause_by_page = 1, _web_pause_otherwise = 2, _web_pause_impossible = 3`; `void web_settings_poll(void);` (game thread, once for each frame shown) and `volatile int32_t *web_mailbox(void)` (`EMSCRIPTEN_KEEPALIVE`, the page's `_web_mailbox`).
- Consumes (declared in `web_settings.c` as prototypes, so the file needs no game header; the test defines them): `port_config.h`'s `config_write`, `config_text`, `config_changes`, `config_setting_info`; `void platform_display_apply(void)`; `unsigned char game_in_progress(void)`, `short game_connection(void)`, `unsigned char cinematic_in_progress(void)`, `unsigned char game_time_get_paused(void)`, `void game_time_set_paused(unsigned char)`; and, from Task 2, `unsigned char ui_widget_port_pauses_game_time(void)`.

- [ ] **Step 1: Write the test** `web_settings_test.c`: fakes of the functions above over a table of settings (`audio.music_volume` real, `audio.effects_volume` real, `display.fov` real, `display.max_fps` integer, `display.vsync` boolean, `display.resolution_scaling` string, `display.mode` string, `input.invert_mouse` boolean, `input.touch_controls` string, `controls.jump` string, `server.password` string) that count each call, plus a fake game state (flags for in progress, connection, cinematic, paused, widget open). A helper `ask(text)` writes the text then bumps `request`, calls `web_settings_poll()`, and returns the status; each case prints `ok <name>` or `FAIL <name>` and the program exits non-zero on a FAIL. The cases and what each asserts:
  - `set_done`: `set audio.music_volume 0.5` → status 0, `reply` equals the counter, `config_write` called once with `("audio.music_volume","0.5")`, `reply_text` is the fake's stored value, `changes` word equals `config_changes()`.
  - `get_done`: `get display.fov` → 0 and its value in `reply_text`, no `config_write`.
  - `no_such_setting`: `get audio.nothing`, `set audio.nothing 1`, `shut up`, `get` (no name) → 1.
  - `not_allowed`: for each of the six excluded names, and `server.password`, `network.x`, `foo.bar`, for both verbs → 2, and nothing called.
  - `bad_value`: `set display.max_fps abc`, `set display.max_fps 12.5`, `set display.max_fps ` (empty), `set display.fov` (no value), `set audio.music_volume x`, `set audio.music_volume 1e5`, `set display.vsync maybe`, `set input.touch_controls a<0x01>b` → 3, `config_write` not called; accepted: `-1`, `0`, `true`, `false`, `-0.25`, `native`.
  - `display_applies`: `set display.vsync false` calls `platform_display_apply` once, after `config_write`, and while it runs the `reply` word still holds the previous counter (the answer is published last); `set audio.music_volume 1` does not call it.
  - `counter_once`: the same counter polled twice does the work once; a new counter does it again; `reply` never moves without a new counter.
  - `bounds`: a request of 128 non-NUL bytes, and one of `set input.touch_controls ` plus 200 characters → status 1 or 3 and no write past `reply_text` (the guard bytes either side of the mailbox in the test are intact); `reply_text` always ends in NUL.
  - `not_kept`: a fake `config_write` that returns 0 after moving `config_changes()` → 5; one that returns 0 without moving it → 3.
  - `pause_alone`: not in progress, connection 1 (client), connection 2 (server), a cinematic → `pause_request` 1 calls nothing and `pause_state` is 3; a local running game → `game_time_set_paused(1)` called once and state 1.
  - `pause_not_the_players`: clock already paused when asked 1 → nothing called, state 2, and a later ask 2 does nothing; the player pauses and resumes after the page paused (clock not paused at ask 2) → nothing called, state 0.
  - `resume_taken_up`: page paused, ask 2 → `game_time_set_paused(0)` called once, state 0; with the widget fake open → not called, state 2, and a later ask 2 does nothing (the mark was dropped).
  - `state_each_frame`: with no request the state follows the game (the player pauses: 2; resumes: 0; the game ends: 3), and `pause_request` is 0 after every poll.
- [ ] **Step 2: Write the wrapper** `web_settings.test.js` (`node:test`): find `WEB_EMCC` or `emcc`; if none, `t.skip` with the reason; else compile `web_settings_test.c` and `web_settings.c` with `-std=gnu99 -Iport/web/src -Iport/linux/src -sENVIRONMENT=node -O1 -o <tmpdir>/web_settings_test.js`, run it with `node`, and assert exit 0, no `FAIL` line and the number of `ok` lines equal to the number of cases (13).
- [ ] **Step 3: Run it to see it fail:** `node --test port/web/tests/web_settings.test.js`. Expected: FAIL, compile error (`web_settings.h` not found).
- [ ] **Step 4: Implement** `web_settings.h` and `web_settings.c` as the interfaces above say. Decisions the tests do not give: the words are one `static volatile int32_t mailbox[WEB_SETTINGS_WORDS]`, the request text read after an acquire load of `request` into a local 128-byte copy with a NUL forced into its last byte, the answer written (status, then text) before a release store of `reply`; `pause_request` taken with `__atomic_exchange_n(..., 0)`; the page's pause mark is a static in the file; the type of `set`'s value is found by walking `config_setting_info(index, &info)` until it answers 0; numbers are parsed by hand (integer `-?[0-9]{1,18}`, real `-?[0-9]+(\.[0-9]+)?` of at most 24 characters, boolean `true` or `false`, a string without a byte below 0x20), with no `strtod`. Comments in the project's plain style; the file's header says what the page and the game each own.
- [ ] **Step 5: Run it to see it pass.** Expected: `node --test port/web/tests/web_settings.test.js` passes, 13 `ok`.
- [ ] **Step 6: Commit** (`git add port/web/src/web_settings.h port/web/src/web_settings.c port/web/tests/web_settings_test.c port/web/tests/web_settings.test.js`): `Halo: the setting mailbox in the web build, and its test`.

### Task 2: In the web build, the engine built, and the mailbox seen on the real engine

**Files:**
- Modify: `port/web/src/web_main.c` (`web_frame_shown` calls `web_settings_poll()` after the frame count, and includes `web_settings.h`), `tools/web_build.py` (`"_web_mailbox"` into `PAGE_EXPORTS`; `"web_settings.c"` into `WEB_POSIX_SOURCES`), `source/interface/ui_widget.c`, `source/interface/ui_widget.h`, `port/web/README.md` ("How it operates": the mailbox, its words, the allow-list, the pause, how to add a row)
- Modify: `wasm/shell-check.mjs` (a case, below; and `HALO_CHECK_ARGS`, options as on its command line, separated by spaces, read when it is set, because the hidden-desktop wrapper passes no arguments), `wasm/README.md` (one line: the page needs this checkout's engine for the rows)

**Interfaces:**
- Produces: `unsigned char ui_widget_port_pauses_game_time(void)` (`boolean`): `widget_globals.pause_game_time_count > 0`, defined after the `widget_globals` definition in `ui_widget.c` and declared beside the other `port:` declarations of `ui_widget.h`, each with a comment starting `port:`; `build/web/site/` of this checkout with `_web_mailbox` in `halo.js`.
- Consumes: Task 1's header, `web_settings_poll`, `web_mailbox`.

- [ ] **Step 1: Write the case** in `shell-check.mjs`, after the engine is up: `the game answers its mailbox`: from `window.emupediaHalo.game()` find `_web_mailbox`, write the text `get audio.music_volume` and then the counter, and poll the `reply` word up to 3 s; assert status 0 and a number in `reply_text`; `set display.mode borderless` answers 2; then `changes` equals what a second `get` sees. Raw words only (no `settings-link.js` yet): the protocol on its own.
- [ ] **Step 2: Run the case on the release engine to see it fail:** pack OpenCE's release with the page (`node wasm/pack-web.mjs --site=dist/opence-534`) and run the check through the hidden-desktop wrapper (`wasm/README.md`; options in `HALO_CHECK_ARGS`; the cases share one running game, so the whole check runs, about 40 s). Expected: only the new case FAILS (`_web_mailbox` is not exported: the engine is OpenCE's).
- [ ] **Step 3: Implement** the wiring and the accessor as the files above say.
- [ ] **Step 4: Build the engine** at below-normal priority (the scratchpad's `build_web.sh` sets up emsdk 6.0.10 and the CI variables; if it is gone, `port/web/README.md`'s Building section is the recipe): start it from PowerShell with `Start-Process -PriorityClass BelowNormal`, in the background, and wait for its end. Expected: `build/web/site/halo.js` exists and contains `_web_mailbox`; `halo.wasm` about 22 MB. A link error about a type mismatch is the callee's types not matching a prototype in `web_settings.c`: fix the prototype.
- [ ] **Step 5: Pack that site and run the case:** `node wasm/pack-web.mjs --site=build/web/site`, then the whole check with the wrapper (last line: 0 windows on screen, focus in 0 samples). Expected: every case ok, the new one too. A tripwire in the pack about `halo.js` or `halo.wasm` is the engine being new: read it, and `--accept-upstream` only for those two.
- [ ] **Step 6: Run the page's tests,** `node --test "wasm/test/*.test.mjs"`.
- [ ] **Step 7: Commit** the C, build and README files as `Halo: the mailbox is in the web build, with the accessor for the game's pause menu`, then the check and `wasm/README.md` as `Halo: the check reads the engine's mailbox`.

### Task 3: The client of the mailbox, `settings-link.js`

**Files:**
- Create: `wasm/web/settings-link.js`, `wasm/test/settings-link.test.mjs`

**Interfaces:**
- Produces: `export const WORDS`, `STATUS`, `PAUSE_ASK`, `PAUSE_STATE` (camel-case names of Task 1's enums, same numbers); `export function settingsLink(getGame, { timeout = 1500, interval = 15, schedule = setTimeout, now = () => performance.now() } = {})` answering `{ available(), get(name), set(name, value), changes(), pauseState(), askPause(code), cached(name) }`. `get` and `set` answer a promise of `{ status, value }`, `status` a string: `done`, `noSuchSetting`, `notAllowed`, `badValue`, `notKept`, or the page's own `timeout` and `unavailable`; neither ever rejects. `available()` is true when `getGame()` is a module with `_web_mailbox` and `HEAPU32`. `changes()` and `pauseState()` are 0 and 3 when it is not. `cached(name)` is the last value an answer gave, or `null`.
- Consumes: Task 1's words (the game's module, `game._web_mailbox()`).

- [ ] **Step 1: Write the tests.** A model of the game's side (`makeGame({ settings, frames })`: a fake module over a `SharedArrayBuffer`, with `step()` doing what Task 1's `web_settings_poll` does to the words, and a `silent` flag for a game that shows no frames). Tests: `constants_match_the_c_header` (parse `port/web/src/web_settings.h` for each `_web_settings_*` and `_web_pause_*` value and `WEB_SETTINGS_WORDS` and compare to the exports); `set_and_get_roundtrip`; `statuses_by_name` (each of the five); `queue_of_one` (a second request is sent only after the first's answer: the request word is written once for each); `times_out_after_1500_ms_and_does_not_reject` (with a `schedule` and a clock that the test moves); `late_answer_is_not_the_next_ones` (Review Focus 2: times out, the game then answers the old one, the next request gets its own answer; and while the old one is unanswered the next request answers `timeout` at once and writes nothing); `unavailable_without_the_export` (`get` answers `unavailable`, `available()` false, `changes()` 0); `counter_skips_zero_on_wrap`; `cached_follows_answers`; `pause_words` (`askPause(1)` writes word 4; `pauseState()` reads word 5).
- [ ] **Step 2: Run to see them fail:** `node --test wasm/test/settings-link.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `settingsLink` as the Interfaces say. Decisions: the words are an `Int32Array` over `game.HEAPU32.buffer` at `game._web_mailbox() >> 2`, read and written with `Atomics`; text is written as UTF-8 bytes into `game.HEAPU8` (a request longer than 127 bytes answers `badValue` without being sent); the counter starts at 1 and skips 0; the answer is polled every `interval` ms, not waited for with `Atomics.wait` (the page's thread may not).
- [ ] **Step 4: Run to see them pass.** Expected: all pass. Then `node --test "wasm/test/*.test.mjs"` (the rest of the page's tests still pass).
- [ ] **Step 5: Commit:** `Halo: the page's client of the engine's mailbox`.

### Task 4: The rows, `rows.js`

**Files:**
- Create: `wasm/web/rows.js`, `wasm/test/rows.test.mjs`

**Interfaces:**
- Produces: `export function haloRows(link, { schedule = setTimeout, now = () => performance.now(), onNotKept = () => {} } = {})` answering `{ menu: { icons, sound(d, ui), video(d, ui), mouse: { rows(d, ui) }, touch: { help, rows(d, ui) } }, watch(onChange) }`, where `d` is the shell's list of rows and `ui` its helpers (`ui.choiceRow({ label, value, help, choices })` with `choices()` answering `[{ label, help, checked, set() }]`, `ui.render()`), and `watch` polls `link.changes()` every 120 ms, re-reads the rows' settings through `link.get` when it moved (and once when the link first is available) and calls `onChange()`, answering a stop function. Also exported for the tests: `FRAME_RATES`, `SCALES`, `frameRateChoice(vsync, maxFps)` (→ the label, or `Custom (165)`), `frameRateSettings(label)` (→ `[['display.vsync','false'],['display.max_fps','60']]`), `throttled(send, { interval = 125, schedule, now })` (at most one write in flight, at least `interval` between writes, only the newest pending value is sent, and `flush()` sends it now).
- Consumes: Task 3's `settingsLink` (`available`, `get`, `set`, `changes`, `cached`). The shell's row kinds: read `emupedia-shell/web/bar.js` (`describeVideo`, `choiceRow` at its definition, the `range` row of `sliderRow`) and Half-Life's `wasm/web/mouse-rows.js` for the shape of a `range` and a `toggle` row.

- [ ] **Step 1: Write the tests** against a fake link and fake `d` and `ui`. Each row asserts what it asks for, its range and its label:
  - Rows when `link.available()` is false: the four functions push nothing (the engine has no mailbox).
  - Sound: `Music` (`audio.music_volume`) and `Sound FX` (`audio.effects_volume`), `range` 0 to 100 step 1, `dflt` 100, `get` → percent of the cached value (`"0.5"` → 50), `set(30)` → `audio.music_volume` `0.3`.
  - Video: `Frame rate`, a `choiceRow` whose choices are `Display rate`, `30`, `60`, `120`, `144`, `240` (`FRAME_RATES`): choosing `60` sets `display.vsync false` then `display.max_fps 60`; `Display rate` sets `display.vsync true`; the checked one follows `frameRateChoice` (vsync true → Display rate; false and 60 → 60; false and 165 or `-1` or 0 → `Custom (165)`, `Custom (no limit)`, `Custom (auto)`, and none of the choices checked); `Scale` (`display.resolution_scaling`: `native`, `75%`, `50%`, `25%`, `original` as Native, 75%, 50%, 25%, Original); `Field of view` `range` 80 to 150 step 5 with 0 at its left shown as Default (`fmt(0)` → `Default`), `set(0)` writes `0`.
  - Mouse (in `mouse.rows`): `Mouse sensitivity` 0.1 to 4 step 0.1 `dflt` 1 (`input.mouse_sensitivity`), `Vertical sensitivity` 0 to 4 step 0.1 `dflt` 0 with `fmt(0)` → `Same` (`input.mouse_vertical_sensitivity`), `Invert mouse` a `toggle` (`input.invert_mouse`, `act` writes the opposite).
  - Touch (`touch.rows`): `Show controls` a `choiceRow` of Auto, On, Off (`input.touch_controls` `auto`, `on`, `off`), `Aim assist` a `toggle` (`input.touch_aim_assist`).
  - `a_setting_outside_a_list_is_not_written_back`: building the rows with the cache holding `display.max_fps 165` and `display.fov 0` and `display.mouse…` outside its range writes nothing (Review Focus 5).
  - `throttled`: 50 values in 500 ms with a moving clock send at most 5 writes and the last value goes out after `flush()`; with a write still in flight a newer value replaces the pending one.
  - `watch`: when `changes()` moves the settings are read again and `onChange` is called once; when it does not move nothing is read; the stop function stops the timer (Review Focus 4).
- [ ] **Step 2: Run to see them fail:** `node --test wasm/test/rows.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `rows.js`: row names and help texts in Half-Life's style (what it changes, what the game starts with: Music 100, Sound FX 100, Mouse sensitivity 1, FOV Default); `icons` for `Music`, `Sound FX`, `Frame rate`, `Scale`, `Field of view`, `Mouse sensitivity`, `Vertical sensitivity`, `Invert mouse`, `Show controls`, `Aim assist` from the names the shell already has (`emupedia-shell/web/` icon list; read what Half-Life gave in its `menu.icons`); rows read `link.cached` (the shell's `get` is synchronous) and write through `throttled(link.set)`, with `flush()` on a slider's release if the shell reports one; when a write answers `notKept`, `onNotKept()` is called (the page gives it `() => shell.toast('That setting could not be saved: it stays for this session.')`).
- [ ] **Step 4: Run to see them pass.** Expected: all pass; then `node --test "wasm/test/*.test.mjs"`.
- [ ] **Step 5: Commit:** `Halo: the game's settings as rows of the game bar`.

### Task 5: The pause, `auto-pause.js`

**Files:**
- Create: `wasm/web/auto-pause.js`, `wasm/test/auto-pause.test.mjs`

**Interfaces:**
- Produces: `export function autoPause({ target = document, element, link, toast, schedule = setTimeout, delay = 60 })` answering a stop function. On `visibilitychange` with `target.hidden` it calls `link.askPause(PAUSE_ASK.pause)`; when it is shown again and `link.pauseState()` is `PAUSE_STATE.pausedByPage` it calls `toast('Paused: click to continue')`; a `click` on `element` calls `link.askPause(PAUSE_ASK.resume)` after `delay` ms (the click is the game's first: a resume at once would fire a shot), only when `pauseState()` is `pausedByPage`.
- Consumes: Task 3's `PAUSE_ASK`, `PAUSE_STATE`, `link.askPause`, `link.pauseState`; the shell's `toast(text, ms)` (`shell.toast`).

- [ ] **Step 1: Write the tests** with a fake target, element and link: `hidden_asks_for_the_pause`; `shown_with_the_page_pause_says_so` (toast once) and `shown_otherwise_is_quiet` (state 0, 2 or 3: no toast); `click_takes_up_a_page_pause_after_the_delay` (not before, not at once); `click_does_nothing_otherwise` (states 0, 2, 3: no ask, so the player's pause menu is left as it is: Review Focus 3); `stop_removes_both_listeners`.
- [ ] **Step 2: Run to see them fail,** `node --test wasm/test/auto-pause.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `autoPause` as above, in Quake II's `auto-pause.js` style (read it, `emupedia-game-quake2.git/wasm/web/auto-pause.js`).
- [ ] **Step 4: Run to see them pass,** then `node --test "wasm/test/*.test.mjs"`.
- [ ] **Step 5: Commit:** `Halo: a game played alone is paused while the page is hidden`.

### Task 6: The page uses them

**Files:**
- Modify: `wasm/web/shell-config.js` (`haloShell` takes an optional `rows` (Task 4's `menu`) and merges it into `bar.menu`; without it its answer is as before), `wasm/web/boot.js` (builds the link on the game's module, the rows, `watch(() => shell panel render)`, `autoPause`; adds `link` to `window.emupediaHalo`; stops them when the game ends, in `game-hooks.js`'s `endGame`), `wasm/test/shell-config.test.mjs` (or the page's existing test of it), `wasm/README.md` ("What the game bar has", Layout, Limits, the step list)
- Test: `wasm/test/boot.test.mjs` if the page has one for `boot.js`; else a test of `haloShell` and `endGame` only.

**Interfaces:**
- Consumes: `settingsLink(() => game)`, `haloRows(link)`, `autoPause({ element: canvas, link, toast: (t) => shell.toast(t) })`.

- [ ] **Step 1: Write the tests:** `haloShell` without `rows` deep-equals what step 1 answered (no `menu` keys added: an engine without a mailbox); with `rows` its `bar.menu` has the four menus and `bar.about` is kept; `endGame` stops the watcher and the pause listeners (a spy).
- [ ] **Step 2: Run to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the three edits. The link takes the module lazily (`() => game`): the shell is built before the module exists, and the rows ask each time the panel opens.
- [ ] **Step 4: Run to see them pass,** and the whole `node --test "wasm/test/*.test.mjs"`.
- [ ] **Step 5: Pack** `node wasm/pack-web.mjs --site=build/web/site` and read what it says (the ids superset and the tripwire must be as in Task 2).
- [ ] **Step 6: Commit:** `Halo: the game bar shows the game's own settings and pauses a game played alone`.

### Task 7: The browser check of the rows and the pause

**Files:**
- Modify: `wasm/shell-check.mjs` (cases below; `--site=<folder>` already serves another pack), `wasm/README.md` (the check's cases)

**Interfaces:**
- Consumes: `window.emupediaHalo.link` and the shell's panel, as the existing cases drive them; the hidden-desktop wrapper.

- [ ] **Step 1: Find how to have a level running** without the menus (a setting in `port_config.c` under `debug.` or the single-player start; else key input through the page into the menus). The pause cases need it; if it cannot be done cheaply, those cases check only that the main menu is `pause_state` 3 and that hiding the page writes word 4, and the rest is left to Task 1's tests and the owner's hand test (said in the README's Limits).
- [ ] **Step 2: Write the cases** (each prints its own ok/FAIL line, as the others do): `rows are in the panel` (Sound has Music and Sound FX; Video has Frame rate, Scale, Field of view; Controls > Mouse controls and Touch controls have theirs), `every row sets its setting` (drive each row through the panel, then `link.get` its setting: the value the game holds, for the eleven), `frame rate 30 is 30 by the game's count` (the frame word over 2 s, 25 to 35, with the check's own cap taken off through the row), `display rate sets vsync` (setting only: Ruling 7), `a setting changed behind the bar moves the row` (`link.set('display.fov','100')`, then the panel's row says 100 within 1 s), `hide and show` (if Step 1 allowed: the state becomes 1 while hidden or at once on show, the toast says so, a click takes it up: state 0), `not paused in a network game or a menu` (state 3 or 2), `an engine without the mailbox` (a pack of OpenCE's release, `dist/emupedia-halo-release`, made for the case: no rows of Music, Frame rate or the others, the game's frame count moves).
- [ ] **Step 3: Run the whole check** through the wrapper (below-normal priority; last line 0 windows on the screen, focus in 0 samples). Expected: every case ok. A failure is debugged on the engine (systematic debugging), not by loosening the case.
- [ ] **Step 4: Commit:** `Halo: the check sets every row on the real engine and pauses a hidden page`.

## After the last task

- `node --test "wasm/test/*.test.mjs"`, `node --test port/web/tests/web_settings.test.js`, and `node wasm/shell-check.mjs` (the whole check, wrapper) are green; nothing is left running; `git status` shows only the plan's files.
- One review of the whole branch by a fresh reviewer (the Review Focus above, verbatim; the rulings of this plan and of the ledger).
- Update the memory notes (`halo-emushell-step-1.md` → what step 2 changed, what is unpushed), and tell the owner what is for their hands: pointer lock, fullscreen, sound, Quit, touch, the pause on a real Chrome, Firefox.
- Pushing, the default branch and hosting stay the owner's word (the shell's commit first).
