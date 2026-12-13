# Halo: Combat Evolved in the browser, on EmuShell

> [!IMPORTANT]
> ## Slopcoded with AI
>
> The web page, the packing script, the checks, the tests and the documents in this folder were written by an AI (Claude, through Claude Code), with a human giving the
> directions. It was not written by hand and has had no human code review. The game is OpenCE, the Halo: Combat Evolved decompilation, which is other people's work (see the
> repository's [README](../README.md) and [AUTHORS](../AUTHORS.md)); so is [EmuShell](https://github.com/Emupedia/emupedia-shell).

This folder holds a separate Emupedia page for OpenCE's web build: the same game, with OpenCE's launcher (the browser checks, the game data from your own disc image, custom maps,
mods, rooms and servers for internet play) inside EmuShell's game bar and settings panel, as Half-Life and Quake II have it. OpenCE's own page (`port/web`) is not changed: the pack
step takes a site that OpenCE built, replaces its page, adds the shell, and leaves the launcher's scripts as OpenCE wrote them.

[`docs/superpowers/specs/2026-12-13-halo-emushell-design.md`](docs/superpowers/specs/2026-12-13-halo-emushell-design.md) is the design and the reasons;
[`docs/superpowers/plans/2026-12-13-halo-emushell-step-1.md`](docs/superpowers/plans/2026-12-13-halo-emushell-step-1.md) is the plan of the first of four steps.

## Layout

| Path | What it is |
|---|---|
| `web/` | The page: `index.html`, `style.css`, `manifest.webmanifest`, and the modules that wire the shell in (`boot.js`, `shell-config.js`, `game-hooks.js`) |
| `shell/` | EmuShell, a git submodule of [emupedia-shell](https://github.com/Emupedia/emupedia-shell) |
| `pack/`, `pack-web.mjs` | Turns a site that OpenCE built into the page's site (`dist/emupedia-halo/`), and records OpenCE's files so that a change of OpenCE's launcher is noticed |
| `upstream.json` | The SHA-256 of each file of OpenCE's site that the page reuses or replaces, for the build it was last checked against |
| `test/` | `node:test` tests that need nothing else |
| `docs/` | The design, the plans, the notes |

## Use

```sh
node --test "wasm/test/*.test.mjs"     # the tests (Node 24); they need no other repository
```

More commands are added here as the steps of the plan make them.

## Notes

- The shell commit that `wasm/shell` records has the two options that this page needs (`frames` and `effects`). It is in the local checkout of emupedia-shell only until that repository is pushed,
  so a fresh clone of this one cannot fetch it before then.
- A game whose canvas was handed to a worker (OpenCE's is) cannot be copied by the page, so EmuShell's screen effects, GPU scalers and widescreen filler are not for it: see the design.

## Licence

The page is under the licence of this repository (AGPL-3.0-or-later, see `LICENSE`), and uses EmuShell, which is GPL-2.0-or-later (`shell/LICENSE`); "or later" lets the two be conveyed together under the AGPL.
