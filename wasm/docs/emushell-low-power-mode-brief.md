# Brief for an AI: a low-power mode for EmuShell's canvas games

Repository to change: the shell repository (`Emupedia/emupedia-shell`; EmuShell, `web/`). Not Halo's repository. Do not push; commit only if asked.

## What the code does today (read 2026-12-13, so check it still holds)

- `web/display.js` (the display over a game's canvas) copies the game's canvas **only while a screen effect or a scaler is chosen**: `tick()` returns at once when `effect` is null, and `hide()` says "the game's canvas shows as it is, and nothing is copied". The copy is `gl.texSubImage2D(..., source)` / `gl.texImage2D(..., source)` in `draw()`, once per animation frame, then a full-screen shader pass.
- `web/canvas-video.js` `applyFiller()` makes the **Widescreen filler** with `video.srcObject = el.canvas.captureStream()` and keeps it playing while `wide && ratio() > 0`. This is a second, continuous per-frame cost that is not behind the effect choice.
- A game that gives `effects: false` (Halo) never gets a display, so it copies nothing.
- So "skip the copy when nothing needs it" **already exists**. What is missing is a way to turn the expensive things off as a whole, for devices that cannot afford them.

## The feature

A **Performance mode** (name it as the bar's other rows are named; check `web/bar.js`, Video section, `describeVideo`) that, when on:

1. Forces no screen effect and no scaler (`display.hide()`), and greys out those rows with a help text saying why.
2. Turns the Widescreen filler off (stops the `captureStream` video, removes it) and greys out its row.
3. Keeps Aspect ratio, Scale (the game's own size) and Brightness (a CSS filter) working: they do not copy the canvas.
4. Is remembered in `prefs` (see `web/prefs.js`, as `framerate`, `aspect` and `wide` are).
5. Starts **off** by default. Optionally suggest it: when the measured animation frame rate stays under half of the display rate for 5 s while an effect or the filler is on, show a toast offering to turn it on. Never turn it on without being asked.

## Where to work

- Setting and its row: `web/canvas-video.js` (the model of controls and `applyFiller`, `watchLight`) and the Video section of `web/bar.js`. Follow how `wide` is a toggle: an element in the settings model (`el.wide`), `prefs.get/set`, `core.toggle`.
- The effects: `web/display.js` `show`, `hide`, `pause`, `resume`.
- Tests: shell tests are `node tools/<name>-test.mjs`. Add `tools/low-power-test.mjs` in the style of the neighbouring tests (read two first). Cover: mode on hides an active effect and the filler; mode off restores what was chosen (the previous effect and filler choice are kept, not lost); the choice survives a reload (prefs); a game with `effects: false` shows no Performance mode row.
- Two shell tests already fail for reasons unrelated to this (`canvas-video-test`, `scaler-test`: they need sibling repositories). Do not try to fix them; say they fail before and after.

## Rules

- The look of the bar and panel must not change for any game: reuse the existing row kinds (`toggle`, `go`), icons and help style. Check how the toggles are made and drawn.
- Every game that uses the shell must work as before with the mode off (it is off by default).
- Test without disturbing the user: any browser run goes on a desktop that is never shown (`tools/lib/chrome.mjs` starts Chrome on one), muted, capped frame rate, below-normal priority, and never the Playwright MCP browser tools.
- Report what you ran and what you could not run. Do not claim a result on a low-power device: none was available.

## Measure first (small, before the feature)

Write a script (not committed) that counts the frame time with and without an effect and with and without the filler, on Raptor's page (a game that has a canvas). If the copy and one cheap effect cost under about 0.5 ms a frame on the hidden desktop's GPU, say so in the commit: the mode is then for weak devices only and the default stays off.

## Out of scope

- Moving Halo to a bitmap handoff from its worker (a separate spike).
- Changing any game's page; the games get the mode through the shell.
