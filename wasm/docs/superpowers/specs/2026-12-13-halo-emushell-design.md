# Halo: Combat Evolved in EmuShell: design

Date: 2026-12-13. Status: for the owner's approval; nothing of it is built.
Repositories: this one (`emupedia-game-halo1`, branch `main`, OpenCE's source at build 534), `emupedia-shell` (changed only where this document says), OpenCE's web build (not edited).

## Why

Every Emupedia port is meant to use EmuShell, the page around a recompiled game: the game bar, the settings panel, key remapping, volume, UI scale, export and import of saves and
settings, one interface for every game. Quake II and Half-Life have it; this repository does not yet. The owner asked for EmuShell here as in the other games,
and, asked whether to wrap OpenCE's own page in place or build another one, chose a separate page.

The game here is OpenCE, the decompilation of the Xbox build of Halo: Combat Evolved, with its web build (`ninja web`, `port/web`). It is a different kind of game from the two that use
EmuShell already, and the differences below decide most of this design.

## Goals, non-goals, anti-goals

Goals
- A separate Emupedia page for OpenCE's web build, with the game running inside EmuShell (`createCanvasShell`, the entry point for a game that draws its own canvas and reads its own
  keyboard and mouse), showing in the game bar and settings panel only what the game can honour.
- Everything OpenCE's own launcher does still works on the page: the browser checks, game data from a disc image or a maps folder, Custom Edition and MCC maps, mods, rooms and
  servers for internet play, exporting saved games, the log, updates, the address parameters.
- No edit to OpenCE's files (`source/`, `port/`, `tools/`, `.github/`) in step 1. A later step that needs one (an engine export) says so and is decided then.
- Each step can be shipped, has tests, and ends with a check on the real engine with the real maps.

Non-goals (step 1)
- Rebinding keys from the bar, the game's volumes and settings from the bar, screen effects, scalers, widescreen filler, Aspect ratio, Scale: steps 2 and 3.
- A landing page in the look of the game's menu, as Quake II and Half-Life have. The first page is plain.
- Hosting: which address, whether CI builds it. Decided after step 1 (see "Left for later").
- Touch rows in the game bar. OpenCE's own touch controls (`touch.js`) keep working as they are.

Anti-goals (a failure even if the rest works)
- The game plays worse than on OpenCE's own page: the frame rate with the shell on must be the one without it (a check, below).
- A copy of OpenCE's launcher that drifts from it without anyone noticing.
- Game data (maps, disc images) in a repository. The maps used for checks stay in the ignored `assets/maps`.
- Halo art taken from the game or from the Custom Edition's pictures. The page uses OpenCE's own icons and fonts and the shell's.

## What is there now (read on 2026-12-13)

OpenCE's web build, `build/web/site` after `ninja web` (also the release's zip):
- `halo.js` (`createHalo`, Emscripten with `MODULARIZE`), `halo.wasm` (22.7 MB), `halo.data`, and the page: `index.html`, `app.js`, `style.css`, the support scripts `net.js` (rooms),
  `p2p.js` (internet play's WebRTC), `servers.js`, `map-import-storage.js`, `map-import-files.js`, `touch.js`, the workers (`xiso-worker.js`, `mods-worker.js`, `ce-import-worker.js`,
  `mcc-import-worker.js`, `map-storage-worker.js`), `sw.js`, `masters.json`, `licenses.txt`, `manifest.webmanifest`, `icons/`, `fonts/`, and `version.json` (written by
  `port/web/stamp_version.py`: a hash of every file, the build, the commit, the network version, the list of files that `sw.js` caches).
- The game runs on a thread of its own (`PROXY_TO_PTHREAD`), SDL 3.4.16, WebGL 2. **The page gives its canvas to that thread** (`OFFSCREENCANVASES_TO_PTHREAD=#canvas`): the game draws
  in a worker. The page needs cross-origin isolation, which `sw.js` gives (GitHub Pages cannot send the headers).
- **The main thread cannot read that canvas.** Tried on 2026-12-13 in Chrome 156 with a canvas whose control went to a worker that drew with WebGL 2: `drawImage`, `texImage2D` and
  `createImageBitmap` on it give transparent black, and `captureStream` gives a track with no frames. The canvas shows on the screen; the page cannot take its pixels.
- `app.js` is one script of about 1,000 lines with no exports. It looks up about a hundred elements of `index.html` by id and does everything: the checks, the copy of the game's data
  into the browser's private storage (OPFS) by workers, custom maps, mods, rooms, servers, saved games out as a zip, the log, the update banner, the fatal and ask sheets, and `play()`:
  hides the launcher, shows `#game`, loads `halo.js`, calls `createHalo({ canvas, arguments, print, haloMessage, haloAsk, onExit, ... })`, and then starts `touch.js` and `net.js`. The game's `--NAME=value`
  arguments become environment variables that come before `config.toml`. The support scripts need no markup except `servers.js` (`servers-list`, `servers-status`, `servers-refresh`).
- OpenCE's `index.html` loads a visit counter, Umami at `nexus.mrbruh.com` with OpenCE's own website id, from every page view. It is cross-origin to the page, which `sw.js` isolates.
- This checkout's `HEAD` (`d75a850e`, the merge of OpenCE's pull request 884) is the commit that OpenCE's build 534 was made from. Its Linux build in the emsdk 6.0.10 container gives the same `halo.wasm`
  as the release's, byte for byte (checked 2026-12-13), so the release's zip and a `ninja web` of this checkout are the same site.
- The page and the game share a few words of the game's memory (`web_state()`, `port/web/src/web_shared.h`): word 0 counts the frames the game shows; word 48 says whether the game wants the
  mouse for aiming (`app.js` then asks for the pointer lock on a click, because the game's own request, made from its thread after the click, is refused once the player has let go with Escape).
- The game's settings (`config.toml` in OPFS, `HALO_*` environment variables, `port/linux/src/port_config.c`) are read when the game starts: `audio.volume`, `audio.music_volume`,
  `audio.effects_volume`, `display.fov`, `display.resolution_scaling`, `display.max_fps`, `controls.*` (key names as strings), `input.mouse_sensitivity` and the rest. The game's own menus change
  them while it runs; nothing from JavaScript does.
- The audio is SDL 3's browser backend, which uses `createScriptProcessor`.
- There are no game data in this checkout: the 24 Xbox maps (1.8 GB) are the owner's own and go into the ignored `assets/maps`.

EmuShell (`emupedia-shell`, GPL-2.0-or-later, used by Half-Life and Quake II as the submodule `wasm/shell`): `createCanvasShell(options)` builds the stage (the game's canvas in a frame), the game
bar and settings panel, fullscreen, volume and mute, UI scale, "ask before closing". Its SDL kit (`sdl: true`) widens the sound buffers and puts a gain node on the game's output for the master
volume and mute, makes the pointer lock raw, and redirects a fullscreen request for the canvas to the frame. It has no code of its own that reads the game's keys or settings: the game gives
providers (`keys`, `volumes`, `picture`, `capture`, `bar.menu`, `bar.data`).

What does not carry over, from the facts above:
- **Screen effects, GPU scalers and widescreen filler** (`display.js`, `canvas-video.js`) copy the game's canvas into a texture on the main thread every frame. They cannot do that here. The
  other settings of the game bar do not read pixels and are not affected.
- **The FPS counter** (`native.js`) counts the ticks in which the game's WebGL context was drawn on, found by wrapping `getContext` on the main thread. The context is made in the worker, so the
  counter would count every tick of the page. It needs a way to be given the game's own count (one shell option, below; Halo's count is word 0 of `web_state()`).
- **Live settings and key rebinding** have nowhere to go: no JavaScript can set a setting of the running game. Step 2 decides how.

## Approach (decided with the owner: a separate page)

OpenCE's own page stays as it is, in `port/web/site`, and is not edited. The Emupedia page is a new one in a new folder, `wasm/`, laid out like the other Emupedia game repositories:

```
wasm/
  README.md           what this is (with the notice that it was written by an AI, as in the other games)
  web/                the page: index.html, style.css, the modules that wire the shell (boot.js, shell-config.js, ...)
  shell/              git submodule of emupedia-shell
  pack-web.mjs        writes the site into dist/emupedia-halo/
  upstream.json       the SHA-256 of each of OpenCE's files that the page reuses or replaces (see "Keeping in step")
  test/               node:test tests that need nothing else
  *-check.mjs         checks in Chrome on the real engine (they need the maps)
  docs/               this design, the plans, the notes
```

`pack-web.mjs --site=<OpenCE's site folder>` takes a folder that `ninja web` (or the release's zip) made, refuses it unless its `version.json` names exactly the files in it, copies it,
replaces `index.html`, `style.css` and `manifest.webmanifest` with the page's, adds `wasm/web/` (the shell wiring) and `wasm/shell/web/` (only the files `createCanvasShell` imports),
adds the shell's licence to `licenses.txt`, and runs OpenCE's own `stamp_version.py` over the result, so that `sw.js` caches exactly what is in it.

### What is reused and what is not

The launcher's logic is OpenCE's own and is **not copied**: `app.js` and every other script and worker of OpenCE's site is taken from the build at pack time and never edited. The page is
new markup and style that contains every element id `app.js` looks up (so the page can look and be laid out in its own way) and loads the scripts in the order OpenCE's does. The shell is wired
from outside: a module of the page notices that `#game` was shown, builds the stage around `#canvas` before `halo.js` hands the canvas to the game thread, and takes the shell's own bar in place of
OpenCE's toolbar (OpenCE's `#toolbar` stays in the markup, hidden, because `app.js` still looks it up).

This was my call, not the owner's: the owner chose a separate page; the first way to build one is to copy `app.js` and change it, which works until OpenCE changes its launcher, and
every such change (imports, mods, servers, rooms) would have to be copied over by hand. Reusing the file means the launcher follows OpenCE by itself, and the page differs only in markup, style
and the shell. The price: the page can look different from OpenCE's but cannot behave differently where `app.js` decides. Where it must (see "Left for later"), that one file is forked then,
and the tripwire below stays on it.

### Keeping in step with OpenCE

- `upstream.json` records the SHA-256 of every file of OpenCE's site that the page reuses or replaces, for the build the page was last checked against. `pack-web.mjs` compares it with the
  folder it is given and, when a file differs, says which and stops unless `--accept-upstream` is given. A change to `app.js` or `index.html` then has to be read before it is accepted.
- A test reads the ids that `app.js` and the support scripts look up (`$('...')`, `getElementById`) and fails if one is not in the page's `index.html`. It runs against whatever OpenCE
  site is given, so a new panel in OpenCE's launcher shows up as a failing test and not as a page that stops in the middle.

### Step 1's mapping of the shell's options

| Shell option | For Halo |
|---|---|
| `id` | `halo`: the prefix of what the shell keeps in the browser (`halo.*` in `localStorage`, its own database) |
| `canvas` | `#canvas`, moved into the stage when `#game` is shown and before `createHalo` runs (the page's own moves are by element, and `OFFSCREENCANVASES_TO_PTHREAD=#canvas` finds it by id) |
| `sdl` | `true`: master volume and mute on the game's sound, raw pointer lock, fullscreen of the frame. Not yet tried with SDL 3 (made for SDL 2): a check of step 1 |
| `capture` | `true`: the shell keeps the Capture mouse button and, in Controls > Mouse controls, Raw input and Capture mouse on click (on by default, as in the other games). The shell's wrapper is on the canvas element's own `requestPointerLock`, so `app.js`'s click handler (which asks for the lock while the game wants the mouse) goes through it as the game's request does: with the setting on, one click on the game locks the pointer once and nothing errors; with it off, both are held back and only the bar's button locks. Both are checks |
| `fullscreenKeys` | `['Escape']`, as `app.js` asks for it. OpenCE's default crouch is C, because Ctrl closes the tab |
| `stage.label`, `about` | OpenCE, its build, commit and network version from `version.json`, the disc image the game needs |
| `forget` | none in step 1: nothing is stored by the shell yet that needs more than the shell's own choices |
| new shell option `frames` | `() => number`: the game's count of frames, for the FPS counter, in place of watching the context. Halo's is word 0 of `web_state()` |
| new shell option `effects` | `false`: the game has no screen effects. The shell gives every canvas game an Effects row (`canvasVideoModel`) whose display copies the game's canvas, which here would draw black over the game and hide it. With `false` there is no row, no display, and a saved choice of an effect is ignored |

The game bar then has: fullscreen, the Capture mouse button, master volume and mute, the settings panel with Controls (Mouse controls: Raw input, Capture mouse on click), User Interface (UI scale,
bar position, minimal bar, Ask before closing, Frame rate counter), Video (Brightness only: a CSS filter on the canvas, which works on a canvas whose control went to a worker; tried on 2026-12-13 in Chrome 156)
and About. The panel lists only what the game has, as the shell does (no Sound-beyond-master or Game section yet).
Quitting is the game's own: its menu's Quit ends with `haloMessage` kind 4 or `onExit`, and `app.js` reloads the page (so does the fatal sheet's Reload). The shell's Ask before closing question
must not stand in the way of those: the page stops the shell (`shell.stop()`, which ends the guard) when the options object that `app.js` gives the game reports kind 3 or 4, `onAbort` or `onExit`,
and before `app.js`'s reload runs. A reload while the game is running that the page did not see (the player's own F5, Ctrl+W) still asks, which is what the setting is for. The update banner's
reload is only before the game starts (`app.js` hides the banner then).

### The four steps

Each step is shippable, has tests, and ends with a check on the real engine.

1. **The page and the shell.** `wasm/`, the pack step and its tripwire, the page with OpenCE's launcher logic and the shell around the game (the table above), and the `frames` and `effects` options in the shell. No
   engine change. Done when: the pack step turns a build's site into the page's and refuses a mixed folder; the tests above pass; in headless Chrome, with the maps in `assets/maps`, the page
   isolates itself, imports the maps, starts the game inside the shell, the game reaches its main menu, the bar is there, the FPS counter shows the game's rate, the shell's fullscreen button takes the
   frame (with the bar) fullscreen, master volume 0 silences the game's output, a click on the game takes the (faked) pointer lock once while the game wants the mouse and not at all with Capture mouse on click off (the bar's button still does), Quit returns to the launcher with no Ask before closing question (and a reload the page did not see still gets one), and the
   page logs no error; the frame rate of the same game on OpenCE's own page and on this one (same build, same machine) is the same within the noise of the check. The owner then tries what automation cannot:
   real pointer lock, real fullscreen, real sound, in Chrome and in Firefox.
2. **Settings and keys from the bar.** The game's volumes (`audio.music_volume`, `audio.effects_volume`), field of view, mouse sensitivity, the controls (`controls.*`), live. This needs the game to take a
   setting while it runs: an engine export (in `port/web/src`, `source/` is not touched), which is a change to OpenCE's files in a fork. Decided at the start of the step (see "Left for later"). Done when:
   a key can be rebound from the bar and works in the game and in its menus, and is still bound after a reload.
3. **The picture.** Without reading the canvas: Aspect ratio (a box of the canvas, which the game follows when the window changes), Scale (the game's `display.resolution_scaling`); Brightness is already in step 1, as a filter of the
   canvas as it is shown, which does not read it. Screen effects, scalers and widescreen filler only if the game draws them itself (a final pass in its renderer, which is a change to its source and a
   decision of the owner with a measurement behind it, as Half-Life's step 3 had); they are not built from outside.
4. **Data and the rest.** Export and import of saved games and settings from the bar in one file, Forget data (saved games and settings, not the maps, mods or custom maps: those are game data the player copied
   in and may not have the disc for), How to play from the live bindings, the page's look (a landing page in the game's style, if the owner wants it), the documents, and hosting.

## Testing

- `node:test` unit tests, which need nothing else: the pack step (a mixed folder is refused, the stamp covers the result), the tripwire, the id check, the shell configuration (the options the page gives,
  the About text from a `version.json`).
- Checks in Chrome on the real engine, one script for what a step changed (`wasm/<name>-check.mjs`, as in Half-Life), run with `--data=<folder>`. The maps are the owner's own, in the
  ignored `assets/maps` of this repository. The checks start Chrome with the shell's `tools/lib/chrome.mjs` (its own profile, sound muted, the pointer lock faked
  before any input, on a desktop of its own on Windows) and serve the packed site with OpenCE's `tools/web_serve.py --as-github-pages`, so that `sw.js` does the isolation as it will on Pages.
  The game runs on SwiftShader there; it is slow, which suits a smoke test and says nothing about speed. The speed comparison is made on a real graphics card, with a visible window.
- The shell's own checks (`tools/stage-check.mjs`, `tools/raptor-reference.mjs`) still pass after the `frames` option, so that Raptor, Tyrian, Half-Life and Quake II are unchanged.
- The fork's own build is not needed for step 1: the page works with any OpenCE web build, and the baseline of `upstream.json` and the checks is build 534's release zip, which is this checkout's
  `HEAD` (see above). A build of this checkout (the Windows build with emsdk 6.0.10 takes about 4.5 minutes; it is not byte-identical to the release's, the Linux container's is) is
  for steps that change the engine. When OpenCE's next build is merged here, the pack step stops at the files whose hashes changed and the owner or I read them before `--accept-upstream`.

## Process

- Work happens on the branch `wasm-port` of this repository, in small commits, with the Claude co-author line. The shell is changed on `main` of `emupedia-shell` in small commits of its own habit. Nothing is pushed
  without the owner saying so. During work `wasm/shell` points at the local checkout; a step that changed the shell pushes the shell first and then records the commit here.
- `wasm/` belongs to this repository and is not proposed to OpenCE: it carries a GPL-2.0-or-later submodule and Emupedia's own notice that an AI wrote it, and OpenCE's pull request rules (size, reviewer's guide,
  the README style) are not applied to it. OpenCE's merges into `main` need no care for it, since it is new files only.
- OpenCE's AGENTS.md governs `source/` and `port/`; no step 1 change is in them. Settings that a later step adds in `port_config.c` follow its rules (a default, an environment variable, a comment, the README table).

## Licences

The page is the shell's (GPL-2.0-or-later) and OpenCE's (AGPL-3.0-or-later). "Or later" lets the combination be conveyed under the AGPL, as the shell's own README says of its GPL 3 parts. The packed site's
`licenses.txt` gets the shell's licence and the shell's key drawings' credit (Kai Noack's, public domain) next to OpenCE's. The new files of `wasm/` carry the repository's licence.

## Risks

- **SDL 3 and the SDL kit.** The kit's audio hook was made for SDL 2's script processor and a 1024-frame callback. SDL 3's backend may ask for another size, or play on another thread. A check of step 1; if it
  fails, the kit gets an SDL 3 variant (a change in the shell), or the master volume is set by the game's own `audio.volume`.
- **Hooking `app.js` from outside.** Nothing in it is a hook. The stage must exist before `createHalo` takes the canvas, and the page must learn that the game started or ended without `app.js` telling it. The
  ways are the `hidden` attribute of `#game`, the options object that `app.js` passes (through `window.HaloP2P.attach(options)`, called by `app.js` before `createHalo`), and the global `createHalo`. If none is
  good enough, `app.js` is forked and the tripwire kept: the first way of building the page.
- **Two pointer lock paths** (`app.js`'s click handler and the shell's `capture.js`), and Escape and Tab (`app.js` stops the page's Tab, and the shell stops the bar's own keys).
- **Frames from shared memory.** Word 0 of `web_state()` counts the frames the game shows; if the game stops counting while menus are up, the FPS counter shows 0. Checked in step 1.
- **Effects.** Not possible from outside; the owner may decide they are not worth a change in the engine.
- **The wasm is 22.7 MB.** (About 6 MB since the game's pictures moved to `halo.data`.) OpenCE mirrors its own on jsDelivr and names the copy in `version.json`. That is OpenCE's hosting and not ours: our site serves the wasm from GitHub Pages (`wasm/README.md`, "Publishing").
- **Firefox.** OpenCE runs in it; the shell was tried in Chrome only.

## My calls (the owner has not decided these)

1. The folder is `wasm/`, with the shell at `wasm/shell`, as in the other games (OpenCE has `port/web`, which is not touched).
2. The page reuses OpenCE's `app.js` and the other scripts unchanged, with a tripwire, and forks a file only when a step needs to.
3. Step 1 changes no engine file; step 2 may, and is decided then. The only changes outside `wasm/` in step 1 are the shell's `frames` and `effects` options (both optional: the other games are unchanged).
4. The output is `dist/emupedia-halo/` (`dist/` is ignored).
5. Fullscreen asks the browser for Escape only.
6. The test maps are the owner's own, in the ignored `assets/maps`.
7. The branch is `wasm-port`, as in the other Emupedia ports (Quake II, Half-Life, Raptor, Tyrian): `main` stays what OpenCE has, the work is on `wasm-port`, and it is what GitHub shows and serves once it is pushed and made the default.
8. The step order above: saved games export and import in the bar, which OpenCE's page has as an Export button only, is step 4; the launcher's button stays until then.
9. A first page that is plain; the look of the game's menu is for step 4 and the owner's say.
10. The shell id is `halo`.
11. The page has **no visit counter**: OpenCE's Umami tag is not copied, because it would count Emupedia's visitors in OpenCE's statistics and send them to a third party. If the owner wants Emupedia's
    own counter, it is one line of the page's `index.html`.
12. `wasm/` stays in this repository; it is not offered to OpenCE.
13. Capture mouse on click is on by default and is the shell's own setting; the game bar has a Controls section in step 1 for it and for Raw input.
14. The shell's Ask before closing is stopped by the page when the game ends or stops, so that the game's own Quit and the fatal sheet's Reload do not ask (see above).
15. The baseline is build 534's release zip, which is the same as this checkout.

## Left for later (the owner's say, at the step named)

- Step 2: is an engine export acceptable in this fork? OpenCE's AGENTS.md wants a departure from the stock game to be a setting, off by default, and small pull requests; a fork that diverges is harder to
  merge. The alternative is a page that offers only what the launcher can set before the game starts (`--HALO_*` arguments).
- Step 3: whether screen effects are wanted enough for an in-engine pass.
- Step 4: the address the page is served from and how it is published. Settled: GitHub Pages serves `docs/`, which is packed and committed by hand (`wasm/README.md`, "Publishing"). OpenCE's `build.yml` and its mirror of the wasm are upstream's and are not used.

## Left to the builder

- How the page notices `#game`, builds the stage before `createHalo`, and ends the stage when the game ends.
- The markup and style of the page, and the text of its About.
- The details of the pack step, the checks and their `--data` handling, and the layout of the shell files that are packed.
- The test for the speed comparison and how it is run.
