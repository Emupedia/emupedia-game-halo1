# Halo: Combat Evolved in the browser, on EmuShell

> [!IMPORTANT]
> ## Slopcoded with AI
>
> The web page, the packing script, the checks, the tests and the documents in this folder were written by an AI (Claude, through Claude Code), with a human giving the
> directions. It was not written by hand and has had no human code review. The game is OpenCE, the Halo: Combat Evolved decompilation, which is other people's work (see the
> repository's [README](../README.md) and [AUTHORS](../AUTHORS.md)); so is [EmuShell](https://github.com/Emupedia/emupedia-shell).

This folder holds a separate Emupedia page for OpenCE's web build: the same game, with OpenCE's launcher (the browser checks, the maps downloaded one at a time, or copied from your own disc image where the site offers no downloads, custom maps,
mods, rooms and servers for internet play) and the game inside EmuShell's game bar and settings panel, as Half-Life and Quake II have it. OpenCE's own page (`port/web`) is not
changed: the pack step takes a site that OpenCE built, replaces its page, adds the shell, and leaves the launcher's scripts as OpenCE wrote them.

OpenCE's own documents are in `opence-docs/` on this branch (upstream calls the folder `docs/`), so that the repository's own `docs/` is free for the published site, as in the other Emupedia ports.

[`docs/superpowers/specs/2026-12-13-halo-emushell-design.md`](docs/superpowers/specs/2026-12-13-halo-emushell-design.md) is the design and the reasons;
[`docs/superpowers/plans/2026-12-13-halo-emushell-step-1.md`](docs/superpowers/plans/2026-12-13-halo-emushell-step-1.md) is the plan of the first of its four steps, which this folder is.

## What the game bar has

Fullscreen, Capture mouse, master volume and mute, the frame rate (the game's own count), and a settings panel with Video (Brightness), Sound, Controls (Mouse controls: Raw input and
Capture mouse on click), User Interface (UI scale, bar position, minimal bar, Ask before closing, the frame rate counter), How to play and About. Aspect ratio and saved games in the bar are the next steps of the design.

With the engine of this repository (it has the setting mailbox, step 2) the panel also has the game's own settings, the ones of its Settings screens, with the values those screens offer, and they move with
them when the player changes one there: Music and Sound FX (Sound); Frame rate, Scale and Field of view (Video, in Half-Life's order; see below); Mouse sensitivity, Vertical sensitivity, Invert mouse, Aim assist and Instant aim (Controls, Mouse
controls); Controller navigation, Auto button detection and the two stick dead zones (Controls, Gamepad controls); Show controls and Aim assist (Controls, Touch controls). A game played alone (a level on this machine: not the main menu, a network game, a film or a cinematic) is paused while the page is hidden, and says so ("Paused: click to
continue") when the page is shown; a click on the game takes up that pause, and only that: a pause of the player's own is left as it is.

The same engine gives the key screens (Controls, Keyboard controls, Redefine keyboard keys). They list the game's 24 actions, as its own Controls Setup screen groups them, with the two keys or mouse buttons that each
has. A click on a row waits for a key; the key is written in the game's `controls.<action>` setting (`web/halo-keys.js`, through the same mailbox), the one that its own Controls Setup screen reads. A key that another action has is taken from that action first (a key does one thing). Esc (the game's pause menu) and the keys that the browser or the system keep (F5, F11, F12, the Windows
key) are refused, with the reason. Reset the keys puts the game's own keys back, and How to play draws the keys that are bound now. The table of the actions and their start keys, and the names of the keys, are
checked against the engine's sources (`test/halo-keys.test.mjs`: the Controls Setup table, the settings' defaults, the names of SDL's keys), so a change of the engine's shows as a failed test.

Video has the rows of Half-Life's, in its order: Renderer, Frame rate, Aspect ratio, Scale, Scaler, Effects, Brightness, Field of view (where Half-Life has Gamma) and Performance mode. Renderer, Aspect ratio,
Scaler, Effects and Performance mode are grayed, and each says why in its bubble when the pointer is on it (the menu itself has no text about them). There are no screen effects, GPU scalers or widescreen filler. EmuShell draws them by copying the game's canvas every frame, and OpenCE gives its canvas to the thread that runs the game, so
the page cannot read it (`drawImage`, `texImage2D` and `createImageBitmap` give transparent black, `captureStream` gives no frames): the effects would be drawn black over the game. Brightness,
which is a filter of the canvas as it is shown, does work. The rows are put in that order by `rows.js` after the shell has made its own (`menu.video` gets the list with Brightness in it), so the shell is as it is.

## Layout

| Path | What it is |
|---|---|
| `web/` | The page: `index.html`, `style.css`, `manifest.webmanifest`, and the modules that wire the shell in (`boot.js`, `shell-config.js`, `game-hooks.js`) and give it the game's own settings and pause (`settings-link.js`: the client of the engine's mailbox; `rows.js`: the rows; `halo-keys.js`: the game's key bindings for the key screens and How to play; `auto-pause.js`), and the look at the game data (`data-guard.js`), and the maps that can be downloaded (`maps.json`, read by `map-manifest.js`; `map-download.js` for the launcher, `map-download-view.js` for its words, `map-download-core.js` and the worker `map-download-worker.js` for the download and the delete; `map-download-meter.js` for the speed and the time left; `map-download-game.js` for a map that the game asks for while it runs), the launcher's menu that follows the scroll (`menu-spy.js`; its masthead and background stay in place as it scrolls, Play together and Servers are one Multiplayer screen after Play, with Create server at the right of the Servers title and a Join server button at the right of each server (`servers-labels.js` says that where OpenCE's script writes Play here), and This browser is a row of Ready to play whose arrow opens its checks, which `browser-fold.js` opens for a browser that cannot run the game), and the game's icon (`favicon.ico` and `halo-icon.png`, the Halo: Combat Evolved icon of EmuOS, for the tab, the touch icon and the About block of the game bar) |
| `shell/` | EmuShell, a git submodule of [emupedia-shell](https://github.com/Emupedia/emupedia-shell) |
| `pack-web.mjs`, `pack/` | Turns a site that OpenCE built into the page's site (`dist/emupedia-halo/`), and checks OpenCE's files against `upstream.json`; `pack/not-found.mjs` makes `404.html`; `pack/build-folders.mjs` takes the folders of the machine that built OpenCE's site (`C:\Users\<name>\AppData\Local\Temp\...`) out of the two comment lines of `halo.js` that name a temporary file, the one change the pack makes to OpenCE's files |
| `upstream.json` | The SHA-256 of each file of OpenCE's site that the page reuses or replaces, for the build it was last checked against (build 534) |
| `shell-check.mjs`, `speed-check.mjs` | Checks on the real engine, in Chrome |
| `test/` | `node:test` tests that need nothing else |
| `docs/` | The design, the plans |

## Use

```sh
node wasm/pack-web.mjs --site=<a site that OpenCE built: build/web/site after ninja web, or the release's zip unpacked>
python tools/web_serve.py dist/emupedia-halo --as-github-pages        # http://localhost:8000/
node --test "wasm/test/*.test.mjs"                                    # the tests (Node 24); they need no other repository
```

The game's own settings in the game bar and the pause of a hidden page (step 2) need the engine of this repository, which has the setting mailbox (`port/web/src/web_settings.c`, `port/web/README.md`): build it with
`ninja web` (Emscripten 6.0.10) and pack `build/web/site`. A site that OpenCE's release built works too, with none of those rows.

`pack-web.mjs` empties its output folder first, so it takes only an empty folder or the folder of an earlier pack (one with a `version.json` and a `boot.js`), and never one that holds the site, the
page or the shell. It stops, and says why, when the site is a mix of two builds, when the page lacks an id of OpenCE's `index.html` (its `app.js` looks them up), and when a file of OpenCE's differs from
`upstream.json`: read what changed, then pack again with `--accept-upstream`, and with `--record-upstream` to record the new build's files. Writing `upstream.json` for another build of OpenCE
is `node wasm/pack-web.mjs --site=<its site> --record-upstream`.

The `version.json` that the pack writes gives the SHA-256 of each file it names, so that an update downloads only the files that changed (`sw.js`, `port/web/README.md`, "Updates"): the game's pictures,
fonts and menus are in `halo.data`, not in the program, and most builds leave them as they were.

A CDN in front of a site can keep a `.js` file for minutes after a deployment and not a `.wasm` (Cloudflare does), so that the last build's `halo.js` would run with the new `halo.wasm`, which does not
start. When a game starts, `web/engine-files.js` asks for the engine's files by the hash that `version.json` gives them (the kept build's where `sw.js` serves the page, else the site's, so that the hash in an address is always of the file answered at it), and `sw.js` asks by hash for every file that it downloads.

The game runs inside another page (a window of a desktop that is a page of its own, say), which cannot be cross-origin isolated and so cannot give the game threads, as the build with no threads, `halo-st.js`
(`ninja web_st`, Emscripten 6.0.10; `port/web/README.md`, "No threads"): with `?coi=0` in the address, and by itself when the page is found not to be able to have threads (`web/coi-zero.js` has the rules;
`?coi=1` keeps the threads). `--st-site=<build/web_st/site>` puts it into the pack beside OpenCE's game: `halo-st.js`, its wasm (27 MB) and data, and the worker that holds the game's files, and marks the page
(`<meta name="halo-no-threads">`) so that it may fall back to it; a pack without it has no fallback. `version.json` does not name the game's three files, which `sw.js` would keep for every visitor; it gives their SHA-256 apart (`single`). `sw.js` keeps them with a visitor's build from the first time that visitor plays without threads, and brings the new ones with an update, so that a build's page is not given another build's game. The pack's version covers them, so a change to them alone is offered as an update.

The checks need game data: the 24 Xbox maps (1.86 GB) in `assets/maps`, which is ignored (`--data=<folder>` names another folder):

```sh
node wasm/shell-check.mjs                                              # the page on the real engine: Chrome with a window on a hidden desktop, on the graphics card (--software: headless, on the processor)
node wasm/speed-check.mjs                                              # one-time: the game's frame rate here and on OpenCE's own page, in a Chrome with a window on the graphics card
```

The page downloads the maps that its manifest, `web/maps.json`, names. The manifest's source is not kept in this repository (git ignores it), and the pack puts the copy that is there into the site, so `docs/maps.json` is the one that the published page reads; `test/fixture-manifest.mjs` is a made-up one for the tests, and the design (`docs/superpowers/specs/2026-12-19-halo-map-download-design.md`) says what it holds.

`shell-check.mjs` serves the site as GitHub Pages does, so that OpenCE's `sw.js` isolates the page, copies the maps into the page's storage the first time (the Chrome profile `dist/shell-check-profile`
and the port stay between runs, because the storage belongs to the origin), and runs the cases in order on one running game. `--profile=<folder>` puts the Chrome profile elsewhere (Chrome fails in a folder whose path is long, as a work tree's can be). The cases `coi-zero-frame` (`?coi=0&play`) and `coi-fallback-frame` (`?play` alone, on a first visit, so that the frame loads once more and then falls back) run the launcher in a frame of a page with no isolation and see the game draw frames; they are skipped when the site has no `halo-st.wasm`. `framed-page` keeps the threads wanted with `?coi=1`. `--only=<text>` runs the cases whose name has the text (several texts, separated by `|`, run the cases of any of them: `--only='isolates|imports the maps|a setting changed'` is the quick way to one case that needs the page loaded). Each run starts with an empty browser cache, because the profile stays between runs and a file that an earlier run was given under the same name (the other page's `boot.js`) must not be what this run gets. `--only=downloads` is the case that downloads two maps through the service worker and plays Blood Gulch on them: it works on a second origin of the server (`127.0.0.1` for `localhost`), whose storage is its own, so the maps of the other cases stay where they are.

It runs Chrome with a window on a Windows desktop object of its own that is never shown (the shell's `tools/lib/chrome.mjs` does that), on the real graphics card, with the sound muted, the pointer lock
replaced and its input sent through the page only: nothing opens on the screen of the person running it or takes their focus, and the game is not drawn on the processor. `--software` runs the old way, headless
on SwiftShader, which takes every core. `--fps` (30 by default, 0 for none) caps the frames the game draws, through its settings `HALO_NO_VSYNC` and `HALO_MAX_FPS`: a check needs a few frames, not 144 a second.
The cases of step 2 ask the game for each of its settings after the panel's rows set them, count the frames at Frame rate 60 and 30, start the first campaign level through the page's own `?map=b30` and tell the page that it is hidden and shown (the events: a tab that Chrome has hidden stops its frames, and the page needs only to be told), press Escape for the game's own pause menu, host a game (`HALO_NETWORK_TEST`), and run OpenCE's own engine (`--release=<its site>`, `dist/opence-534` by default) in the page to see that it gets none of the rows. Options can also be given in `HALO_CHECK_ARGS`, for a wrapper that passes none.
To have a run verified (its windows on the hidden desktop and none on the screen, and who had the focus), start it with a wrapper that does that (the browser has `--halo-other-desktop` on its command line, to find it by)
and put `SHELL_CHECKS_SAME_DESKTOP=1` in the environment, so that Chrome starts on the wrapper's desktop; its last line then says so.

Both checks start Chrome with `--disable-extensions`, `--disable-component-update` and `--disable-background-networking`. Without them, a Chrome that starts on a profile it has not seen installs the extensions registered for the Windows user into the Temp folder (20 to 50 MB a launch), and a Chrome that is killed in the middle leaves them there. `test/temp-leftovers.test.mjs` fails if a script of `wasm/` that starts Chrome does not pass all three.

## Publishing

The site that GitHub Pages serves is this repository's `docs/` on the `wasm-port` branch. `.github/workflows/pages.yml` deploys it on a push that changes `docs/`, and not on any other (repository Settings, Pages, Source: GitHub Actions). It can also be run by hand from the Actions tab; after a very large push, such as a rebase, check that it ran, since GitHub's path filter reads only so many changed files. The site is a pack of the engine of this checkout, committed:

```sh
python tools/ci_build.py web release                                   # the engine, as CI's web job builds it (Emscripten 6.0.10): build/web/site
node wasm/pack-web.mjs --site=build/web/site --out=docs               # empties docs/ first, then writes the site
```

Pages cannot send the headers that the game's threads need; OpenCE's `sw.js` adds them, so the first visit loads the page twice. `docs/halo.wasm` is about 6 MB and `docs/halo.data`, the game's pictures, about 14 MB, which changes only when they do. Git stores the files that
did not change once, and packs the ones that did against the earlier ones; still, a build is committed when it is to be published, not on every change. OpenCE's own documents are in `opence-docs/`, not here.

**OpenCE's hosting is not ours.** `.github/workflows/build.yml` (its `pages` job, with the step "The wasm on jsDelivr") and `port/web/README.md` ("Hosting") came with the fork and describe how OpenCE publishes its own
site: from `main`, with `halo.wasm` mirrored on jsDelivr and named in `version.json`. None of that runs for this site. Our `version.json` names no mirror (`"wasm"`), so `sw.js` takes `halo.wasm` from GitHub Pages like every
other file, whatever the comment at its head says, and the 100 GB a month that Pages serves counts it.

`docs/404.html` is what GitHub Pages sends for an address that does not exist, so that a wrong or old link opens the game instead of GitHub's error page (the HTTP status stays 404). `pack-web.mjs` writes it from `index.html`, with the lines of `wasm/pack/not-found.mjs` first in its head: Pages serves the file at the address that was asked for, whatever its depth (`/repository/a/b/c/`), and the page's relative addresses would start in the wrong folder, so the lines walk up from that address until a folder answers for `boot.js`, make it the `<base>` and put the site's own address in the address bar (the query and the hash stay). It is not one of the files that `version.json` names, which `sw.js` keeps: only Pages asks for it. The address in the bar matters here: `sw.js` answers every address of the site with the page it has kept, and the page reloads itself once after it has installed `sw.js`, so a reload that started at the wrong address would build the page there. `test/not-found.test.mjs` runs the lines against made-up addresses, and checks that `docs/404.html` is what the packer writes.

## Notes

- **How the shell is put in.** `app.js` starts the game by giving `window.HaloP2P.attach(options)` the game's options just before `createHalo`, and gives `window.HaloNet.attach(module)` the game's module
  after it. `boot.js` wraps those two calls: the shell is built at the first one (its stage goes into `#game` and the canvas into its frame, before the canvas goes to the game's thread), and the module of
  the second is the source of the frame counter. If OpenCE renames either, `boot.js` says so in the console and the page is OpenCE's own page. A shell that cannot be loaded means `boot.js` is not run at
  all, and OpenCE's toolbar stays. `boot.js` is a module with many files, and a link with `?play` makes `app.js` start the game as soon as its checks are done, which from the service worker's cache is
  before `boot.js` is in: `game-after-bar.js`, run right after `app.js`, holds back the loading of the game's script until the page's modules have run.
- **The game data is looked at again.** OpenCE's launcher takes the maps in the browser's storage as complete when `maps/.complete` is there, which the importer writes last, and does not look at the maps
  again. A copy that is cut short after an earlier, complete one can leave that sign standing over maps that are short (the importer's removal of the old folder fails while a file of it is open, and its
  error is not looked at), and the launcher then says ready and the game stays black. `data-guard.js` checks what the sign says when the launcher says ready: every file is there, the files are as long
  together as the copy wrote, each map begins like an Xbox map, and `ui.map` is among them. When one is not so, the sign is removed, the launcher is asked again (`refreshData()` of `app.js`), and its line
  says what was wrong. A file that cannot be read at that moment (the game has it open in another tab) is not taken for a damaged one. It does not check the inside of a map: a map that has its full length
  and a good header but a wrong middle is not found. The fix that belongs in OpenCE's importer is to take the sign away before the copy and to stop when the old folder cannot be removed.
- **Maps downloaded.** With a `maps.json` in the site, the Game data panel lists the maps and downloads the ones that are ticked, one whole map at a time, from the addresses that the manifest names (`map-download.js`). A worker fetches each stored file in ranges, checks every 4 MiB chunk against the manifest's SHA-256, writes `maps/<name>.map.partial` (a stopped download continues from it, after the chunks in it are checked again), checks the header, renames it, and then rewrites `maps/.complete`, so the files that the sign names are always whole: `data-guard.js` and OpenCE's launcher need no change. A whole map is never fetched or written again, the files that a disc copy's sign names (the maps and `loading.tga`) stay, and a map of the other build that the importer takes (a disc copy of the beta) counts as there and is not replaced. A connection that gives no data for 30 s ends the download (what was verified stays), and a Stop that the worker has not answered in 5 s ends the worker. The download holds the lock that an import holds, asks for room first, and has the launcher look at the storage again (`refreshData()`) once, at the end. The list follows the launcher's line about the data (Delete data and an import change it), and a click on Play while the maps come is stopped with the reason. With no `ui.map` in the storage (the menus: the game has nothing to show without them) Play is the way to get it: the launcher's row says "Downloads on Play" in place of "Needed first", Play can be pressed, and pressing it downloads the menus (and the map that `?map=` names), with the progress and a Stop on the Ready to play screen, then presses the launcher's own Play, so the game starts by itself; the other maps come when the game asks for them. `app.js` is as OpenCE wrote it: `map-download.js` takes the click on Play ahead of the launcher's listener, and puts the row, the note and the button right again whenever the launcher has written them (an observer; deleting `ui.map` from the list brings this back). What `?map=` names, when `ui.map` is there, has a button of its own, and the Download buttons never start the game: the page says to press Play. Each map that is there has a Delete button: it asks first, takes the same lock, and has the worker remove the file (and its partial file), which also writes the sign again without the map (a page cannot write it); a file that the game or another tab has open makes it fail, with the reason, and the file stays. A site with no `maps.json` has none of this.
- **Maps the game asks for.** In a game that is being set up (the host's own pick in the lobby, or a join on a map this machine lacks), the engine asks the page for a stock map whose file is not in the storage (`Module.haloMapDownload`, which `boot.js` sets on the options that become the game's module, because a level named at start-up asks in the game's first moments; `port/web/src/web_map_download.h`). `map-download-game.js` downloads it as the launcher does, one map at a time in the order asked, under its own lock (`opence-map-download`), and tells the engine when the file is whole; the engine answers "not yet" to the precache and the join until then. The progress is a panel of the page's own (`#map-progress`, over the game, carried into the shell's frame): a bar, a line and a Cancel button. The line has the percent, the megabytes of the map's megabytes, the speed over the last 5 s and the time left ("Downloading a10.map   38%   66 of 174 MB   4.2 MB/s   26 s left"; "calculating..." in the first second and "waiting for data..." when no bytes come for 3 s; `map-download-meter.js` makes the numbers, and the launcher's own progress line says the same). Cancel ends the download that is out (what was checked stays in the partial file, and asking again goes on from it), tells the game, and hides the panel. A Custom Edition or MCC map is never asked for. A site with no `maps.json`, a map that is not in it and OpenCE's own page (which gives no handler) decline: the game says "You don't have the map ..." at the main menu and leaves the game, as a join on a missing map always did. A download that fails does the same with the reason, as the download of a map from the host does; the game's dialog has room for two lines of 28 characters (a longer text runs out of its frame), so it gets two short ones (`messageFor(error, true)`, with the browser's figures in them when the refusal was for room), and the console has the whole sentence. The browser's quota (`navigator.storage.estimate()`) is one for everything the site keeps, the maps, the game's own cache files (measured at about 750 MB in one browser, with the menus and a few levels) and the saved games, and 64 MiB must stay free for the game. When there is not that much room for the map that the game asked for, the worker removes whole maps of the manifest, the one written longest ago first, as many as it takes (`makeRoom` of `downloadMaps`): never `ui.map`, a map that is open (the game has the map of its level open) or a map of another build (the player's own copy), and only when that makes enough room; when it would not, nothing is removed, and the game says that the browser's storage is too small. The panel names the maps that were removed. The launcher's Download button never removes a map. A level that is chosen from the menu (or reached as the next level of a campaign, or named by `?map=`) whose map is not in the storage asks for it too: the menu waits, held and not faded, with the panel's bar, and the level starts when the map is whole (at the end of a level the game goes to the menu first, to wait there). A map that cannot be downloaded goes back to the menu with the reason, or with "You don't have the map ..." when the page declines it, and a Cancel goes back with no message. While a campaign level is played, the map of the next one is downloaded in the background (the panel says "Next level: a30.map"; the setting `network.map_prefetch` turns it off). The page downloads one map at a time in the order asked, so a level that is chosen waits behind a background download that is already running; Cancel ends the one that is running. The map comes from the launcher's list first.
- **Fullscreen.** The shell's fullscreen button takes its frame, where OpenCE's page takes `#game`, so the touch controls, the loading spinner and the invite link of a hosted game (which sit in `#game`
  beside the canvas) are moved into the frame (`moveLayers`), or they would not be seen in fullscreen.
- **The game ends.** The options that `app.js` gives the game are wrapped so that the shell stops, and fullscreen is left, when the game quits or fails: otherwise the shell's Ask before closing question
  would come up on the game's own Quit (`app.js` reloads the page), and `app.js`'s fatal sheet could not be seen over a fullscreen frame.
- **Sound.** The shell's SDL kit was made for SDL 2's script processor; OpenCE's SDL 3 backend is one too, and the master volume and mute reach it (a gain node on the connection to the speakers). Whether
  the wider buffers of the kit stop the dropouts under load is for the ear.
- **The shell's CSS.** The game bar and the settings panel look the same in every game, so nothing of the page's style may reach them. `shell/style.css` is linked first and sets rules for `html`, `body` and
  `main`; the page's own `style.css` comes after it, and every rule of the launcher in it is under `#launcher` (the layers it puts over the game are classes of their own that set their own font), and `body`
  gets no font, colour or size, which the shell's stage would inherit. `shell-check.mjs` has a case that builds the shell's stage on the launcher page and compares the computed style of every element of it, on
  the bar and on the panel's screens, with the page's `style.css` and without it (it needs no game).
- **Test handle.** `boot.js` sets `window.emupediaHalo = { shell, options, frames, game }` when the game starts; `shell-check.mjs` reads it.
- **The shell commit.** The commit that `wasm/shell` records has the two options that this page needs (`frames` and `effects`). It is on `main` of that repository, so a fresh clone of this one can fetch it.

## Limits

- Chrome only. OpenCE runs in Firefox, and the shell has been tried in Chrome only.
- The Chrome of the checks does not make the frame fullscreen (its desktop is not the one that is shown, and the built-in browser pane does not honour `requestFullscreen` either), so the fullscreen button, and the game bar staying over a fullscreen game, have not been seen working:
  what the code does when the game fails in fullscreen is tested without a browser (`test/game-hooks.test.mjs`).
- The pause when the page is hidden has been tried on the real engine with the page told that it is hidden (as above), not with a tab that Chrome hid itself: that is for a hand and a real Chrome.
- A click on Play before `boot.js` has loaded the shell's modules starts the game as OpenCE's own page does, with no game bar (`boot.js` could not wrap `HaloP2P.attach` in time). A player does not click that fast, the check waits for it.
- An action has two places for keys. The shell lists one empty row more than that for a game, and a key given there is refused with a message (nothing is written); a `maxKeys` option of the shell would hide that row.
- Only the settings that are listed above are in the game bar: the game's own Settings screens have the rest. The rows of the game's settings, the key screens and the pause of a hidden page need this repository's engine (see Use).

## To try by hand

Automation here has no real mouse, screen or ears. In a Chrome with the page open and the maps imported: a click on the game takes the pointer (and Esc lets it go); the fullscreen button takes the
whole frame with the bar; sound plays, and the volume and Sound: off change it; Quit from the game's own menu returns to the launcher without a question, and Ctrl+W or F5 while the game runs asks;
and, on a phone or tablet, OpenCE's touch controls still work with the bar. Then the same in Firefox.

## Licence

The page is under the licence of this repository (AGPL-3.0-or-later, see `LICENSE`), and uses EmuShell, which is GPL-2.0-or-later (`shell/LICENSE`); "or later" lets the two be conveyed together under
the AGPL.
