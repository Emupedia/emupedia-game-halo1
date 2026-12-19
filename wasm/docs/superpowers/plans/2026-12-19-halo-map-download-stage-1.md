# Halo map download, stage 1 (the launcher) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player with no disc opens the launcher, downloads `ui.map` and the maps they choose from the addresses that a manifest names, one whole map at a time, and presses Play.

**Architecture:** Page only. A manifest (`maps.json`, in the page's folder) says what each map is, where it is and the SHA-256 of every 4 MiB chunk. A module worker fetches a map in ranges, verifies each chunk, writes `maps/<name>.map.partial`, renames it, and rewrites `maps/.complete` last, so `data-guard.js` and OpenCE's `refreshData()` work as they are. A page module draws the list and the buttons and holds the storage lock. OpenCE's files are not changed.

**Tech Stack:** Browser modules and a module worker (OPFS sync access handles, Web Locks, `fetch` ranges, `crypto.subtle`), `node:test` with fakes, `wasm/shell-check.mjs` for the real browser.

**Spec:** `wasm/docs/superpowers/specs/2026-12-19-halo-map-download-design.md` (stage 1; stage 2, the lobby request, is not in this plan).

## Global Constraints

- Only `wasm/` changes. Nothing under `port/`, `source/`, `docs/` or `wasm/upstream.json`; OpenCE's `app.js` is read, never edited. New page code is a module in `wasm/web/` (the packer copies every file there; `page.test.mjs` fixes the `<script>` tags, so no new tag: `boot.js` imports the module, and the worker is `new Worker('map-download-worker.js', { type: 'module' })`).
- Style of the neighbouring files: tabs, plain comments that say what and why, no local paths, folder names, account names or hardware in any committed text.
- Manifest: `{ build: string[], chunk: 4194304, maps: { "<name>.map": { bytes, base, parts?, sha256: string[] } } }`. A part is a whole number of chunks except the last. `base` is absolute, or relative to the manifest's own address.
- Storage: maps in `maps/<name>.map`; in progress `maps/<name>.map.partial`; the sign `maps/.complete` is `{"files":[...],"bytes":n}` with `bytes` the sum of the named files' sizes, and it is written last. A whole file is never fetched again or overwritten; files the old sign names (a disc copy's maps and `loading.tga`) are kept.
- Lock: the download holds `HaloMapStorage.lock(HaloMapStorage.GUARD)` (exclusive, as an import does) from the first byte to the end, and releases it on every exit.
- Tests: `node --test "wasm/test/*.test.mjs"` needs no network, no Chrome and no maps; a test that makes a folder removes it. It is 123 passing now and stays green after every task. The browser check follows `wasm/README.md` (hidden desktop, real GPU, capped frame rate, muted, nothing left in Temp).
- Commits: by path, as Emupedia-Bot, ending with the Co-Authored-By line; a commit is made only when the owner says so, so each task's last step waits for that.

## Review Focus

- **A server that ignores `Range`** (answers 200 and the whole file to a resume): the bytes must not be appended to the partial file twice. Test in Task 2.
- **The tab closed in the middle, then reopened:** a partial file with a torn last chunk, or a chunk that no longer matches, resumes from the last whole chunk that does. Task 2.
- **No room** (`estimate()` too small, or a write that throws `QuotaExceededError`): a message with the figures, no half file left, the sign untouched. Task 3.
- **A disc copy is already there** (24 maps and `loading.tga`): the list says all ready, nothing is fetched, and a later download keeps every file the old sign names. An unreadable sign is rebuilt from the files. Task 3.
- **Another tab holds the game or an import:** the lock is busy; the button says so and nothing is written. A manifest that is not there leaves the launcher exactly as it is now. Task 5.

---

### Task 1: The manifest in the page's folder, and its reader

**Files:**
- Create: `wasm/web/map-manifest.js`
- Test: `wasm/test/map-manifest.test.mjs`

**Interfaces:**
- Produces:
  - `parseManifest(value: unknown): { build: string[], chunk: number, maps: Map<string, MapEntry> }`, throwing `Error('maps.json: <what>')`. `MapEntry = { name: string, bytes: number, base: string, parts: number[] | null, sha256: string[] }`.
  - `filesOf(entry: MapEntry): { file: string, bytes: number, offset: number }[]`: the stored files in order (`<name>.000`, `.001`, ... or the one whole file), with each one's offset in the map.
  - `addressOf(manifestUrl: string, entry: MapEntry, file: string): string`.
  - `mapForQuery(manifest, query: string | null): string | null`: the `?map=` value (`bloodgulch` or `levels\a10\a10`) to its file name (`a10.map`) when the manifest has it, else null (`app.js`'s `prepareInit` makes the level name the same way).
  - `neededFor(manifest, query): string[]`: `['ui.map']` followed by that map's file when there is one.

- [ ] **Step 1: Write the failing tests** (`map-manifest.test.mjs`, on a made-up manifest, `fixture-manifest.mjs`): it parses to 24 maps, every `sha256.length` is `ceil(bytes / chunk)`, nine maps have `parts` and their sum is `bytes`, every `base` is an https address that ends in a slash; `parseManifest` rejects each of: chunk 0, a name with a slash, parts that do not add up, a part (not the last) that is not a multiple of the chunk, a hash count that is wrong, a hash that is not 64 hex digits, no `base`; `filesOf` gives `a10.map.000`... with offsets 0, 33554432, ...; `addressOf('https://h.test/p/maps.json', entry, file)` resolves a relative `base` (`data/x/`) and keeps an absolute one, with or without the trailing slash; `mapForQuery` for `bloodgulch`, `levels\a10\a10`, `levels\test\carousel\carousel`, `custom_maps\x`, `../x`, `''` and null.
- [ ] **Step 2: Run** `node --test wasm/test/map-manifest.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `map-manifest.js`.** The manifest itself is `wasm/web/maps.json`, a file of the page's folder that git ignores.
- [ ] **Step 4: Run** the file, then the whole suite. Expected: PASS, 123 plus the new tests.
- [ ] **Step 5: Commit** (when the owner says so): `wasm/web/map-manifest.js wasm/test/map-manifest.test.mjs wasm/test/fixture-manifest.mjs`; subject "Halo: the map manifest is a file of the page, with a reader".

### Task 2: Fetching one map

**Files:**
- Create: `wasm/web/map-download-core.js`, `wasm/test/fake-opfs.mjs` (a fake private storage: directories, files with `getFile()`, `createSyncAccessHandle()` (`getSize`, `read`, `write`, `truncate`, `flush`, `close`), `removeEntry`, and `move` that a test can take away; it can be made to throw `QuotaExceededError` after N bytes)
- Test: `wasm/test/map-download-core.test.mjs`

**Interfaces:**
- Consumes: `filesOf`, `addressOf` of Task 1.
- Produces:
  - `class DownloadError extends Error` with `kind: 'network' | 'bytes' | 'room' | 'header' | 'stopped'`.
  - `sha256Hex(bytes: Uint8Array): Promise<string>` (`crypto.subtle`).
  - `downloadMap({ directory, entry, manifestUrl, chunk, builds, fetch, sha256 = sha256Hex, onBytes = () => {}, shouldStop = () => false }): Promise<void>`: `directory` is the `maps` folder's handle. Writes `<name>.map.partial`, then `<name>.map`; on success the partial is gone.

- [ ] **Step 1: Write `fake-opfs.mjs` and the failing tests.** A map of a few chunks with a real 0x800-byte header (as `split-maps.test.mjs` makes one) stored whole, and in parts; chunk 1024, parts of 4096, so no test is large. The fake `fetch` answers from the stored files, honours `Range` (206) or ignores it (200), and can fail. Tests: (1) a fresh download of a map in three parts equals the source, makes one request for each part with no `Range`, and leaves no partial; (2) a partial with two whole chunks and 100 stray bytes is cut to two chunks and asks `Range: bytes=<n>-` of the right part; (3) a partial whose second chunk was flipped resumes from the first; (4) **a server that ignores `Range`**: the partial is cut back to the start of that stored file and the file is read whole, with no byte twice; (5) a wrong chunk is fetched again, three tries, then `bytes` naming the map and the chunk, the partial holding only good chunks; (6) a 404 and a thrown fetch are `network` with the status in the message and the partial kept; (7) a header that `isMapHeader` refuses, or a build not in `builds` (the manifest hashes made over that header) is `header` and the partial is removed; (8) `shouldStop` true between chunks is `stopped`, the partial kept; (9) with no `move`, the file is copied and the partial removed; (10) `QuotaExceededError` on a write is `room`; (11) `onBytes` is called with a non-decreasing count that starts at the resumed offset.
- [ ] **Step 2: Run** `node --test wasm/test/map-download-core.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `downloadMap`.** Read each stored file's body with `response.body.getReader()`, gather it into chunk-sized buffers, hash each with `sha256`, write it with the sync handle, `flush` at each chunk. On resume, re-hash the whole chunks already in the partial file against the manifest before continuing. A status 200 where a range was asked starts that stored file again. Rename with `FileSystemFileHandle.move()` where it exists, else copy in chunk-sized blocks.
- [ ] **Step 4: Run** the file and the suite. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): `wasm/web/map-download-core.js wasm/test/fake-opfs.mjs wasm/test/map-download-core.test.mjs`; subject "Halo: fetch one map in ranges, checked chunk by chunk and resumable".

### Task 3: Several maps, the sign and the room

**Files:**
- Modify: `wasm/web/map-download-core.js`
- Test: `wasm/test/map-download-core.test.mjs`

**Interfaces:**
- Consumes: `downloadMap`, `DownloadError` of Task 2; `parseManifest` of Task 1; `checkData` of `data-guard.js`.
- Produces:
  - `haveMaps({ root, manifest }): Promise<Set<string>>`: the manifest's maps that are in `maps/` with the manifest's length.
  - `readSign(maps): Promise<{ files: string[] } | null>`: null when absent or not readable.
  - `downloadMaps({ root, manifest, manifestUrl, names, fetch, sha256, estimate = () => navigator.storage.estimate(), onProgress = () => {}, shouldStop }): Promise<{ fetched: string[], files: string[], bytes: number }>`. `onProgress({ file, done, total, index, count, doneAll, totalAll })`.

- [ ] **Step 1: Write the failing tests.** (1) After `ui.map` the sign exists and names it; after the second map it names both, `bytes` is the sum of the files' sizes, and `checkData` says `good` on the result; (2) `ui.map` is fetched first whatever the order of `names`; (3) a map that is already whole is not requested; (4) **a disc copy**: the old sign's files (`loading.tga`, all maps) stay in the new sign, no whole file is touched; (5) an unreadable sign (`{`) is rebuilt from the files that are whole in the manifest's list; (6) **no room**: `estimate` short by a byte, or the fake storage throwing `QuotaExceededError`, is `room`, with the figures in the message, no partial left and the sign as it was; (7) the second map failing leaves the first whole and named in the sign, the failed one partial; (8) a name that is not in the manifest is refused before anything is fetched; (9) the sign never names a `.partial`.
- [ ] **Step 2: Run.** Expected: FAIL, `downloadMaps` is not exported.
- [ ] **Step 3: Implement** the three functions. The sign is written by `truncate(0)`, `write`, `flush` and `close`, once after each whole map. The room needed is the bytes still to fetch (less what the partial files hold) and 64 MiB over.
- [ ] **Step 4: Run** the file and the suite. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the two files; subject "Halo: download maps one after another, keep the sign true and stop when there is no room".

### Task 4: The list's words and the worker

**Files:**
- Create: `wasm/web/map-download-view.js` (pure), `wasm/web/map-download-worker.js`
- Test: `wasm/test/map-download-view.test.mjs`

**Interfaces:**
- Consumes: `neededFor` of Task 1; `DownloadError.kind` of Task 2.
- Produces:
  - `formatSize(bytes): string` (the rule of `app.js`'s `formatBytes`: `1.86 GB`, else whole `MB`).
  - `listRows(manifest, have: Set<string>): { file: string, label: string, size: string, state: 'ready' | 'missing', group: 'menus' | 'multiplayer' | 'campaign' }[]` (`ui` first, then multiplayer by name, then campaign: names that begin `a`, `b`, `c` or `d` followed by two digits).
  - `chosenText(manifest, have, chosen: string[]): string` ("Download 2 maps, 44 MB"; "Nothing to download" when empty).
  - `statusText(manifest, have): string` ("ui.map and 2 maps (57 MB) are ready; 22 more can be downloaded", "All 24 maps are ready").
  - `needsText(manifest, have, query): { files: string[], text: string }` (what Play lacks: `ui.map` and the `?map=` map).
  - `progressText({ file, done, total, index, count }): string` ("Downloading bloodgulch.map (2 of 2): 12 of 21 MB").
  - `messageFor(error: { kind, message }): string`, one sentence for each kind that says what to do (a `network` error: check the connection and press Download again, it continues where it stopped).
  - The worker: a module worker; receives `{ type: 'download', manifest, manifestUrl, names }`, posts `{ type: 'progress', ...onProgress }`, `{ type: 'done', fetched, files, bytes }` or `{ type: 'error', kind, message }`; receives `{ type: 'stop' }`. No logic of its own.

- [ ] **Step 1: Write the failing tests** for each pure function above (the examples in the Interfaces are the assertions; add the empty and the all-ready cases, a name that is not in the manifest in `needsText`, and each `messageFor` kind).
- [ ] **Step 2: Run.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the view functions and the worker (the worker is tested in Task 6, in the real browser).
- [ ] **Step 4: Run** the file and the suite. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the three files; subject "Halo: the words of the map list and the download's worker".

### Task 5: The launcher's list and buttons

**Files:**
- Create: `wasm/web/map-download.js`
- Modify: `wasm/web/index.html` (a hidden block in `#data-panel`, a hidden row under `#play-note` in `#play-panel`), `wasm/web/style.css` (rules, every one under `#launcher`), `wasm/web/boot.js` (start it beside `dataGuard`)
- Test: `wasm/test/map-download.test.mjs`, `wasm/test/page.test.mjs` (the new ids and the import in `boot.js`)

**Interfaces:**
- Consumes: Tasks 1, 3 and 4; `window.HaloMapStorage.lock/GUARD`; the launcher's `refreshData()`.
- Produces: `mapDownload(env): Promise<{ stop(): void } | null>` with `env = { ui, manifestUrl, query, loadManifest, getRoot, lock, startWorker, refresh, persist }`. It answers null, and touches nothing, when `loadManifest` finds no manifest. `ui` is the adapter: `show(rows)`, `setChosen(text, enabled)`, `setStatus(text)`, `setProgress(text, fraction | null)`, `setBusy(boolean)`, `setNeeded(text | null)`, `onDownload(fn)`, `onNeeded(fn)`. `domUi(document)` makes the real one. New ids: `download-block`, `download-list`, `download-chosen`, `download-start`, `download-status`, `download-progress`, `download-needed`, `download-needed-start`.

- [ ] **Step 1: Write the failing tests** with a fake `ui`, a fake worker, a fake lock: (1) no manifest: `mapDownload` answers null and `ui` was not called; (2) the list shows the maps with `ready` for those in `maps/`; (3) ticking maps and pressing Download takes the lock, starts the worker with `ui.map` first, shows progress, calls `refresh()` once at the end, and releases the lock; on a worker error too; (4) **the lock is busy** (`lock` rejects): the message from `messageFor`, no worker, the button usable again; (5) `?map=bloodgulch` with no data: the needed row offers "Download ui.map and bloodgulch.map (35 MB)", and it starts the same download; with both present, the row is hidden; (6) while busy the Download buttons and the disc import controls are disabled, and `#play` is too; `refresh` is not called until the end, so that the launcher cannot enable Play halfway; (7) no automatic start: when it ends the note says "Press Play" and nothing clicks Play; (8) `persist` is asked once, before the first byte. `page.test.mjs`: the new ids are in `index.html`, the block is `hidden`, and `boot.js` imports `./map-download.js` and starts it with `globalThis.refreshData`.
- [ ] **Step 2: Run.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `mapDownload`, `domUi`, the markup (a heading "Download maps", a short line saying that the maps can be downloaded, the list with check boxes, the buttons, a progress bar made like `#import-progress`) and the style; start it from `boot.js` in its own `try`, so that a failure is logged and leaves the launcher as it is. It does not write `#data-status` (the guard reads it) or `#play-note` (the launcher owns them).
- [ ] **Step 4: Run** the files and the suite. Expected: PASS.
- [ ] **Step 5: Commit** (when the owner says so): the files above; subject "Halo: the launcher lists the maps and downloads the ones the player chooses".

### Task 6: The browser check and the documents

**Files:**
- Modify: `wasm/shell-check.mjs` (a case and the data server's `Range`), `wasm/README.md`, `wasm/docs/superpowers/specs/2026-12-19-halo-map-download-design.md`
- Test: the case itself

**Interfaces:**
- Consumes: everything above; `splitMaps` and `formatManifest` of `test/split-maps.mjs`.
- Produces: the case `downloads the maps a level needs, through the service worker` (runs alone with `--only=downloads`).

- [ ] **Step 1: Write the case.** Write `ui.map` and `bloodgulch.map` from `--data` into the served copy of the site with `splitMaps` (`partSize` 8 MiB, `splitOver` 15 MB, so that Blood Gulch is stored in parts), and write the manifest there with a relative `base`: the requests are then same-origin, through `sw.js`, as they will be on a site that serves the maps. Empty the page's `maps` folder, load `?map=bloodgulch`, and check: the block is shown, the needed row offers both maps, Download shows progress, afterwards `.complete` names the two files with the right sizes, no `.partial` is left, the launcher's line says ready, and Play starts the level (frames above 60). Then a second load asks for nothing, and Delete data empties `maps/`.
- [ ] **Step 2: Run it first without the page's module** (`--only=downloads` on the site as packed before this plan). Expected: FAIL, no `#download-block`.
- [ ] **Step 3: Pack** (`node wasm/pack-web.mjs --site=build/web/site`, or the site this checkout last built), **run the case.** Expected: PASS. Run the whole check once afterwards (it copies the maps back in), and count the entries `scoped_dir*`, `chrome_*`, `shell-chrome-*` in the Temp folder before and after: unchanged.
- [ ] **Step 4: Documents.** `wasm/README.md`: the Layout table gets the new files, a paragraph in Notes says how a download works and what it never touches, and the Use section names `--only=downloads`. The spec: stage 1's text now says what was built (a button for the maps a level needs, not Play, which the launcher disables without data; the sign's rule; no auto-start, because the click's user activation is gone after a long download), and the status line says stage 1 is built.
- [ ] **Step 5: Commit** (when the owner says so): the three files; subject "Halo: a browser check of the map download, and its documents".

---

## Rulings in this plan (they differ from the spec's words)

1. **A button for the needed maps, not a Play that downloads first.** The launcher disables Play while there is no data, and taking over its click is fragile (`joinServer` calls `play()` itself). The Ready to play panel gets its own button, and Play stays the launcher's.
2. **No automatic start after a download.** A download takes longer than a click's user activation lasts, and the game's sound and pointer lock want one. The note says "Press Play". Cost if wrong: one more click.
3. **The page's own line, `#download-status`,** says what is ready; `#data-status` stays the launcher's, because `data-guard.js` reads it.
4. **`refreshData()` is called once, at the end** (also after a failure that left maps), not after each map: it would enable Play halfway through a download.
5. **The manifest is `wasm/web/maps.json`** so that the packer carries it like the page's other files, with no packer change.
6. **A module worker** (it imports the core), not a classic one.
7. **An unreadable sign is rebuilt from the files** that are whole according to the manifest; a disc copy's other files are only kept when the old sign could be read.

## Rulings made while building

1. `DownloadError` has a sixth kind, `storage` (a file another download has open, or a storage failure that is not a full disk); the launcher adds `busy` for a lock that another tab holds. `messageFor` has a sentence for each.
2. A `room` error removes that map's partial file (it would hold the space that is short); `network` and `stopped` keep it for a resume.
3. The sign lists the manifest's whole maps first, then the other files of the old sign that are still there.
4. The worker is sent the manifest as read from JSON and parses it itself. The view module has `filesToFetch` besides the functions named above, and the launcher's adapter has `reveal`, `chosen`/`onChoose` (the check boxes) and `onStop`; the ids are `download-block`, `-list`, `-status`, `-progress`, `-bar`, `-text`, `-start`, `-stop`, `-needed` and `-needed-start`.
5. The list's labels are the file names without `.map`: the game's own names for the maps are not in the manifest.
6. `refreshData()` is called only when the worker ran.
7. The browser case is the last one and runs on a second origin of the check's server (`127.0.0.1`), so the maps of the other cases stay in the page's storage. It is not run as part of the earlier cases because it needs a page of its own. The check declines every dialog by design, so Delete data (a `confirm`) is not exercised there.
9. The minors of the review were handled afterwards: a copy that fails leaves no half file and the whole partial stays; the sign is written over the old one, then cut, and none is written when no map is there; a Stop is seen between maps and after the checked part; Content-Range is checked only where the browser can read it (documented); Play is stopped while the maps come; the list follows the launcher's line; the browser case also tries Delete data and Play during a download.
8. Four things in `wasm/shell-check.mjs` were found while comparing runs and are fixed there: every run starts with an empty browser cache (the profile stays between runs, and a page checked before was handing its `boot.js` to the next page); `--only` takes several texts separated by `|`; a failure prints the page's error lines and says whether the panel is hidden; and the check's "the panel is open" test now matches the shell's (not hidden, not fading out, with a size), which removes an intermittent failure of "a setting changed behind the bar moves its row" (2 of 6 short runs before, 0 of 6 after).
