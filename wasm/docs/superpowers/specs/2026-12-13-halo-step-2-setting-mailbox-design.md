# Halo in EmuShell, step 2: the setting mailbox, the game's rows and pausing: design

Date: 2026-12-13. Status: for the owner's approval; nothing of it is built.
Follows `2026-12-13-halo-emushell-design.md` (step 1, done on `wasm-port`). Repository: this one. Changes OpenCE's files (listed below): the owner chose that route.

## Why

Half-Life and Quake II give their players, in the game bar, the game's own volumes, frame rate, scale, mouse settings and saved data, and pause a game that is played alone when the page is hidden.
Halo's bar has the master volume and Brightness (a filter). The owner, asked which to build first, chose "Setting mailbox + rows". Both other games got these through small functions added to
their engines under `#ifdef __EMSCRIPTEN__` (`Wasm_CvarValue`, `Wasm_KeyBinding`, `Wasm_PausePlayingAlone`); Halo needs the same, and its game runs on a thread the page cannot call into.

## What is there now (read on 2026-12-13)

- `config_write(name, value)` (`port/linux/src/port_config.c`) sets a setting "for now and in config.toml", and bumps `config_changes()`. The code that uses a setting re-reads it when that counter has
  moved (music and effects volume `source/sound/sound_manager.c`, field of view `port/linux/game/view_fov.c`, the frame cap `sdl_platform.c` `frame_interval_ns`, mouse sensitivity `xinput_sdl.c`).
  `display.resolution_scaling` is taken up between frames (`halo_screen_commit`). The Settings screens call `platform_display_apply()` after `display.*` changes (`menu_functions.c`); that is what applies
  `display.vsync` (the swap interval).
- The web build has the desktop's settings and the web's (`CONFIG_BUILD_PLATFORM`, `port_config.c`).
- The game thread calls `web_frame_shown()` (`web_main.c`, from `sdl_platform.c`) once for each frame it presents. `web_shared.h` names the words of the game's memory that the page and the game share
  (`web_state()`). Page code that is not on the game thread must not call into the game: its files (OPFS) are the game thread's.
- Nothing pauses the game when the page is hidden: `SDL_EVENT_WINDOW_FOCUS_LOST` only clears the keys. `game_time_set_paused(boolean)` exists (`source/game/game_time.c`); the game's own pause is the pause
  menu widget (`ui/shell/solo_game/pause_game`, `ui_widget.c`).
- Step 1's page (`wasm/web/`): `boot.js` builds the shell at `HaloP2P.attach`, `shell-config.js` gives the options. The game bar rows of Half-Life (`emupedia-game-half-life1/wasm/web/shell-config.js`,
  `mouse-rows.js`, `touch-rows.js`) are the pattern: `bar.menu.video(d, ui)`, `bar.menu.sound`, `bar.menu.mouse.rows`, `bar.menu.touch.rows`, with `ui.sliderRow`, `ui.selectRow`, `ui.toggleRow`.

## Goals, non-goals, anti-goals

Goals
- The page can read and set Halo's settings while the game runs, through one small, bounded, tested mailbox, and the game bar shows rows for them that move with the game's own Settings screens.
- Rows in the game bar, with the same labels, icons and help style as the other games: **Sound** Music and Sound FX; **Video** Frame rate, Scale and Field of view; **Controls > Mouse controls** Mouse sensitivity,
  Vertical sensitivity and Invert mouse; **Controls > Touch controls** Show controls and Aim assist.
- A game played alone is paused when the page is hidden, left paused when it is shown, and taken up by a click on the game (what a pause the page made, and only that); as in Half-Life and Quake II.
- A page with an engine that has no mailbox (OpenCE's own release) works as in step 1, with none of these rows.

Non-goals (this step)
- Redefine keyboard keys and mouse buttons, How to play, Gamepad rows: step 2b, which needs the key bindings (strings in `controls.*`) read back and a key-name table.
- Aspect ratio, a Renderer row, Saved Data in the bar, Forget data, the landing page's look, hosting: later steps (Aspect ratio needs a shell option to leave out the Scaler row that its `picture` option brings).
- Screen effects, scalers, widescreen filler: not possible from outside (the canvas cannot be read); an in-engine pass is a separate decision.
- A new setting. Nothing is added to `port_config.c`: the rows are on settings that exist.

Anti-goals
- The page changing a setting that is not its to change: network, server, debug, the window and fullscreen (the page's own).
- A game thread that waits for the page, or a page that waits for a game that is not drawing (hidden, loading): every request has an answer or a timeout.
- Changes to what the game does for a player who never uses the bar, and changes to OpenCE's files beyond those listed.
- Machines of different versions not playing together: nothing here changes what machines send each other, so `HALO_PORT_NETWORK_VERSION` stays.

## Approach (decided with the owner: a setting mailbox)

A mailbox in the game's shared memory, polled by the game thread once for each frame it presents; the page writes a request, the game thread does it with the functions the game's own Settings screens use, and
writes the answer. The alternatives were exported C functions called from the page (they would run on the page's thread, which cannot use the game's files) and a table of exported functions for each setting (one
export and one JavaScript name for every row, which grows with every row).

### The mailbox (C: `port/web/src/web_settings.c`, a few lines in `web_main.c`, the export in `tools/web_build.py`)

`web_mailbox()` (exported, as `web_state()` is) gives the address of 32-bit words, `volatile`, found by the page by these indices (a header, `web_shared.h`'s way: change them together):

| Word | Whose | Meaning |
|---|---|---|
| 0 `request` | page | a counter: the page writes the text first and this last; a new value is a new request |
| 1 `reply` | game | the counter of the last request the game answered |
| 2 `status` | game | 0 done, 1 no such setting, 2 not allowed, 3 the value does not parse as the setting's type, 4 not now (no game thread running frames), 5 set but not kept (the write of `config.toml` failed: the value is live) |
| 3 `changes` | game | `config_changes()`, written every frame: the page reads it to know a setting moved (the game's own Settings screens move them) |
| 4 `pause_request` | page | 0 none, 1 pause (the page hid), 2 take up what the page paused |
| 5 `pause_state` | game | 0 running, 1 paused by the page, 2 paused by the player or a menu, 3 cannot be paused (not a game played alone) |
| 8 on | | `request_text` (128 bytes) and `reply_text` (128 bytes): `set NAME VALUE` or `get NAME`; for `get` the value as text |

One request at a time: the page serialises them and gives each an answer or a timeout (it does not block the game; the game does not wait). `set` is `config_write` and, for a name of `display.`, then
`platform_display_apply()`, as the Settings screens do. **Allowed names:** the sections `audio.`, `display.`, `input.` and `controls.`, except `display.mode`, `display.fullscreen`, `display.resolution`,
`display.window_size`, `display.window_scale` and `display.screen_width` (the page's fullscreen is the shell's); a name outside them, or one that does not exist, is refused with its status.
**What is checked where.** C refuses an unknown name (1), a name that is not allowed (2) and a value that does not parse as the setting's type (3: integer, real, boolean or text, from `config_setting_info`); `config_write` itself takes
almost any text, and returns 0 only for an unknown name, a value that is too long and a failed write of `config.toml` (then the value is already set and `config_changes()` has moved: status 5, and the page says the setting
was not kept). **Ranges are the rows'**: they offer only values in range, and the game's own code already pins what it reads (`PIN` for the volumes, 20 to 150 degrees or the default for the field of view, a sensitivity of 0 or
less is 1). A value that the game's Settings screens set outside a row's range is shown at the nearest end of its control and is not written back. The code takes the functions it calls as arguments (or is written so that a test can
give it fakes), so that `tools/harness` can test it with no game.
**The pause.** `pause_request` 1, handled where the words are polled, pauses the game's clock with `game_time_set_paused(TRUE)`: a plain pause, **not the game's pause menu**, so that a click can take it up as it does in Half-Life and
Quake II (the page shows the toast "Paused: click to continue"). It does so only for a game played alone: `game_in_progress()` and the game's connection is local (`_game_connection_local`: the campaign, split screen and bots on this
machine; not a network client or server, which is a game with other people in it however few have joined, and not a film playback), no cinematic is running, and the clock is not paused already (a menu or the player's pause is the player's).
2 un-pauses only what the page paused: the page's mark is still set, the clock is still paused, and no menu that pauses it is open (the pause menu counts them in `widget_globals.pause_game_time_count` and un-pauses the clock when
it reaches 0, so a menu that is open must not be undone by the page, and one that the player opened and closed has already ended the page's pause); otherwise the mark is dropped and nothing is changed. The one new function in `source/` is
the accessor that says whether a widget that pauses the clock is open (`ui_widget.c`, marked `port:`).

### The page (`wasm/web/`)

- `settings-link.js`: the client of the mailbox: `get(name)`, `set(name, value)`, a queue of one, the answer or a timeout (1.5 s), `changes()`, `available()` (the export is there). Tested against a model of the game's side written in JavaScript.
- `rows.js`: the rows, as the options `createCanvasShell` takes (`bar.menu.*`, plus `volumes` for the two sliders, which the shell already keeps in step with a game that moves them: `volumesWatch`). Each row names its setting, its range and what
  it is called; the values are read back when `changes` moves and when a panel screen opens. Throttled while a slider is dragged (about 8 writes a second and the last value on release: each write is a write of `config.toml`).
- `auto-pause.js`: `visibilitychange` asks for the pause, a click on the canvas takes it up; the pattern of Quake II's `auto-pause.js`.
- `shell-config.js` gives them to the shell when the engine has the mailbox; `boot.js` is otherwise as it is.

| Row | Setting | Values | Notes |
|---|---|---|---|
| Music | `audio.music_volume` | 0 to 100 (0 to 1) | the shell's `volumes` slider |
| Sound FX | `audio.effects_volume` | 0 to 100 | the same |
| Frame rate | `display.vsync`, `display.max_fps` | 30, 45, 60, 90, 120 (vsync off, that cap), Display rate (vsync on) | two settings and `platform_display_apply()`; `max_fps` counts with vsync off only |
| Scale | `display.resolution_scaling` | Native, 75%, 50%, 25% (and Original, the Xbox's 480 lines) | its own row: Halo's scale is a percent of the display, not the shell's fractions of the window |
| Field of view | `display.fov` | Default (0), 60 to 120 degrees | a slider with the default at its left |
| Mouse sensitivity, Vertical sensitivity | `input.mouse_sensitivity`, `input.mouse_vertical_sensitivity` | sliders | in Controls > Mouse controls, ahead of Raw input |
| Invert mouse | `input.invert_mouse` | on, off | |
| Show controls, Aim assist | `input.touch_controls` (auto, on, off), `input.touch_aim_assist` | | in Controls > Touch controls; applies as far as the game and `touch.js` read it live: checked, and said in the row's help if it is at the next start |

## What changes outside `wasm/` (the owner's decision, made)

`port/web/src/web_settings.c` and `.h` (new), `port/web/src/web_main.c` (the poll in `web_frame_shown`, which is `web_main.c`'s own), `tools/web_build.py` (the export, and the new file in the build),
`port/web/src/web_shared.h` (or the mailbox's own header), `port/web/README.md` (the mailbox, in its "How it operates"), and `tools/harness` (its test). `source/interface/ui_widget.c` gets one accessor (whether a widget that
pauses the clock is open), marked `port:` as AGENTS.md says; nothing else of `source/` is touched. Other builds (Linux, Windows, Android) are not affected: the files are the web build's.

## Testing

- `tools/harness`: the mailbox's code with fakes (a setting that exists, one that does not, one that is not allowed, a bad value, the apply after `display.`, the order of the words, the counter that is seen once, a
  pause when not a game played alone is refused with status).
- `node:test`: `settings-link.js` and `rows.js` (what each row asks for, the ranges, the throttle, the timeout, a page with no mailbox).
- The browser check (`wasm/shell-check.mjs`, on the hidden desktop with the real GPU, as in step 1) on a build of this checkout (the release's wasm has no mailbox): every row sets its setting and the game says so (`get`); Frame
  rate 30 gives 30 frames a second by the game's own count and Display rate gives the display's; Music is heard in the game's own value; a setting changed behind the bar's back (a `set` of the check's) moves the row; Hide and show
  the page: the level is paused and a click takes it up; a network game or the menus is not paused; an engine with no mailbox has no rows and a working game.
- The check of the other games' bars (`tools/stage-check.mjs`, Raptor's page) is not needed: the shell is not changed.

## Building

The wasm now has to be built here (`ninja web`, Emscripten 6.0.10; about 4.5 minutes on this machine's cores): at below-normal priority and a few jobs at a time, because of the machine's other work, with a Windows build
(its `halo.wasm` is not byte-identical to a Linux one: a difference of one address, step 1's finding). The page's pack step takes the site `build/web/site` of this checkout in place of the release's zip. `upstream.json`
records the launcher's files, which are the same.

## Risks

- `platform_display_apply()` from the web build's game thread at an arbitrary frame: the Settings screens call it from the menus. A check sets Frame rate in a level and in a menu.
- A `config.toml` write for every change: a slider dragged for a second is about 8 writes; if that shows in the frame time, the page sends fewer.
- The game stands still when the page is hidden (the browser stops its frames), and a very long time hidden may leave a large step when it comes back (Quake II's engine needed a fix for that). Measured first, in step 2's
  first task, before the pause is built on it.
- The change to OpenCE's files makes the fork diverge: five small files and one export line, all in the web build.
- The page and the engine are one build now: a page with an older engine finds no mailbox and has no rows.

## My calls (the owner has not decided these)

1. Rows are Sound (2), Video (Frame rate, Scale, Field of view), Mouse (3) and Touch (2), and pausing; the keys, How to play and Gamepad are step 2b, and Aspect ratio and Renderer wait for a shell option.
2. The mailbox is by name (`set NAME VALUE`, `get NAME`) behind an allow-list of four sections, rather than a table of settings in C: one file of C that does not grow with the rows.
3. The page throttles dragged sliders to about 8 writes a second, and each change writes `config.toml` (it is the game's way: `config_write`).
4. Scale is its own row (Native, 75%, 50%, 25%, Original) and not the shell's Scale, which is a size in fractions of the window.
5. The page's pause is a plain pause of the game's clock (`game_time_set_paused`), with a toast, and not the game's pause menu: a click can then take it up, as in Half-Life and Quake II, and no menu has to be opened and closed for it.
   "Played alone" is a local connection (campaign, split screen, bots), a level running, no cinematic; a network game, hosted or joined, is not paused.
8. C checks names, the allow-list and that a value parses as the setting's type; the rows check ranges (the game pins what it reads); a failed write of `config.toml` is status 5 and the page says so.
9. One accessor in `source/interface/ui_widget.c` (a widget that pauses the clock is open), marked `port:`, is the only change in `source/`.
6. The new C file is `port/web/src/web_settings.c`; the page files are `settings-link.js`, `rows.js` and `auto-pause.js` in `wasm/web/`.
7. The build is local (`ninja web`), with a below-normal priority; the page works with the release's wasm too, without the rows.

## Left to the builder

- Where in `web_frame_shown` the poll goes, and the exact names of the words (kept in one header that C and the page's tests read).
- The names of the connection test (how `_game_connection_local` is read: `source/game/game.h`) and of the cinematic test (`cinematic_in_progress`, `source/cutscene/cinematics.h`), and the accessor's place in `ui_widget.c`.
- The wording of the help texts, the order of the rows in each section, the icons for new labels (the shell's `menu.icons`).
- How the harness fakes the config functions.
