# Halo in EmuShell, step 1: the page and the shell. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A separate Emupedia page for OpenCE's web build, packed into `dist/emupedia-halo/`, with the game running inside EmuShell's game bar, and a shell change so that the bar suits a game that draws in a worker.

**Architecture:** `wasm/pack-web.mjs` takes a site folder that OpenCE built, replaces its `index.html`, `style.css` and `manifest.webmanifest`, adds `wasm/web/` (the shell's wiring) and the shell's files, and restamps `version.json`. OpenCE's `app.js` and every other launcher script are reused unchanged; `wasm/web/boot.js` hooks the shell in from outside, through `window.HaloP2P.attach(options)`, which `app.js` calls just before it starts the game.

**Tech Stack:** plain ES modules, Node 24 (`node:test` and `node tools/<name>.mjs` scripts), Python 3.12 (OpenCE's `port/web/stamp_version.py`), Chrome over the DevTools protocol (`tools/lib/chrome.mjs` of the shell), OpenCE's `tools/web_serve.py`.

**Spec:** `wasm/docs/superpowers/specs/2026-12-13-halo-emushell-design.md` (approved by the owner on 2026-12-13). Read it first: it holds the reasons, the facts about OpenCE's page and the owner's decisions.

## Global Constraints

- The folder is `wasm/`; the shell is the submodule `wasm/shell`; the output is `dist/emupedia-halo/` (`dist/`, `build/` and `assets/` are ignored); the branch is `wasm-port`; the shell id is `halo`.
- No edit to OpenCE's files (`source/`, `port/`, `tools/`, `.github/`, `docs/`). OpenCE's scripts reach the page unchanged. The only changes outside `wasm/` are in the shell repository, `<emupedia-shell checkout>`: the options `frames` and `effects`, both optional, so that Raptor, Tyrian, Half-Life and Quake II are unchanged.
- The page has no visit counter and loads no script from another origin. It keeps OpenCE's disclaimer that the project is unofficial. It adds no Halo art; it uses OpenCE's icons and fonts.
- `fullscreenKeys` is `['Escape']`. `capture` is `true` (Capture mouse on click is on by default). `sdl` is `true`. `effects` is `false` (a canvas whose control went to a worker cannot be read by the main thread, so a screen effect would draw black over the game).
- Test maps: the 24 Xbox maps, in this repository's ignored `assets/maps`. The baseline OpenCE site is build 534's release zip, unpacked into `dist/opence-534/`; it is this checkout's `HEAD` (`d75a850e`).
- Nothing is pushed. Check `git var GIT_AUTHOR_IDENT` before the first commit in each repository. Every commit message ends with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Commit subjects are plain sentences; in this repository they start with `Halo: `.
- Code in `wasm/` is plain ES modules with tabs, in the style of Half-Life's `wasm/web/` (read `emupedia-game-half-life1.git/wasm/web/shell-config.js` and `wasm/pack-web.mjs` once): comments say what and why in plain sentences. Browser checks run Chrome through the shell's `tools/lib/chrome.mjs` (`CHROME` names another executable) on an own profile, sound muted, never the owner's desktop.

## Review Focus

Failure modes the spec implies that no task's happy path exercises, most likely first. Each has a test in the task named.

1. **The shell cannot be loaded** (a missing file, an offline first visit). The launcher and the game must still work as on OpenCE's own page, with OpenCE's toolbar. Task 8: a check with `shell/` removed.
2. **The game ends or fails while the frame is fullscreen.** `app.js`'s fatal and ask sheets are outside the frame; they must be visible. Task 6: `endGame` leaves fullscreen.
3. **The first visit reloads once** (`sw.js` isolates the page). `boot.js` must run cleanly twice and leave one stage. Task 8.
4. **A saved choice of a screen effect** from a browser that once had one. It must be ignored, not drawn. Task 1.
5. **A `version.json` that is missing, empty or has HTML in its strings** (About is built from it). Task 6.

---

### Task 1: The shell's `frames` and `effects` options

Repository: `<emupedia-shell checkout>`, branch `main`. Work there, not in `wasm/shell`.

**Files:**
- Modify: `web/native.js` (`createNativeVideo`), `web/canvas-video.js` (`canvasVideoModel`, `bindCanvasVideo`), `web/canvas-shell.js`, `README.md` (the options table of "Games with their own canvas")
- Test: `tools/native-test.mjs`, `tools/canvas-video-test.mjs`

**Interfaces:**
- Produces: `createCanvasShell({ ..., frames?: () => number, effects?: boolean })`. `frames` is the game's own running count of frames drawn; the FPS counter shows the frames counted between two readings a second apart and does not wrap `canvas.getContext`. `effects: false` (default `true`) leaves out the Effects row and the display, and ignores a saved `<id>.effect`.
- `createNativeVideo(core, { frames } = {})` and `canvasVideoModel({ ..., effects = true })` and `bindCanvasVideo(core, { ..., effects = true })` take the same two.

- [ ] **Step 1: Write the failing tests**, in the files' own style (a `tests` object of named functions, fakes written there; read the existing fakes first):
  - native-test: `'with a frames source the counter shows the game's frames and does not wrap getContext'`: a fake canvas whose `getContext` is a spy; a fake `requestAnimationFrame` driven by hand at 144 ticks a second while `frames()` rises by 60 a second; after two simulated seconds `el.fps.textContent` and `el.stats.textContent` are `'60 fps'`, and `canvas.getContext` is still the spy.
  - native-test: `'without a frames source the counter is as it was'`: the existing behaviour is unchanged (an existing test may already say it; add one only if not).
  - canvas-video-test: `'effects: false leaves out the Effects control and keeps Brightness'`: `canvasVideoModel({ effects: false })` has no `id="effect"` and has `id="brightness"`; `canvasVideoModel()` still has both.
  - canvas-video-test: `'a saved effect is ignored when the game has no effects'`: `bindCanvasVideo` with a fake core whose `prefs.get('effect')` answers `'crt'`, `effects: false` and a `load` spy: after `start()` the spy was not called and no display was made.
- [ ] **Step 2:** Run `node tools/native-test.mjs` and `node tools/canvas-video-test.mjs`. Expected: the four new tests FAIL (not error).
- [ ] **Step 3:** Implement the two options in the signatures above and pass them through in `createCanvasShell` (`frames: options.frames`, `effects: options.effects !== false`). Add the two rows to the README's options table (what they are, in the table's style).
- [ ] **Step 4:** Run every check of the shell: `for f in tools/*-test.mjs; do node $f || break; done`, then `node tools/stage-check.mjs` and `node tools/raptor-reference.mjs` (read its header for the Raptor checkout it needs). Expected: all pass, as before this task.
- [ ] **Step 5:** Commit in the shell repository: `A game can give the shell its own frame count, and a game with no screen effects has no Effects row`.

---

### Task 2: The `wasm/` scaffold and the submodule

**Files:**
- Create: `wasm/package.json` (`{ "private": true, "type": "module" }`), `wasm/README.md`, `wasm/test/scaffold.test.mjs`, `.gitmodules` entry, `wasm/shell` (submodule)
- Existing, to be committed: the two documents under `wasm/docs/superpowers/`

**Interfaces:** Produces the folder layout of the spec's "Approach" section, and `wasm/shell/web/` at the commit of Task 1.

- [ ] **Step 1: Write the failing test** `wasm/test/scaffold.test.mjs` (`node:test`): `'the shell submodule has the frames and effects options'` reads `wasm/shell/web/canvas-shell.js` and asserts it contains `options.frames` and `options.effects`.
- [ ] **Step 2:** Run `node --test "wasm/test/*.test.mjs"`. Expected: FAIL (no such file).
- [ ] **Step 3:** `git switch -c wasm-port`; add the submodule from the local checkout (`git -c protocol.file.allow=always submodule add <emupedia-shell checkout> wasm/shell`), then set its URL in `.gitmodules` to `https://github.com/Emupedia/emupedia-shell.git` and run `git submodule sync`. (The pinned commit exists only locally until the owner pushes the shell: say so in the README.) Write `wasm/README.md`: the notice that an AI wrote it, as in `emupedia-game-half-life1.git/wasm/README.md`; the layout table of the spec; the commands of this plan as they come to exist.
- [ ] **Step 4:** Run `node --test "wasm/test/*.test.mjs"`. Expected: PASS.
- [ ] **Step 5:** Commit: `Halo: the wasm folder, with EmuShell as a submodule and the design and plan of the EmuShell page`.

---

### Task 3: The pack library: a site folder, its files, the ids

**Files:**
- Create: `wasm/pack/site.mjs`, `wasm/pack/upstream.mjs`, `wasm/pack/ids.mjs`
- Test: `wasm/test/pack-library.test.mjs` (fake site folders made in `os.tmpdir()`)

**Interfaces:**
- `checkSite(folder: string): { stamp: object, files: string[] }`: reads `<folder>/version.json`; every name in `stamp.files` must be a file of the folder, and every file of the folder that is neither `version.json` nor a dot file must be in `stamp.files`; otherwise throws an `Error` whose message starts `mixed site folder:` and names at most five offenders.
- `sha256Of(file: string): string` (hex).
- `compareUpstream(recorded: Record<string, string>, folder: string): { changed: string[], missing: string[] }` (names, sorted).
- `idsOf(html: string): Set<string>` (every `id="..."`), `missingIds(upstreamHtml: string, pageHtml: string): string[]` (ids of the first that the second lacks, sorted).

- [ ] **Step 1: Write the failing tests**: `'a site folder whose version.json names exactly its files is accepted'`; `'a file that version.json does not name, and a name with no file, are refused, with the names'`; `'a dot file (.nojekyll) is not counted'`; `'compareUpstream names the files whose hash changed and the ones that are gone'`; `'idsOf finds every id, and missingIds names those that the page lacks'`.
- [ ] **Step 2:** Run `node --test wasm/test/pack-library.test.mjs`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the five functions above, one module each as named.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit: `Halo: the pack step's checks of a site folder, of OpenCE's files and of the page's ids`.

---

### Task 4: `pack-web.mjs`

**Files:**
- Create: `wasm/pack-web.mjs`
- Test: `wasm/test/pack-web.test.mjs`

**Interfaces:**
- Consumes: Task 3's functions.
- Produces: `packSite({ site, out, web, shell, upstreamFile, acceptUpstream = false, record = false, stamp }): Promise<{ files: string[] }>` (`site`: OpenCE's site folder; `out`: the output folder; `web`: the page's folder, `wasm/web`; `shell`: the shell's web folder, `wasm/shell/web`; `upstreamFile`: `wasm/upstream.json`) and the command `node wasm/pack-web.mjs --site=<folder> [--out=dist/emupedia-halo] [--accept-upstream] [--record-upstream]` (`stamp` is injectable for tests; the default runs `python port/web/stamp_version.py --flavor <the site's flavor> <out>/version.json <every file but version.json>` with `HALO_BUILD_NUMBER` and `GITHUB_SHA` set from the site's own `version.json`, so that the build number and commit stay OpenCE's).

Behaviour, in order: `checkSite(site)`; the ids check (`missingIds(site/index.html, web/index.html)` must be empty); `compareUpstream` against `upstreamFile` (when not `record`: stop on a difference unless `acceptUpstream`, naming the files; with `record`: write the file instead, for every file of the site except `halo.js`, `halo.wasm`, `halo.data`, `version.json`, `licenses.txt`); the output folder is made empty; the site's files are copied except `index.html`, `style.css`, `manifest.webmanifest`, `version.json`; the page's `index.html`, `style.css`, `manifest.webmanifest` and the other files of `web/` are added; the shell's files are added under `shell/` (follow Half-Life's `wasm/pack-web.mjs` for which: the files that `canvas-shell.js` imports, dynamic imports with a string included, `style.css`, `keys/`, `sdl/`); the shell's `LICENSE` text and the credit of its key drawings (Kai Noack's, public domain; read the shell's README "Licence") are appended to `licenses.txt`; `version.json` is written by `stamp`.

- [ ] **Step 1: Write the failing tests** (a tiny fake OpenCE site, a fake `web/` and a fake `shell/web/` made in `os.tmpdir()`, `stamp` a fake that lists its inputs): `'a mixed site folder is refused'`; `'a page that lacks an id of OpenCE's index.html is refused, with the id'`; `'a changed upstream file stops the pack unless --accept-upstream, and the message names it'`; `'--record-upstream writes every file's hash but the build's own'`; `'the page's files replace OpenCE's index.html, style.css and manifest, and OpenCE's other files arrive byte for byte'`; `'shell files that canvas-shell.js imports, statically or by import("./x.js"), are packed, and one it does not import is not'`; `'licenses.txt keeps OpenCE's text and gains the shell's licence'`; `'the stamp is asked for every file of the output but version.json'`. One more test, skipped when `python` is not found: `'with the real stamp_version.py the version.json lists the output's files and sw.js could cache them'` (its `files` equals the output's non-dot files but version.json).
- [ ] **Step 2:** Run `node --test wasm/test/pack-web.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement `packSite` and the command line in `wasm/pack-web.mjs` (a thin `main` that parses the flags and prints the files and the build it packed).
- [ ] **Step 4:** Run it again. Expected: PASS. Then fetch the baseline: `gh release view build-534 --repo OpenCommunityEdition/OpenCE` for the web zip's name, download it, unpack it into `dist/opence-534/` and compare `halo.wasm`'s SHA-256 with `ea832481c812a9dfa5d6cdd025d59dbb8247aaeb11d309cc35bbe4ecc70a38f4`.
- [ ] **Step 5:** Commit: `Halo: the pack step, which turns a site that OpenCE built into the page's, and its record of OpenCE's files`.

---

### Task 5: The page

**Files:**
- Create: `wasm/web/index.html`, `wasm/web/style.css`, `wasm/web/manifest.webmanifest`
- Test: `wasm/test/page.test.mjs`

**Interfaces:** Produces the markup `app.js` needs: every id of OpenCE's `port/web/site/index.html`, the scripts in OpenCE's order (`touch.js`, `net.js`, `p2p.js`, `servers.js`, `map-import-storage.js`, `app.js`, classic) and then `<script type="module" src="boot.js">`.

- [ ] **Step 1: Write the failing tests**: `'the page has every id of OpenCE's index.html'` (against the file in this repository, `port/web/site/index.html`: `missingIds` is empty); `'the page loads OpenCE's scripts in OpenCE's order, then boot.js as a module'`; `'the page loads nothing from another origin and has no analytics tag'` (no `src=` or `href=` that starts with `http` on a `<script>` or `<link>`); `'#canvas, #touch, #starting, #invite and #toolbar are inside #game'`; `'the unofficial-project notice of OpenCE's footer is kept'` (the text "not endorsed by or affiliated with").
- [ ] **Step 2:** Run `node --test wasm/test/page.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Write the three files. The page is plain: the launcher's nine panels with OpenCE's texts (copy the markup's text, restyle the page: a title "Halo: Combat Evolved" with "OpenCE, on EmuShell" under it, links to OpenCE's source and Discord kept in About), a small stylesheet of your own for the launcher and for the sheets (`#ask`, `#fatal`, `#update`, `#starting`, `#invite`, `.toolbar`), and a manifest with the page's own name and OpenCE's icons. In the stylesheet `#game` is `position: fixed; inset: 0` as OpenCE's, with the shell's stage filling it and `#touch`, `#starting` and `#invite` above the stage and below the sheets (`#ask`, `#fatal`, `#update`).
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit: `Halo: the page, with OpenCE's launcher markup in a style of its own`.

---

### Task 6: The shell's wiring, the parts that are plain logic

**Files:**
- Create: `wasm/web/game-hooks.js`, `wasm/web/shell-config.js`
- Test: `wasm/test/game-hooks.test.mjs`, `wasm/test/shell-config.test.mjs`

**Interfaces:**
- `wrapGameOptions(options: object, onEnd: () => void): object`: changes `options.haloMessage`, `options.onAbort`, `options.onExit` on the given object and returns it. `haloMessage(kind, text)` calls `onEnd()` first when `kind` is 3 (the game's fatal error) or 4 (the player quit), then the original with the same arguments and its result; `onAbort(what)` and `onExit(status)` call `onEnd()` first, then the original. Every other member is left alone; a missing original is tolerated.
- `endGame({ shell, doc = document }): void`: `shell.stop()`, and `doc.exitFullscreen()` when `doc.fullscreenElement` is set (a rejection is swallowed).
- `aboutHtml(stamp: object | null): string`: the About block of the game bar: what the game is (OpenCE, the decompilation of the Xbox build; needs the player's own disc image; unofficial), and the build, commit (first 12) and network version from `stamp`, every value HTML-escaped; a missing or empty stamp says `unknown`.
- `webFrames(getGame: () => object | null): () => number`: word 0 of `web_state()` (`game.HEAPU32[game._web_state() >> 2]`), or 0 when there is no game, no `_web_state` or no `HEAPU32`.
- `haloShell({ canvas, mount, frames, stamp }): object`: the options of `createCanvasShell` for step 1: `id: 'halo'`, `canvas`, `mount`, `frames`, `effects: false`, `sdl: true`, `capture: true`, `fullscreenKeys: ['Escape']`, `stage: { label: 'Halo: Combat Evolved', about: aboutHtml(stamp) }`, `bar: { about: { label: 'About Halo', help: 'What this page runs, and which build.' } }`.

- [ ] **Step 1: Write the failing tests**: game-hooks: `'kinds 3 and 4 of haloMessage end the game before the original runs, and other kinds do not'`; `'onAbort and onExit end the game first and keep the original's result'`; `'members other than the three are the same objects'`; `'a missing original is tolerated'`; `'endGame stops the shell and leaves fullscreen only when something is fullscreen'` (fakes for `shell` and `doc`; a rejected `exitFullscreen` does not throw). shell-config: `'haloShell gives the step 1 options'` (the values above, exactly); `'aboutHtml escapes what version.json says'` (a commit of `<img src=x onerror=alert(1)>` appears as text); `'aboutHtml with no stamp, an empty one or null says unknown'`; `'webFrames reads word 0 of the game's memory and answers 0 without a game or without the function'`.
- [ ] **Step 2:** Run `node --test "wasm/test/*.test.mjs"`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement the five functions in the two modules named.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit: `Halo: what the page tells the shell about the game, and what ends the shell when the game ends`.

---

### Task 7: The test maps and the browser check (written first, red)

**Files:**
- Create: `wasm/shell-check.mjs`

**Interfaces:**
- The check, `node wasm/shell-check.mjs --site=dist/emupedia-halo [--data=assets/maps] [--only=<text>]`: starts OpenCE's `tools/web_serve.py <site> --as-github-pages --port <free>` (`WEB_SERVE_QUIET=1`), launches Chrome (`args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']`), and runs the cases below, each with its own fresh profile and a printed time; it stops the server and Chrome on exit and on error. It seeds the maps into OPFS by writing what `xiso-worker.js` writes in its folder mode (read it: the files' names, and the `.complete` marker `{ files, bytes }` that `app.js`'s `refreshData` reads). A test-only global, `window.emupediaHalo = { shell, options }`, is what `boot.js` (Task 8) sets for the check to reach the shell and the wrapped game options.

- [ ] **Step 1: Write `shell-check.mjs` with these cases** (a case is a named async function; assertions throw with what was seen):

  | Case | What it asserts |
  |---|---|
  | `isolates and finds every id` | after the first load and the one reload, `crossOriginIsolated` is true; the page logged no error; a `document.getElementById` wrapper installed before the page's scripts (`Page.addScriptToEvaluateOnNewDocument`) saw no lookup that answered null; exactly one `#stage` after the reload |
  | `imports the maps` | with the seeded maps, `#data-status` says the maps are ready and `#play` is enabled |
  | `Play starts the game inside the shell` | after `#play`: `#stage` has `#frame` with `#canvas` inside it (the id kept); no id occurs twice in the document; `#toolbar` is hidden; `#fatal` is hidden; the game's frame count (word 0 of `web_state()`) rises past 60 and `#starting` is hidden within 3 minutes; no page error |
  | `the panel has what the game has` | the settings panel has Controls (Mouse controls: Raw input and Capture mouse on click), Video, User Interface and About, and no Game section; Video has Brightness and no Effects, Scale or Scaler row (the shell's own order and any other section it adds, such as Sound with the master volume, are written down, not asserted) |
  | `the FPS counter is the game's` | with Frame rate counter set to the bar, its text is `N fps`, and N is within 25 % of the rise of word 0 over 3 s (and not the page's tick rate) |
  | `master volume and mute reach the game's sound` | volume 0 and Sound: off each put the SDL kit's gain at 0, and back; read `wasm/shell/web/sdl/audio.js` for what to read |
  | `brightness filters the canvas as shown` | Brightness 50 sets a `brightness(0.5)` filter on `#canvas`; 100 removes it |
  | `fullscreen takes the frame` | the bar's fullscreen button makes `document.fullscreenElement` the `#frame` (or the check records that headless Chrome refused, and says so) |
  | `a click locks the pointer once, and not with the setting off` | the check counts `Element.prototype.requestPointerLock` calls (the helper's replacement is wrapped), sets word 48 of `web_state()` to 1, clicks the canvas: one call, no error. With Capture mouse on click off: no call. The bar's Capture mouse button: a call |
  | `the game ending does not ask, and the page leaves fullscreen` | a `Page.javascriptDialogOpening` listener records any dialog; with the shell running, `emupediaHalo.options.haloMessage(4, '')` followed by a reload produces no dialog; a plain `location.reload()` while it runs does (the dialog is dismissed). A kind 3 message with the frame fullscreen leaves fullscreen and shows `#fatal` |
  | `without the shell the launcher and OpenCE's toolbar still work` | on a copy of the site with `shell/` deleted, the page loads, the launcher works, Play starts the game as OpenCE's page does, and `#toolbar` is visible |

- [ ] **Step 2:** Run `node wasm/shell-check.mjs --site=dist/emupedia-halo` after packing (`node wasm/pack-web.mjs --site=dist/opence-534 --record-upstream`, then the plain pack). Expected: `isolates and finds every id` and `imports the maps` pass (the page and the launcher exist); `Play starts the game inside the shell` and every later case FAIL, because `boot.js` does not exist. Commit: `Halo: the browser check of the page on the real engine`.

---

### Task 8: `boot.js`, until the check passes

**Files:**
- Create: `wasm/web/boot.js`
- Modify: `wasm/shell-check.mjs` and the tests only where a check turns out to be wrong (say what, in the commit)

**Interfaces:**
- Consumes: Task 6's four functions, `createCanvasShell` from `./shell/canvas-shell.js`, OpenCE's `window.HaloP2P.attach(options)`, `window.HaloNet.attach(game)`, `#game`, `#canvas`, `#toolbar`.
- Behaviour (the module, run once; everything in it is guarded so that a failure leaves OpenCE's own page working):
  1. Fetch `version.json` (a failure gives `null`).
  2. Replace `window.HaloP2P.attach` with a function that, on its first call, builds the shell with `haloShell({ canvas: #canvas, mount: #game, frames: webFrames(() => game), stamp })`, calls `shell.show()` and `shell.start()`, hides `#toolbar`, wraps the options with `wrapGameOptions(options, () => endGame({ shell }))`, sets `window.emupediaHalo = { shell, options }`, and then calls the original `attach` with the options. Any error in this is logged (`console.error`) and the original `attach` still runs, with `#toolbar` visible.
  3. Replace `window.HaloNet.attach` with a function that keeps the game module it is given (for `frames`) and calls the original.

- [ ] **Step 1:** Run the check (red since Task 7). Implement `boot.js` as described. Where the shell, `app.js` or the canvas does not behave as the design assumed (the order of `canvas.focus()` and the move into the stage; `#touch` over the bar; the SDL kit on SDL 3; two pointer-lock paths), fix it in `boot.js` or the page's CSS, and where a case needs more than that, write down what was found in the README's "Notes" and in the commit.
- [ ] **Step 2:** Run `node wasm/shell-check.mjs --site=dist/emupedia-halo` until every case passes; then `node --test "wasm/test/*.test.mjs"` and, in the shell repository, `node tools/stage-check.mjs` again. Expected: all pass.
- [ ] **Step 3:** Commit: `Halo: the game starts inside EmuShell, and the page works as OpenCE's does when the shell cannot be loaded`.

---

### Task 9: Speed, the README and the end of the step

**Files:**
- Create: `wasm/speed-check.mjs`
- Modify: `wasm/README.md`

**Interfaces:** `node wasm/speed-check.mjs --theirs=dist/opence-534 --ours=dist/emupedia-halo --data=assets/maps [--seconds=30]`: serves both on two ports, starts the game on each in a **visible** Chrome window on an own desktop (`launchChrome({ headless: false })`; real graphics card, no SwiftShader), waits for the menu, and prints the frames a second that word 0 of `web_state()` gives over `--seconds` for each, and their ratio. It exits non-zero when ours is below 0.95 of theirs (my call: a 5 % noise margin).

- [ ] **Step 1:** Write `speed-check.mjs`; run it twice (the second run is the noise estimate) and write both ratios down.
- [ ] **Step 2:** Finish `wasm/README.md`: what the page is, how to pack and serve it (`python tools/web_serve.py dist/emupedia-halo --as-github-pages`), the tests and checks with their commands, the notes from Task 8, the limits (Chrome only; the shell is not pushed so a fresh clone cannot fetch the pinned commit; no screen effects, why), and the list for the owner to try by hand: real pointer lock, real fullscreen, real sound, Quit from the game's own menu, a phone's touch controls, Firefox.
- [ ] **Step 3:** Run everything once more: `node --test "wasm/test/*.test.mjs"`; `node wasm/shell-check.mjs --site=dist/emupedia-halo`; `node wasm/speed-check.mjs ...`; the shell's tests. Stop any server or Chrome still running that this task started. Expected: all pass, and the ratio is reported.
- [ ] **Step 4:** Commit: `Halo: the speed comparison with OpenCE's own page, and the README of the EmuShell page`. Then use superpowers:finishing-a-development-branch (do not push or merge without the owner).
