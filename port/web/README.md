# The web build

The web build runs the game in a web browser, as WebAssembly. It is the
same game and platform layer as the Linux build, with the OpenGL ES renderer
of the Android build drawing through WebGL 2. Play it at
<https://halocombatevolved.com/>: each [release](../../README.md#publishing-a-release)
is published there (and as `halo-web-release.zip` in the release,
for your own server).

The site serves no game data. The page copies the `maps/` folder out of your
own Xbox disc image of Halo: Combat Evolved into the browser's storage for
the site. **Custom maps** separately imports your Custom Edition files and
Halo 1 MCC package folders. Importing uploads nothing.

## What it needs

- A desktop browser: Chrome or Edge, or Firefox. Safari 17 or later may
  work. The page checks what it needs and says what is missing, including
  Web Locks for coordinating storage between tabs.
- A 64-bit browser that gives the page 2.1 GB of memory (the Xbox's memory
  window is at its top: "How it operates"). Desktop browsers do; a phone's
  may not (the page says so), and iPhones are untried.
- About 3 GB of the browser's storage: the maps (about 2 GB), and the
  game's copies of the maps it played (up to about 800 MB, as on the Xbox's
  hard disk), and the disc image (`.iso` or `.xiso`) on the computer.
- The site over https (or `localhost`): the game's threads need
  `SharedArrayBuffer`, and so a cross-origin isolated page. GitHub Pages
  cannot send the headers for that; the site's service worker adds them, so
  the page loads once more on the first visit.

## Game data

1. Open the site. The **This browser** panel lists the checks.
2. Under **Game data**, choose **Choose a disc image…** and select the disc
   image. The page reads it in place and copies `maps/` into the browser's
   storage (about a minute for 2 GB). **Choose a maps folder…** takes a
   `maps/` folder that an earlier extraction made (a desktop build's).
3. Choose **Play**.

Every map is checked as the game checks it before it is copied (its `head`
and `foot` signatures, the Xbox cache version and the build of a retail disc,
`01.10.12.2276`, or of the decompilation, `01.01.14.2342`). A disc image is
untrusted input: the reader checks every offset and size in it.

### Custom Edition and MCC imports

Under **Custom maps**, **Add CE files…** or **Add a CE folder…** accepts
Custom Edition `.map` files, including `bitmaps.map`, `sounds.map` and
`loc.map` from your CE installation. Files go into `custom_maps/`, separate
from the Xbox `maps/` directory. Maps requiring OpenSauce features are refused;
an inert OpenSauce header remains acceptable as in the native CE reader.

**Add an MCC package folder…** accepts one Halo 1 package, including its
required JSON metadata and supported referenced PNG previews. Map files
under `maps/` or `halo1/maps/` are flattened into
`mcc_maps/<package>/`; metadata keeps its relative paths. Local map-only
folders are valid without JSON, previews or Workshop attribution. The folder
name defaults to a valid Workshop ID from `ModInfo.json`, otherwise the
selected folder's name; you can supply a different portable name. Generated
`dl_<hash>` download names are reserved.

Manual imports never replace existing files or package folders. Choose a
new MCC package name for a different version. **Cancel import** waits for
the worker to remove its unfinished files. After an interrupted import,
recovery runs before the next import or game; malformed records or unrelated
files are retained and reported instead of recursively deleted. Close games
in other tabs before importing or deleting data. Multiple game tabs can
coexist; each holds a shared storage guard, while page imports require it
exclusively. The existing Xbox and mod importers retain their own copy
policies behind that same guard.

Selections are bounded to 4,096 files and 16 GiB in total; each file must
fit within 2 GiB minus one byte. MCC packages contain at most 1,024 maps
and 64 campaign missions. Required JSON is at most 256 KiB per file; missing
or malformed required metadata refuses the import. Optional PNGs outside
the supported 8-bit RGB/RGBA, non-interlaced, 2,048-by-2,048 and 8 MiB
limits use the game's placeholder. Header checks precede copying; the game
still validates tags and resources when loading. Import success alone does
not establish map compatibility.

Find maps through the existing CE/MCC menus. MCC campaign progression keeps
the existing `game.mcc_campaigns` opt-in. Importing does not enable it.
Host downloads retain the host/client sharing opt-ins and version prompts;
browser MCC publication uses a local journal because OPFS cannot rename a
package directory atomically. See the
[browser import and storage walkthrough](../../opence-docs/reading/browser_imports.md)
for ownership, recovery, quota and download details.

In the game, open [**Mods > Community Maps**](../../opence-docs/mods.md#community-maps)
to browse installed Custom Edition maps and refresh all sources by default.
Choose **Filters > Catalogue > Offline** and **OK** to use cached listings.
The web build downloads direct copies from FractumSeraph. A version
available only as a HaloNet ZIP requires a native build.

Downloads go into `custom_maps/Community Maps` by default. The launcher
counts loose maps and maps one folder deep when you return to the page.
**Manage > Remove** in the game removes one verified browser download.
Keep your own `bitmaps.map`, `sounds.map` and `loc.map` in `custom_maps`.

On the launcher, **Mods > Add a mod folder…** copies a [mod's](../../opence-docs/mods.md)
`mod.toml`, optional PNG, JPEG or BMP previews and `tags` folder into
`mods/` in browser storage. Adding a folder with the same name replaces that mod.
**Remove** deletes the selected mod. The folder's paths are
checked as it is copied (`mods-worker.js`). New mods start enabled. In
the game, use **Mods > Installed Mods** to change their order or turn
them off. The page asks how to handle conflicts at startup (`web_js_ask`).

The page asks the browser to keep the site's data. A browser that is short
of space may delete it otherwise; **Settings and data** says which. The
storage belongs to the site's address: `halocombatevolved.com` and the
repository's `github.io` address do not share it.

## Playing

The controls are the desktop builds' (refer to "Controls" in
[port/linux/README.md](../linux/README.md)), with these differences:

- Crouch is **C** only: a page cannot keep Ctrl+W (close the tab), Ctrl+S
  or Ctrl+D from the browser.
- A click on the game takes the mouse for aiming; **Escape** gives it back
  (the browser's rule). In the menus the mouse moves the menus' pointer.
- **Tab** stays with the game (the scoreboard, switching weapons).
- The **Fullscreen** button (top right) takes the page fullscreen. F11 is
  the browser's own.
- A controller works once one of its buttons is pressed: browsers show a
  page a controller only then.
- The sound starts at the first click or key press (browsers allow sound only
  then).
- On a touchscreen, the Android app's on-screen controls (a stick, the
  controller's buttons named by the profile's mapping, a swipe to turn) show
  in a game while no controller is connected (`input.touch_controls`:
  `auto`, `on`, `off`); the menus take taps. The phone vibrates with the
  controller's rumble where the browser lets it. There is no layout editor
  nor gyroscope aiming yet.

The game keeps `config.toml`, the saved games and profiles (`save/`) and
`debug.txt` in the browser's storage beside `maps/`. **Settings and data**
exports the saved games, the profiles and `config.toml` as a zip (not the
game's copies of the maps), downloads the log, and deletes the game
data. The game's own Settings screens have the settings that apply in a
browser.

### Playing together

**Over the internet**, as the Linux, Windows and Android builds play, and
with them: Multiplayer, Create Game > Internet hosts a game (PUBLIC lists it
in everyone's server browser), and Join Game > Server Browser lists the
public games, the native builds' and the browsers' alike. A game hosted here
shows its invite link at the top of the page, with a button that copies it:
the site's address with `?join=<code>`, which opens the site and joins the
game, and which a native build takes too (pasted, or on its command line);
the native builds' own `halo://join/` links work pasted into the address
after `?join=`. Network Setup's INTERNET PLAY turns it off.

The browser reaches each other machine of the game directly, over WebRTC
(its router permitting, as for the native builds: "Internet play" in
[port/linux/README.md](../linux/README.md)); a native build takes the
browser's WebRTC on its tunnel's port (port/linux/src/p2p_webrtc.c). They
find each other through the same public MQTT brokers, here over secure
WebSockets (EMQX's, HiveMQ's and Mosquitto's: the native builds' first broker
has none), with everything sealed as between native builds.

**In a room**: under **Play together**, **Create a room** makes a room and
its link (`https://halocombatevolved.com/?room=<secret>`): send it to your
friends.
Everyone who opens it is in the room, and the browsers of a room are as the
machines of one local network to the game: host a game under Multiplayer and
the others find it there, as system link games are found (up to 16
browsers). The link's secret is the room: anyone with it can come in.

The browsers connect to each other directly (WebRTC, through each one's
router with the help of the STUN servers internet play uses). To find each
other they post to a topic of the room on public MQTT brokers (EMQX's,
HiveMQ's and Mosquitto's, over secure WebSockets): the topic is named by a
hash of the secret and every message is sealed with a key derived from it,
so the brokers see nothing of the room. A network that lets no WebRTC
through (some company and school networks) keeps a browser out of rooms.

### Address parameters

For testing, the page's address takes:

| Parameter | Effect |
| --- | --- |
| `?room=<secret>` | Joins that room (32 hex digits); `?brokers=ws://host:port[,...]` uses other MQTT brokers (WebSocket listeners), for rooms and internet play, as the tests do. |
| `?join=<code>` | Joins that internet game once the game starts (an invite's 64 hex digits, as a `halo://join/` link ends). |
| `?set=NAME=value` | Sets a setting's environment variable (the settings table in [port/linux/README.md](../linux/README.md)); repeat it for more. `?set=HALO_GL_DEBUG=1` reports WebGL errors in the log. |
| `?menu=<screen>` | Opens a menu screen (`debug.menu_open`). |
| `?map=<level>` | Starts a level: `a10`, or `levels\test\bloodgulch\bloodgulch`. The page writes `init.txt` for it, and removes it at the next visit without `?map=`. |
| `?play` | Starts the game at once (when the game data is there). |
| `?coi=0` | Runs the build that has no threads (`halo-st.js`), for a page that cannot be cross-origin isolated: one inside another page, as a game window in a desktop that is a page of its own is. The page does so by itself when it finds that it cannot have threads; `?coi=1` keeps the threads whatever it finds. See "No threads". |

## No threads (`?coi=0`)

A page is cross-origin isolated, and so has `SharedArrayBuffer` and threads, only when every page above it
is. A game window inside another page is not, and a site on GitHub Pages cannot send the headers that
would make the page around it so; the game cannot start there (the launcher says that it needs a tab of
its own). The launcher then runs `halo-st.js`, a second build of the game that needs
no threads, in the page's own thread: when the address has `?coi=0`, and by itself when the page is found
not to be able to have threads, and in no other case. A page that is isolated keeps its threads, and so does
one that may still be isolated by its one reload (a first visit, which the service worker isolates). The
page cannot have threads when it is not a secure page or its browser has no service worker, when its worker
cannot be registered (a private window of Firefox: the page loads once more and then runs the build with no
threads), and when its worker serves it and it still is not isolated (the page around it is not).
`?coi=1` keeps the threads whatever is found. A site packed without the build with no threads has no
fallback (`pack-web.mjs --st-site` marks the page, `<meta name="halo-no-threads">`), and only `?coi=0` asks
for it there. It is the same game and the same sources
(`ninja web_st` compiles them again without `-pthread`, with `HALO_WEB_NOTHREADS`), and it plays the same
maps from the same storage.

- **The game's threads are fibers.** Emscripten's Asyncify suspends a stack and runs another; the cache
  file thread, the decompression thread, the input thread, the renderer's vertical blank clock and the
  others are such stacks (`web_fibers.c`), one running at a time, each when the one before it waits
  (an event, a lock, a sleep, the page). The C library's `pthread_*`, `nanosleep`, `sched_yield` and
  `emscripten_futex_wait` (which without threads returns at once) are replaced at the link
  (`-Wl,--wrap`), so that the platform layer and the game's sources are as they are.
  The main loop is the root fiber's own (the browser's timers would start an iteration while another fiber
  waits for the page): it runs one iteration for each of the page's frames, and gives the other fibers
  their turn in each iteration, whether or not it drew (a game that is loading draws nothing, and the
  thread that talks to the other machines would otherwise wait for the next frame that is shown). The wait
  for the page's frame is `web_js_next_frame` (`web_st_library.js`), which the link lists in
  `ASYNCIFY_IMPORTS`: Asyncify goes on at once past an import that it is not told of.
- **The files are read and written as before, by another route.** WasmFS's OPFS backend works without
  threads when its calls are awaited (Asyncify), but the page's thread cannot open a sync access handle,
  and Emscripten's stand-in rewrites a whole file for each write (a 4 MB piece of a 300 MB cache file took
  a quarter of a second). `opfs-worker.js` holds the handles instead, and each read, write and size is a
  message to it (`web_st_library.js`).
- **The page.** `wasm/web/coi-zero.js` runs before OpenCE's scripts and decides as above: when the
  build with no threads is to run it makes the launcher's checks pass (isolation, a memory that need not be
  shared), loads `halo-st.js` where `halo.js` was asked for, and does what `?play` asks after the game bar
  is in. The row of the threads in the launcher's checks says that the game runs without them
  (`wasm/web/framed-page.js`).
- **What it costs.** The wasm is about 27 MB (Asyncify), a second download for a visitor who uses it; the
  two builds cannot share objects. `version.json` does not name `halo-st.*`, so that the service worker
  keeps them for no one who has not asked.
- **Limits.** Only one thing waits at a time: a call from the page into the game (a socket's frame, an
  audio callback) must not wait, and a lock that a suspended fiber holds is not waited for there. Rooms
  and internet play (by an invite and from the server browser) were played between two browsers of this
  build, and between one and a browser of the build with threads, through a broker of their own.

## Updates

`version.json` names each build (a hash of the site's files, the build
number, the commit and the network version). The service worker keeps the
files of one build together, so that the site starts without the network.
When a new build is out, the page says so; **Update** downloads it whole and
reloads. Where `version.json` also gives its files' SHA-256 (`"sha256":
{name: hex}`, which a page that packs its own site may add), the files that
did not change are taken from the build kept instead of downloaded again.
The others are downloaded by their hash (`halo.js?v=...`) and checked against
it: a CDN in front of the site can keep the last build's `.js` for minutes
after a deployment, and a build is never kept with one of those.

A packed page may also carry the game with no threads, whose hashes
`version.json` gives apart (`"single": {name: hex}`). The service worker keeps
it with the build from the first time it is played, and brings the new one
with an update. If the site already has a newer build when it is first played,
the page asks for an update first.

The game's pictures, fonts and menus are not inside the program: the build
puts them in one pack in `halo.data`, the data file that the page loads with
it (`tools/embed_assets.py --web-pack`), and `web_art.c` reads the pack into
memory before the game starts. They are most of what a build would otherwise
be, and they change seldom, so an update that keeps them downloads far less.
The pictures that only another platform's menus name are left out.

## Limits

- No system link with the native builds on a local network (a browser has
  no UDP): they play over the internet, as invites and the server browser
  find them ("Playing together"). Split screen works.
- Internet play has no relay, as on the native builds: two machines whose
  networks let no direct connection through (some company and school
  networks block WebRTC) cannot play together.
- Custom Edition and MCC maps retain their native format limits and
  unsupported-feature checks. Import storage tests do not substitute for
  gameplay and networking tests.
- No Bink videos (as on the other ports).
- The browser's WebGL 2 is OpenGL ES 3.0 without its 3.1 and 3.2 additions:
  the visibility tests (lens flares) report whether anything was drawn, a
  frame late; supersampling and SMAA are not offered (FXAA and MSAA are).
- Performance depends on the browser's graphics: Chrome and Edge are the
  fastest. A software renderer (no graphics acceleration) is very slow.
- A browser links a GPU program the first time the game draws with it, which
  stops a frame. The programs recorded for the stock multiplayer maps and
  campaign levels (`port/assets/shader_list`) are linked ahead: a level's
  first ones before its first frame, the rest a few a second. That adds a
  couple of seconds to a level's start. Custom maps and anything not recorded
  still stop for their programs until the browser has them cached.
- A browser can take the game's graphics away (a driver reset, waking from
  sleep, too many 3D pages). The game then stops, silent, and the page says so
  with a button to reload; it does not rebuild the picture in place. Saved
  games and settings stay as they were. A browser that gives no graphics at
  the start gets the same page message, not a loading notice that never ends.

## Building

Install Emscripten 6.0.10 with [emsdk](https://emscripten.org/docs/getting_started/downloads.html):

```sh
git clone https://github.com/emscripten-core/emsdk.git ~/emsdk
~/emsdk/emsdk install 6.0.10
~/emsdk/emsdk activate 6.0.10
source ~/emsdk/emsdk_env.sh
```

Then, in the repository:

```sh
python configure.py            # finds emcc on the PATH, else ~/emsdk's (--web-emcc PATH)
ninja web                      # build/web/site/
ninja web_st                   # build/web_st/site/: halo-st.js, the build for ?coi=0 ("No threads"), with its own objects
python tools/web_serve.py      # http://localhost:8000/
```

The first build fetches SDL 3.4.16's source and builds it as an Emscripten
port (`port/web/halo_sdl3.py`, its hash checked), once. `configure.py
--release` makes the release build (no assertions checked); the debug build
stops at the first failed assertion, which the page shows with the log.

`tools/web_serve.py` serves the site with the isolation headers, byte ranges
and no caching; `--as-github-pages` leaves the headers out, so that the
service worker isolates the page as on GitHub Pages; a folder argument
serves another site (a `halo-web-*.zip` from a release, say).
`python tools/ci_build.py web release` makes the site in
`dist/halo-web-release/`, as CI does.

### Tests

MCC-specific commands below apply to the companion implementation, not this
documentation-only branch. `mcc_storage.mjs` is in its focused regression subset;
`map_import.mjs` is retained in the
[full source archive](https://github.com/chestahh/GulchCE/blob/1db929c5e34101a45f644436e031016b5584c7bf/port/web/tests/map_import.mjs).
See the [reading guide](../../opence-docs/reading/README.md#scope-and-provenance) for
the tested revisions and which coverage was submitted upstream.

```sh
node --test "port/web/tests/*.test.js"   # importers, storage, launcher, service worker
node port/web/tests/map_import.mjs chromium firefox  # real manual import workers/OPFS, synthetic headers
node port/web/tests/mcc_storage.mjs chromium firefox # real WasmFS MCC staging, synthetic bytes (needs emcc)
python -m pytest -q tools/test_web_build.py  # the build's graph, version.json, the sockets, the menus
node port/web/tests/smoke.mjs dist/halo-web-release  # the site in a headless Chromium (Playwright)
node port/web/tests/rooms.mjs dist/halo-web-release  # two browsers in a room (and mosquitto)
node port/web/tests/webrtc_native.mjs chromium firefox  # the native builds' WebRTC with browsers
node port/web/tests/internet.mjs build/web/site <maps folder>  # internet play with the Linux build
```

The smoke, rooms and internet browser tests answer the optional public
analytics script with empty JavaScript. Their local page checks therefore
do not depend on the analytics service responding. The site's normal
analytics and the tests' service-worker isolation checks are unchanged.

`map_import.mjs` checks raw imported bytes, campaign metadata, optional
preview omission, no overwrite, persistence across reload, cancellation and
same-origin game/import guards. `mcc_storage.mjs` exercises journal visibility,
flush failures, interrupted writes, uncertain callback outcomes and recovery
through the actual WasmFS backend. Both use isolated browser contexts and
remove their synthetic fixtures; neither launches a playable map. Set
`WEB_MAP_IMPORT_RESULTS` or `WEB_MCC_STORAGE_RESULTS` to retain their JSON
reports.

`web_map_download.test.js` builds the request for a map (`web_map_download.c`)
the same way, around a fake page, and `web_map_download_library.test.js` runs its
JavaScript half with fakes.

`web_art.test.js` builds the generated tables of the game's pictures, fonts
and menus with their loader (`web_art.c`), with the pack preloaded as the
build has it, and reads every file back through the tables (it skips without
emcc).

`web_settings.test.js` builds the setting mailbox with emcc (`WEB_EMCC`, or
`emcc` on the PATH; it skips without) around fakes of the engine's functions,
and runs it with node: the names and values it takes and refuses, the
128-byte texts' bounds, the order of the answer, and when a game is paused.

`web_fibers.test.js` builds the build with no threads' fibers (`web_fibers.c`) and its wait for the page's
frame (`web_st_library.js`), with the build's own Asyncify flags, around a main loop that shows no frame, and
runs it with node (it skips without emcc): the loop waits for the page's frame in each iteration, and a
thread it started goes on.

The smoke test serves the site as GitHub Pages does, checks that the page
isolates itself and passes its checks, and starts the game with an empty
maps folder, which gets as far as looking for the menus' map. The rooms test
starts a local broker and two browsers that join one room and connect. A
game between two browsers needs the maps: two pages of the same build with
the multiplayer maps imported, one opened with
`?room=<secret>&set=HALO_NETWORK_TEST=host:bloodgulch` and the other with
`?room=<secret>&set=HALO_NETWORK_TEST=join` (`debug.network_test`,
port/linux/NETCODE.md), play one and log every player's state each second.

The WebRTC test builds `port/linux/src/p2p_webrtc.c` (with `posix_dtls.c`
and Mbed TLS) for this computer around one connection, which a browser's
data channel opens as signalling would have it; the browser sends it
messages of every size, which come back, then again with a tenth of the
datagrams lost each way. The internet play test needs the maps (`ui.map`
and the multiplayer maps, which each browser imports) and the Linux build
(`build/linux/opence`), and plays three games through a local broker: two
browsers by invite, the native build hosting with a browser joining from the
server browser, and the reverse (`debug.network_test` `browse`,
`debug.network_test_public`).

Playwright's screenshots of the page in headless Firefox show the game's
canvas black (it is drawn by a worker); the game draws. Check Firefox headed,
on a virtual display.

## How it operates

The game is compiled for `wasm32`, an ILP32 target as the Xbox was (32-bit
`int`, `long` and pointers), with the ABI the other builds reproduce
(16-bit `wchar_t`, MSVC's extensions, common symbols, no fused
multiply-adds). `tools/web_build.py` writes the graph.

- **Code paths.** `HALO_WEB` and `HALO_GLES`: the OpenGL ES renderer, and
  what a browser does differently. Not `HALO_ANDROID`, which is the Android
  app (its touch overlay, its window, its files): in a browser, the menus,
  the mouse and the keyboard are the desktop's.
- **Memory.** The game expects the Xbox's memory window at `0x80000000`
  (`port/linux/src/platform.h`), 128 MB as on Android. The WebAssembly
  memory is made `0x88000000` bytes, so that the window is its top 128 MB;
  `port/web/src/web_memory.c` keeps the C heap below CE's fixed tag window
  at `0x40440000`, also leaving MCC's accepted fixed windows outside the
  allocator. Ordinary allocations share roughly 1 GiB with static data and
  thread stacks; converted map resources must fit that bounded space.
  When the heap is full, `malloc` gives `NULL` rather than aborting
  (`-sABORTING_MALLOC=0`, so that a map too large to convert is refused
  rather than ending the page). WebAssembly does not trap a write through
  `NULL` (address 0 is memory), so each allocation's result is checked:
  the renderer's own records (`d3d8_gl.c`'s `device_record_new`) stop the
  game with a message, and its buffers drop the draw.
  CE initialization follows loaded settings; its tag window is
  unavailable when `game.custom_edition` is disabled. `xbox_memory.c`
  clears a block where it would map fresh pages, and only remembers
  protection.
- **Threads.** Emscripten's pthreads, with `PROXY_TO_PTHREAD`: the game's
  `main` runs on a Web Worker, where it may block; the page's own thread only
  passes events. The game's canvas is moved to that worker
  (`OFFSCREENCANVASES_TO_PTHREAD`).
- **Frames.** A worker's canvas shows what was drawn when the worker returns
  to its event loop, so `main.c` runs one iteration of the game's loop for
  each of the browser's frames (`emscripten_set_main_loop`) instead of its
  own `while`. A halt stops the game (`abort`); the page shows the log.
- **Entry.** `web_main.c` is the program's `main`: it turns the page's
  `--NAME=value` arguments into environment variables, mounts the site's
  Origin Private File System at `/data` (WasmFS), and starts the game
  (`shell_xbox.c`'s `main`, renamed `halo_game_main`).
- **Calls.** WebAssembly calls a function only as its own type, where x86
  shrugged. The link fails on a direct call that does not match
  (`-Wl,--fatal-warnings`); the declarations were corrected. There is no
  link-time optimisation: LLVM's would turn calls whose parameter types
  differ only in width, which WebAssembly passes alike, into traps.
- **WebGL 2.** What the Android renderer needed of ES 3.0 the browser has;
  the rest:
  - No texture swizzle: textures are put in RGBA order as they are
    converted (`xbox_textures.c`).
  - S3TC only for 2D textures whose sides are multiples of 4: the others
    are decoded.
  - A vertex stride of at most 255 bytes: an immediate-mode draw uploads
    only the registers written since `Begin` (as every build does), and one
    that writes all sixteen (256 bytes a vertex) is drawn from an array for
    each attribute (`d3d8_gl.c`).
  - No feedback loops: a draw that samples the target it draws into samples
    a copy of it.
  - No blend of a constant color factor with a constant alpha one (the
    meters, as the ammo counters on the weapons): the source's factor is
    applied by the pixel shader instead (`nv2a_pixel_shader_key`'s
    `source_blend`).
  - No `glCopyImageSubData`, `glDrawElementsBaseVertex` or
    `glMemoryBarrier`: the ES renderer's blits and rebased indices. An
    index array drawn twice the same is kept rebased in a buffer of its own
    and drawn from there, not uploaded at each draw (`d3d8_gl.c`'s index
    cache).
  - Each call into WebGL costs a crossing from WebAssembly into the
    browser, so draws whose streams all come from the mirror bind a vertex
    array made for those places once (`d3d8_gl.c`'s vertex array cache),
    rather than pointing each attribute again. The renderer draws only from
    buffers, so Emscripten's emulation of client-side arrays (`FULL_ES3`),
    which wrapped every draw, is not linked.
  - Buffer writes are copies the browser orders with the draws, but WebGL
    on Metal (ANGLE, in Chrome and Safari on a Mac) first waits for the GPU
    to finish what was queued before when a queued draw reads the buffer.
    So each draw's vertices and indices go into a buffer that no queued
    draw reads: one of a pool for each frame of the ring, in sizes of 4 KB
    to 32 MB, written again only when that frame comes round again
    (`web_chunk_get` in `d3d8_gl.c`). Written after each draw into one
    buffer, as before, the frames waited for the GPU some 2000 times each.
    The index cache likewise has a buffer for each frame of the ring, and
    an array it keeps is written into one as that frame begins: written
    into a single buffer the moment it was kept, every few frames while a
    level was explored, each was a wait of 20 to 40 ms.
- **Memory watch.** WebAssembly cannot protect pages, so the textures'
  memory is watched by hashing it once a frame, as the Android host does
  under the x86 emulator (`port/web/src/web_memory_watch.c`,
  `port/android/host/host_watch_hash.c`). A page that has stayed the same
  for 30 checks is hashed every 60 frames, until the game locks it or a
  file is read into it (no other write into such a page was seen in a
  match).
- **Sockets.** `port/web/src/web_net.c` gives `posix.h`'s sockets inside
  the page: one machine with a loopback address and an address of its own
  network (`10.0.0.1`, or the room's); datagrams to either, or broadcast,
  reach the sockets bound to their port, and streams connect to the socket
  listening on theirs. Split screen (a network game over loopback) and the
  game's own start-up use them.
- **Internet play.** The native builds' (port/linux/src/p2p*.c), all of it:
  the invites, the signalling and its sealing, the server browser, the
  tunnel's sealed packets and KCP streams, the stand-ins the game's sockets
  reach peers through. Two things differ. A broker is a WebSocket URL, which
  `posix_resolve_ipv4` gives a stand-in address (198.19.0.x) and a stream
  socket connected to it is the page's WebSocket (`web_library.js`), the
  same MQTT bytes. And the tunnel to each peer is a WebRTC data channel
  (`port/web/src/web_p2p.c`, `site/p2p.js`): the page keeps a connection
  ready, whose ICE credentials, addresses (IPv4, and its own as mDNS names)
  and certificate's hash a request or an answer carries, and makes up the
  other end's description from what signalling told: a native build's is an
  ICE-lite agent and a DTLS server, whose credentials come from the
  session's secret; of two browsers, the host is the DTLS server. What the
  channel receives goes to the tunnel's socket from the connection's stand-in
  address (198.18.x.y).
- **Rooms.** The other browsers of a room have addresses of their own in
  `10.0.0.0/8`, which `net.js` chooses (and the game is started with:
  `HALO_WEB_ADDRESS`). What the game sends to one, or broadcasts, is a frame
  `net.js` carries over WebRTC: a datagram on a data channel that may lose it
  (unordered, not resent), a stream's opening, bytes and end on one that
  does not. What arrives, `web_net_receive` checks and hands to the sockets.
  System link and the netcode run unchanged on top, so the network version
  needs no change for it.
- **Left out.** The self-updater (the site updates itself), the disc image
  reader (the page's `xiso-worker.js` is), STUN, UPnP and Discord (a page
  reaches none: its WebRTC finds its own addresses), and the page-fault
  memory watch.
- **The page and the game.** The memory is shared, so the page reads and
  writes a few words of it itself (`port/web/src/web_shared.h`): the frames
  shown, whose count standing still while a map loads makes the page say
  so, and the touch controls' state, which `web_touch.c` hands the game as
  the Android host does (`touch_input.c`).
- **The setting mailbox.** A page that wants to read or set a setting, or to
  pause the game, writes a request into a second set of words
  (`web_settings.h`, found with `_web_mailbox`) that the game thread looks at
  once for each frame it shows (`web_settings.c`, from `web_frame_shown`),
  because the game's files are the game thread's and the page cannot call
  into it. The request is `set NAME VALUE` or `get NAME` in a 128-byte text,
  and a counter written after it; the answer is a status (done, no such
  setting, not allowed, a value that is not of the setting's type, set but
  not kept in `config.toml`), the setting's value as text, and the request's
  counter last. `set` does what the Settings screens do (`config_write`, and
  `platform_display_apply` for the display's), so a setting of audio,
  display, input or controls changes while the game runs, and a setting that
  the Settings screens changed moves the `config_changes` word the page
  watches. The window's own (`display.mode`, `fullscreen`, `resolution`,
  `window_size`, `window_scale`, `screen_width`) and every other section are
  refused. The page can also ask for a game played alone (a level of this
  machine, not a network game, a film or a cinematic) to be paused while its
  tab is hidden, and to take that pause up again; the game's own pause menu
  and the player's pause are never undone by it. Each request has one
  answer, and a page that gets none (the game shows no frames while it is
  loading, or hidden) gives up on its own.
- **A map the game asks the page for.** A game of this machine's own maps
  that is being set up, a host's pick in the lobby or a join, asks the page for
  a stock map whose file is not in the browser's storage
  (`cache_files_map_present` and `cache_files_give_time_to_precache`, through
  `map_page_download_poll` in `port/linux/game`). The request is
  `web_js_map_download` (`web_map_download_library.js`, an asynchronous proxy
  call), which gives the level's name to `Module.haloMapDownload(name, report, { ahead })`
  and writes the answer into words of the game's memory (`web_map_download.h`):
  the request's generation, set by the game, and the state the page reports
  (`fetching`, `done`, `failed` with a reason, `declined`, or `cancelled`). The game thread
  never waits: it says "not yet" to the precache while the page has the map,
  looks for the file again when the page says `done` (waiting a few seconds for
  the storage to show it), and, when the page declines (a page with no handler,
  no manifest or a map that is not in it), fails, or the file is never seen,
  tells the player at the main menu (the page's reason, or the game's own "You
  don't have the map") and leaves the network game, as when a map from the
  host fails: it never goes on to the precache of a map that is not there,
  which ends in the damaged disc error. A request for another map replaces the
  first; the first's answer is ignored. A Custom Edition or MCC map is never
  asked for, and nothing is sent to other machines. A level that is chosen by
  name (the menu's Campaign, `?map=`, the next level of a campaign) whose map
  is not in the storage asks the page for it too (`map_page_download_level_start`,
  called by `main_change_map_name` and `main_setup_connection`): the answer is
  start now, wait or go back. While it waits, the change of level stays
  pending, the menu is held (not faded; the frames go on) and the page's panel
  shows the map coming, with a Cancel button; the level starts when the map
  is whole and seen. A map that is not coming (the download failed, the page
  declines it, the file is never seen) goes back to the main menu with the
  page's reason or the game's own "You don't have the map ...", and does not
  touch a network game; a Cancel by the player goes back with no message, and
  picking the level again goes on from the partial file. A level named at
  start-up is begun again once the menu is up, because the menu's own load of
  the last level played replaces its name (`main_load_last_solo_map`); so is
  the campaign's next level when the level that was played ends with its map
  still coming: no menu is up then, so the game goes to the menu, and the level
  is begun anew there (no saved game taken, as before). While a
  campaign level is played (`main_change_map_name`, `main_setup_connection`),
  `map_page_download_prefetch_next` asks the page, ahead (`web_map_download_ask_ahead`),
  for the map of the level after it (a10, a30, a50, b30, b40, c10, c20, c40, d20,
  d40: `scenario_paths` of `main.c`) when it is not there, and forgets the
  request: the level start of that map reads the answer later. The setting
  `network.map_prefetch` (on) turns it off. The request has one more state,
  `cancelled`, which the game takes like `done`.
- **SDL.** SDL 3.4.16, the release the other builds use, built as an
  Emscripten port: windows, input, controllers and audio (an AudioWorklet).
  Its buffer is SDL's own size, not the desktop's 512 frames, which
  underran in browsers.

### Game source changes

Each is marked `port:` and guarded by `HALO_WEB` but where it corrects a
declaration or calls a function that answers "no" outside the web build:

- `main/main.c`: one iteration of the main loop per browser frame; a halt
  stops the game. `main_change_map_name` and `main_setup_connection` ask
  `map_page_download_level_start` before they start a level, and hold the menu
  while a map is coming (not guarded: the function answers "start now" in every
  other build); `main_load_last_solo_map` begins a level named at start-up
  again once the menu is up; both places that start a level call
  `map_page_download_prefetch_next` after it has loaded.
- `cache/cache_files.c`: `cache_files_map_present` and
  `cache_files_give_time_to_precache` ask `map_page_download_poll` for a map
  that this machine lacks (not guarded either), and `cache_files_map_file_present`
  is the open-and-close test they share.
- `cache/cache_files_windows.c`: the cache thread starts at a function of
  `CreateThread`'s type.
- `cseries/errors.c`: `debug.txt`'s lines go to the page's log too.
- `rasterizer/xbox/rasterizer_xbox_text.c`, `rasterizer_xbox_motion_sensor.c`,
  `rasterizer_xbox_plasma_energy.c`, `networking/network_game_manager.c`,
  `objects/object_types.c`: declarations given their definitions' types.

## Hosting

`.github/workflows/build.yml` builds the site in the `web` job, puts both
builds in the release (`halo-web-release.zip`, `halo-web-debug.zip`), and
the `pages` job deploys the release build to GitHub Pages: only from `main`,
only once every platform built and the release is out, and never cancelled
halfway. The Discord post has a Web field and the site's address.

The game's wasm, most of a build, does not come from GitHub Pages, which
serves 100 GB a month: the `pages` job pushes it alone in a commit of the
`web-wasm` branch (over the last one, so the repository keeps one copy),
checks that jsDelivr serves that commit's file
(`https://cdn.jsdelivr.net/gh/OpenCommunityEdition/OpenCE@<commit>/halo.wasm`,
with CORS, which GitHub's release downloads lack), and names it and its
SHA-256 in `version.json` (`"wasm": {"url", "sha256"}`). The service worker
fetches the wasm from there as it caches the build, checks its SHA-256, and
takes the site's copy only when that fails; the page loads `halo.wasm` from
the site as before, from the worker's cache. jsDelivr serves files of at most
20 MB from GitHub: a larger wasm comes from the site, and the step says so.

The page counts its visits with Umami (`https://nexus.mrbruh.com/app-state`
in `index.html`, which sets no cookies). The page being cross-origin
isolated, the script is loaded with `crossorigin="anonymous"`: its host sends
CORS headers, not `Cross-Origin-Resource-Policy`.

Once, an owner of the organization sets it up:

1. Organization settings → Pages → **Add a verified domain**:
   `halocombatevolved.com`. Add the TXT record GitHub shows
   (`_github-pages-challenge-OpenCommunityEdition.halocombatevolved.com`)
   at the DNS host (Cloudflare) and verify. This also frees the domain from
   another account's site that still claims it.
2. Repository settings → Pages → Build and deployment → Source: **GitHub
   Actions**.
3. Repository settings → Pages → Custom domain: `halocombatevolved.com`.
   The DNS records are there already (the four apex `A` records of GitHub
   Pages, `www` a `CNAME` to the apex), **DNS only** at Cloudflare, so that
   GitHub can issue its certificate; then tick **Enforce HTTPS**.
4. Nothing else: the deployment needs no secret, and the `github-pages`
   environment appears with the first one (give it no required reviewer).

Later, Cloudflare can serve the site (proxied, SSL *Full (strict)*) with a
response header rule adding `Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp` and
`Cross-Origin-Resource-Policy: same-origin`: the first visit then needs no
reload, and Cloudflare's cache takes GitHub Pages' bandwidth (100 GB a month;
a first visit downloads about 10 MB, compressed, most of it the wasm from
jsDelivr).

## Files

| File | What it is |
| --- | --- |
| `tools/web_build.py` | The `ninja web` graph |
| `port/web/halo_sdl3.py` | SDL 3.4.16 as an Emscripten port |
| `port/web/src/web_main.c` | The entry point: the page's arguments, storage mount and memory initialization |
| `port/web/src/web_memory.c` | The ordinary heap limit and CE tag-window initialization; MCC reservations remain in `port/linux/src/mcc_memory.c` |
| `port/web/src/web_mcc_storage.c`, `web_mcc_library.js` | MCC download publication, visibility, quota and bounded page requests |
| `port/web/src/web_net.c` | The sockets inside the page, the room's other browsers, and the brokers' WebSockets |
| `port/web/src/web_p2p.c` | Internet play's WebRTC connections |
| `port/web/src/web_memory_watch.c` | The memory watch by hashing |
| `port/web/src/web_gl_host.c` | The renderer's services for WebGL 2 |
| `port/web/src/web_stubs.c` | UPnP and an MSVC intrinsic |
| `port/web/src/web_shared.h`, `web_touch.c` | The words of memory the page reads and writes: frames shown, the touch controls' state |
| `port/web/src/web_art.h`, `web_art.c` | The game's pictures, fonts and menus, read from their pack in `halo.data` before the game starts |
| `port/web/src/web_settings.h`, `web_settings.c` | The setting mailbox: the page's `set` and `get` of a setting, and its pause of a game played alone |
| `port/web/src/web_map_download.h`, `web_map_download.c`, `web_map_download_library.js` | The request for a map that the game lacks: asked of the page, answered in words of memory |
| `port/web/src/web_library.js`, `web_pre.js` | The JavaScript halves: messages to the page, the brokers' WebSockets, the workers' errors |
| `port/web/src/web_fibers.c`, `web_fibers.h`, `web_st_library.js`, `port/web/site/opfs-worker.js` | The build with no threads (`ninja web_st`): the game's threads as fibers, its main loop, its files through a worker |
| `port/web/site/` | The page (`index.html`, `app.js`, `style.css`), touch controls, rooms and WebRTC; separate Xbox, CE, MCC and mod importers; `map-import-storage.js` and `map-storage-worker.js` own browser transactions; service worker, manifest and icons |
| `port/web/stamp_version.py`, `licenses.py` | `version.json` and `licenses.txt` |
| `port/web/tests/` | The tests above |
| `tools/web_serve.py` | A local server for the site |
