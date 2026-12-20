# Halo's game bar: the pages that Half-Life's has

Approved by the owner on 2026-12-21, in slices, the first of them Controls and How to play.

## Why

The game bar is the same in every Emupedia game: Game, Video, Sound, Controls, User Interface, How to play, About, with the game's own settings in them. Half-Life's has Redefine keyboard keys, Redefine mouse
buttons, the gamepad's and the mouse's settings and a How to play drawn from the keys that the player has now. Halo's has Video (Brightness, Frame rate, Scale, Field of view), Sound (Music, Sound FX), Controls
(Mouse controls, Touch controls), User Interface and About. A player who wants another key for jumping has to find Settings, Controls Setup in the game's menus, which is a different place in every game. The
bar should do for Halo what it does for Half-Life, with what Halo's own menus and engine have, not what Half-Life's have.

## What there is

- **The shell** (`wasm/shell`, the same commit as Half-Life's) already draws Redefine keyboard keys, Redefine mouse buttons and How to play. It asks the game for a *keys provider* (`options.keys`, the shape
  is in `wasm/shell/web/gamekeys.js`): the actions, how many keys an action has, the bindings now as `{ key: action }`, a way to bind a key to an action (or to none), the game's defaults, the name of a key
  from a key press, and the code of a key's picture. How to play takes the game's own parts from `bar.menu.howTo`.
- **Halo's engine** keeps each of its 23 keyboard and mouse actions as a setting, `controls.<action>`: up to two keys or mouse buttons, separated by a comma, keys by their SDL names on a US keyboard
  (`"W"`, `"Space"`, `"Left Ctrl"`), buttons as `"Mouse Left"`, `"Mouse 4"`, `"Wheel Up"` (`port/linux/src/port_config.c`, `xinput_sdl.c`). The setting mailbox (`port/web/src/web_settings.c`) already lets the
  page read and set every `audio.`, `display.`, `input.` and `controls.` setting while the game runs, and counts the changes that the game's own screens make, which the page's rows already follow
  (`wasm/web/settings-link.js`, `rows.js`). **No engine change is needed for the controls.**
- The game's own Settings screens are described in one table, `tools/port_settings.py` (labels, settings, value lists, help, which platforms). It has the mouse, gamepad and audio rows that the bar lacks.
- Not possible as Half-Life has them: Aspect ratio, Scaler and Effects. The game draws in a worker on a transferred canvas, so the page cannot copy its picture. Scale (`display.resolution_scaling`) stays
  what it is.

## Goals

- Every page of Half-Life's bar that has a counterpart in Halo is in Halo's bar, with Halo's words, actions and values, agreeing with the game's own screens in both directions.
- A key or mouse button changed in the bar is the game's setting at once (and kept in `config.toml`), and one changed in the game's screens shows in the bar.
- Built in slices, each one tested, checked on the real engine and published like the earlier work.

## Non-goals and anti-goals

- No change to what the game does, no new setting names, no engine change for the first slice. A later slice that needs one (the `game.` settings are not in the mailbox's allow-list) asks the owner first.
- No hand-copied lists that can drift: what the page repeats from the engine (the actions, their defaults, the key names) is tested against the engine's own source.
- Nothing that works only in the page: a setting is the game's, as in the native builds.

## Approaches that were considered

1. **Pages written by hand, as Half-Life's are** (one module of rows for each page). Plain and checked row by row; every new engine setting needs a new row by hand.
2. **Pages made from the game's own Settings table** (`tools/port_settings.py` written out as JSON by the pack). Nothing drifts, and the labels and values are the game's; but the table is made for a menu with rows of a fixed look, and
   the bar has pages of its own kinds (sliders, choices, the key screens).
3. **The engine describes its settings** (a catalogue through the mailbox). The most exact, and an engine change in OpenCE's files for what the table already says.

Chosen: **1 for the first slice** (the key screens and How to play are of their own kind in any case, and the rows of the gamepad and the mouse are few), and the choice between 1 and 2 is made again at the start
of the second slice, when there are many rows (Video and Sound), with what the first has shown.

## Slice 1: Controls and How to play

- **`wasm/web/halo-keys.js`** (no DOM, tested without the game): the table of the 23 actions (`controls.<name>`, the label and the group of the game's own Controls Setup screen, which is the table `controls[]` of
  `port/linux/game/menu_functions.c`: Movement, Weapons, Actions and Communication; and the default of `port_config.c`), the reading and writing
  of a binding's text (`"W, Up"`: names trimmed, empty for none, at most two), the name of a key from a browser key press (`KeyboardEvent.code` to SDL's name, from the USB usage that both use), the label of a
  name on the screen, and its picture's code. Tests compare the table with `port_config.c` (the same 23 names, the same defaults) and the names with SDL's own table when its source is on the machine.
- **The keys provider** (`haloKeys({ link })`): `read()` answers `{ key: action }` from the cached settings; `bind(key, action)` takes the key from the action that has it (a key does one thing) and gives it to the
  action, in at most two settings written through the link, one after the other; `bind(key, null)` takes it from its action; `reset()` writes every default that differs. `slots: 2`. The mouse's buttons are
  `Mouse Left`, `Mouse Right`, `Mouse Middle`, `Mouse 4`, `Mouse 5`, `Wheel Up`, `Wheel Down`. `Escape` is the pause and cannot be given away from the key screen's own cancel; keys the browser keeps (F5,
  F11, F12, the Windows key) are refused with the reason.
- **Settings to follow**: the 23 `controls.` names join `SETTINGS` in `rows.js`, so that they are read when the game starts and again when the game's own screens change one.
- **The rows of Controls** in Halo's words, from `tools/port_settings.py`: Mouse controls gets Aim assist (`input.mouse_aim_assist`) and Instant aim (`display.direct_camera`); Gamepad controls (new) gets Controller
  navigation, Auto button detection, and the two sticks' Dead zone (Default, 0 to 50% in steps of 5).
- **How to play** (`bar.menu.howTo`): the shell draws the keyboard and the mouse from the provider; the page adds WASD and the arrows as clusters of the keyboard for Move, and Halo's own note (the menus, `Esc` pauses,
  touch).
- **Checks**: Node tests of the module and the provider with a fake link (every rule above); the real engine, on the hidden desktop: the key screen lists the 23 actions with the game's keys, a key set in the bar
  is the setting the game answers with and the game's own screen shows it, Reset puts the defaults back, and How to play shows the keys now.

## Slices after it

2. **Video and Sound**: the rest of the game's Video, Mouse and Audio screens as rows (the voice chat's volume and mode, the microphone and the output device where the browser has them, the shadows, filtering and the HUD's
   options that are not for a window), with the choice between the approaches 1 and 2 made then.
3. **Game and saved data**: a Game page for the game's own gameplay options (an allow-list change for `game.` if the owner agrees), and Export, Import and Forget for saved games and settings through the shell's
   data page.

## What is left to the builder

The wording of the rows' help, the order of the groups of actions (as the game's own screen has them), and the look of a key that has no picture (text).
