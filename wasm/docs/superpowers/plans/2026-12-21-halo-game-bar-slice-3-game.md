# Halo's game bar, slice 3: the Game page and Saved Data: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native execution, a commit for each task, as for the earlier slices). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halo's game bar has a Game page of the game's own options that the engine offers (the HUD, the menus' look, the talking timer), a Saved Data page with Export, Import and Forget, and Halo's own pictures in the bar: a Master Chief outline for Game and About Halo, and a better outline of the Emupedia logo.

**Architecture:** The rows are the shell's `bar.menu.game` (`value`, `help`, `rows(d, ui)`) and `bar.menu.views` (a page of the game's own: Menu appearance, Saved Data), written in `rows.js` as the Sound, Video and Controls rows are: settings that the engine's mailbox allows (`audio.`, `display.`, `input.`, `controls.`), read when the game starts and again when it says one changed. Saved Data is the shell's `bar.data` (`available`, `files`, `importable`, `read`, `apply`) and `forget` (`confirm`, `clear`), over the browser's private storage (`save/` and `config.toml`, the files that OpenCE's own Export saves takes). The two outline icons are `ICON` entries of the shell's `bar.js`, traced from the pictures with a script.

**Tech Stack:** ES modules, `node --test` (`wasm/test/*.test.mjs`), the real-engine check `wasm/shell-check.mjs`; the shell (`wasm/shell`) has its own repository and its own tests.

**Spec:** `wasm/docs/superpowers/specs/2026-12-21-halo-game-bar-parity-design.md` (slice 3)

## Global Constraints

- No engine change: nothing in the `game.` section is asked for (the mailbox does not allow it); every row is a `display.`, `audio.` or `input.` setting that the game's own Settings screens (tools/port_settings.py) already have, with the values those screens offer.
- Nothing that changes the maps, the gametype or a level is a row (Main menu PC/Xbox, the unlock of all levels, the language): the bar is for how the page and the HUD look and sound.
- Wording of rows and helps is plain and about Halo, the style of `rows.js`; no folder of a machine, no chat words in a committed file.
- Files keep LF; edit with the Edit tool or write with `newline=''`; `git ls-files --eol` shows `w/lf`.
- The shell is changed only for the two icons; Halo's pictures of its own are in `rows.js` (`menu.icons`) and `shell-config.js`.
- Pushing, and a repack of `docs/`, wait for the owner.

## Review Focus

- Saved games and settings are the player's: Export reads them without changing anything; Import asks first and restarts the game; Forget asks, and never takes the maps (hundreds of MB the player downloaded) with it.
- The game has its files open while it runs: the page's reads and deletes must not fail half way or leave half of what they should.
- A value the game does not offer in a row (a `config.toml` that was edited): the row says what the game has, and writes only the values of the list.
- A write that fails (`notKept`, `badValue`, a timeout): the row shows what the game has, not what was asked.
- An engine without the mailbox (OpenCE's own build): no Game rows, and Saved Data still works on the files.

## Tasks

### Task 1: The page's title and the Mods row (done before the plan)

`title-keeper.js` keeps `Halo: Combat Evolved` when the game's window renames the page to Halo; menu-spy pins the target of a link in a screen (the Game data and Mods rows) as it does for an item.

### Task 2: The rows of the Game page

- [x] `rows.js`: `SETTINGS` gets the names below; the page `menu.game` has `value` (a count of what differs from the defaults is not needed: empty), `help`, and `rows(d, ui)`:
  HUD (High-res HUD, High-res text, Match timer, Time remaining, Text chat, Chat text, Player names, Player name size, Scoreboard layout, Scoreboard panel), then a separator, Talking timer and Timer volume, then Menu appearance (a view of its own) and Saved Data (task 3).
- [x] `menu.views.appearance`: Menu style, Thumbnail style, Widescreen loading.
- [x] `menu.icons` for every new label; `Game` and `About Halo` take the Halo icon of task 4.
- [x] Tests in `rows.test.mjs`: each row's value from the link's cache and the write it makes with the game's own words; a value outside the list is shown as it is; no rows without the mailbox.
- [x] A real-engine case: the page lists the rows, a row writes the game's setting and the game's own screen shows it, and one the game changes moves the row.

### Task 3: Saved Data

- [x] A module `saved-data.js` over a directory handle (fakeable): the saved files grouped by folder (how many, how large: the game keeps profiles and playlists in `save/z/saved/`, many small files), `files()`, `importable`, `read`, `apply`, `clear()`; skips the copies of maps (`cache*.map`, `save/z/maps`) as OpenCE's Export saves does.
- [x] What the real engine showed, which the plan did not know: the game holds `save/z/savegame.bin` open while it runs, so a file that cannot be removed (Forget) or written (Import) is finished when the page next loads, before the game starts (`finishPending`; the page's memory lists the paths, an import's file waits in `import-pending/`). Tests with a fake directory: the listing, the files made for the export, a ZIP read back into the same files, what is refused (a path that leaves `save/`, too large a file, a name that is not a saved game), and that Forget removes the saves and `config.toml` but not the maps.
- [x] The view `saved` of `menu.views`: the saved games listed with their sizes and Export data, Import data…, Forget data (`ui.dataRows`); the Game page's Saved Data row says how many saved games.
- [x] A real-engine case with a saved game made by the game.

### Task 4: Halo's pictures

- [x] In the shell: `ICON.halo`, the outline of Master Chief's helmet traced from the icon of the page, and `ICON.emupedia` traced from the new vector logo, as line drawings on the 24 grid like the other traced icons; the shell's test of icons.
- [x] In the page: `menu.icons` names it for `Game` and `About Halo`.

### Task 5: Check, commit, repack

- [ ] `node --test "wasm/test/*.test.mjs"`; the real engine, the whole check; commit each task; repack `docs/` and run the whole check on it.
