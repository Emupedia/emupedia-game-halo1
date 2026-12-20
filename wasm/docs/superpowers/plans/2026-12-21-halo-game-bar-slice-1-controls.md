# Halo's game bar, slice 1: Controls and How to play: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the owner chose native execution and a commit for each task for the earlier plans, and it holds here). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Halo's game bar has Redefine keyboard keys, Redefine mouse buttons, a Gamepad controls page, the mouse's two missing rows and a How to play, all on the game's own `controls.*`, `input.*` and `display.direct_camera` settings.

**Architecture:** A DOM-free module (`halo-keys.js`) holds what the page repeats from the engine (the 23 actions, their defaults, the key names) and the keys provider that the shell's key screens take (`options.keys`); the provider reads and writes through the settings link and follows the game's own screens through the link's change count. `rows.js` gets the extra rows. `boot.js` and `shell-config.js` hand both to the shell.

**Tech Stack:** ES modules, `node --test` (`wasm/test/*.test.mjs`), the real-engine check `wasm/shell-check.mjs`.

**Spec:** `wasm/docs/superpowers/specs/2026-12-21-halo-game-bar-parity-design.md`

## Global Constraints

- No engine change. The page repeats nothing from the engine that a test does not compare with the engine's source.
- Wording of rows and helps is plain and about Halo, the style of `rows.js`; no folder of a machine, no chat words in a committed file.
- Files keep LF; edit with the Edit tool (or write with `newline=''`); `git ls-files --eol` shows `w/lf`.
- `impeccable detect wasm/web/index.html` keeps its 8 older findings; CSS rules for the launcher stay under `#launcher` (`page.test.mjs`).
- The key screens are the shell's: `wasm/shell` is not changed.
- Pushing, and a repack of `docs/`, wait for the owner.

## Review Focus

- A key given to an action that another has: the other loses it (a key does one thing), and a default that is two keys keeps both after a reset.
- An action with no key, one key, two keys, extra spaces, an unknown name or a name in other case in `config.toml`.
- A write that fails (`notKept`, `badValue`, a timeout): the screen shows what the game has, not what was asked.
- The game's own Controls Setup screen changes a binding while the bar's page is open: the page shows it.
- Keys the browser keeps (F5, F11, F12, the Windows key) and Escape: refused with a reason, never written.
- A keyboard layout other than US: a key is named by its place (`KeyboardEvent.code`), as the engine names it.

---

### Task 1: The actions and the key names (`wasm/web/halo-keys.js`, part 1)

**Files:** Create `wasm/web/halo-keys.js`, `wasm/test/halo-keys.test.mjs`.

**Interfaces:**
- Produces (all exported): `GROUPS: string[]` (`['Movement','Weapons','Actions','Communication']`); `ACTIONS: readonly { id: string, label: string, group: string, dflt: string }[]` (id `controls.move_forward`, label `Move forward`); `splitKeys(text: string): string[]` (names trimmed, empty ones dropped, the first two kept); `joinKeys(keys: string[]): string` (joined with `', '`); `MOUSE_BUTTONS: { key: string, label: string }[]`; `engineKey(code: string): string | null`; `refusal(code: string): string | null`; `keyLabel(name: string): string`; `codeOf(name: string): string`.

- [ ] **Step 1: Write the failing tests** in `halo-keys.test.mjs`:
  - `the actions are the game's own table`: read `port/linux/game/menu_functions.c`, parse the `controls[]` table (`{ "controls.x", L"LABEL", group }`), and assert `ACTIONS` has the same ids in the same order, `label.toUpperCase()` equal to the game's, the group name of that index in `GROUPS`.
  - `the defaults are the engine's`: parse `port/linux/src/port_config.c` for each `"controls.<name>"` entry's default string (the `CROUCH_KEYS` macro resolved to its desktop value `Left Ctrl, C`), and assert `dflt` equals it (`splitKeys` of both).
  - `splitKeys and joinKeys`: `'W'` → `['W']`; `'Left Ctrl, C'` → `['Left Ctrl','C']`; `' W ,, Up , F1'` → `['W','Up']`; `''` → `[]`; `joinKeys(['Left Ctrl','C'])` → `'Left Ctrl, C'`; `joinKeys([])` → `''`.
  - `engineKey names a key by its place`: `KeyW`→`W`, `Digit1`→`1`, `Space`→`Space`, `ControlLeft`→`Left Ctrl`, `ShiftRight`→`Right Shift`, `AltLeft`→`Left Alt`, `ArrowUp`→`Up`, `Enter`→`Return`, `Comma`→`Comma`, `Period`→`.`, `Slash`→`/`, `Backslash`→`\`, `Numpad0`→`Keypad 0`, `NumpadEnter`→`Keypad Enter`, `F5`→`F5`, `Tab`→`Tab`, `CapsLock`→`CapsLock`, `unknown`→`null`.
  - `every name is one that SDL has`: when SDL's source is found (`process.env.SDL_KEYMAP_C`, else under `process.env.EMSDK`'s `upstream/emscripten/cache/ports/halo_sdl3/*/src/events/SDL_keymap.c`), parse `SDL_scancode_names[]` and assert every name that `engineKey` can answer is in it (except `Comma`, which the engine names itself); skip with a message when the file is not there.
  - `refusal`: `Escape` says it is the pause menu's; `F5`, `F11`, `F12`, `MetaLeft`, `MetaRight`, `ContextMenu` say the browser or the system keeps them; `KeyW` is `null`; `engineKey('Escape')` is `null`.
  - `labels and pictures`: `keyLabel('Mouse Left')` → `Left mouse button`; `Wheel Up` → `Mouse wheel up`; `Return` → `Enter`; `Up` → `Up arrow`; `Left Ctrl` → `Left Ctrl`; `W` → `W`; `codeOf('W')` → `KeyW`, `codeOf('Left Ctrl')` → `ControlLeft`, `codeOf('Return')` → `Enter`, `codeOf('Mouse Left')` → `''`.
  - `the mouse's buttons`: eight, in the engine's names (`Mouse Left`, `Mouse Right`, `Mouse Middle`, `Mouse 4`, `Mouse 5`, `Wheel`, `Wheel Up`, `Wheel Down`).
- [ ] **Step 2: Run:** `node --test wasm/test/halo-keys.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the exports above in `halo-keys.js`. `engineKey` is one table from `KeyboardEvent.code` to SDL's name (letters, digits, F1 to F24, the arrows, the keypad, the punctuation, the modifiers' left and right); `codeOf` is its inverse. One line on why the table is by place: config.toml names a key by its place on a US keyboard.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `wasm/web/halo-keys.js wasm/test/halo-keys.test.mjs` ("Halo: the game's keyboard actions and the names of its keys, for the game bar").

### Task 2: The keys provider (`halo-keys.js`, part 2)

**Files:** Modify `wasm/web/halo-keys.js`; create `wasm/test/halo-keys-provider.test.mjs`.

**Interfaces:**
- Consumes: Task 1's exports; a link as in `settings-link.js` (`cached(name): string | null`, `set(name, value): Promise<{ status, value }>`, `get(name)`, `available(): boolean`, `changes(): number`).
- Produces: `haloKeys({ link, onChange = () => {} }): keys` where `keys` has the shape of `wasm/shell/web/gamekeys.js`: `actions` (`{ id, label, group }` of `ACTIONS`), `slots: 2`, `live: true`, `mouse: { buttons: MOUSE_BUTTONS }`, `available()` (the link is available), `fromEvent(event): { key } | { refused }`, `label(key)`, `code(key)`, `read(): { [key]: id }`, `bind(key, id | null): Promise<void>` (rejects with an Error that says why when a write was refused), `reset(): Promise<void>`.

- [ ] **Step 1: Write the failing tests** with a fake link (a map of values; `set` records the writes in order, answers `{status:'done'}`, or a status chosen by the test):
  - `checkKeysProvider(haloKeys({ link }))` does not throw (import it from `wasm/shell/web/gamekeys.js`).
  - `read` answers `{ W: 'controls.move_forward', S: 'controls.move_backward', 'Left Ctrl': 'controls.crouch', C: 'controls.crouch', ... }` from values `W`, `S`, `Left Ctrl, C`; a name in other case (`w`) is read as the engine's name for it (`W`); a name the table does not know is kept as it is; an action with no value cached is read as its default.
  - `bind(key, action)` for a key that no action has: one write, `controls.jump` = `Space, X` for `bind('X','controls.jump')` when it had `Space`; for an action with two keys, `bind` of a third does nothing but reject with `An action has two keys at most: ...` (the shell's `planRebind` takes the slot's old key out first, so this is for a misuse).
  - `bind(key, action)` for a key that another action has: the other action's setting is written first without the key (`controls.crouch` = `Left Ctrl` when `C` goes to jump), then the action's; two writes in that order.
  - `bind(key, null)` writes the action that has it without the key; an empty result is written as `''`.
  - A write that answers `notKept` is not an error (the game has the value, config.toml could not be written: `onChange` is called); `badValue`, `notAllowed`, `noSuchSetting` and `timeout` reject with an Error whose message names the key and says the game did not take it, and the cached values are what the game answered.
  - `reset` writes the default of every action whose value differs (and only those), one after the other.
  - `fromEvent({ code: 'KeyW', key: 'w' })` → `{ key: 'W' }`; `{ code: 'Escape' }` → `{ refused: <the reason> }`; `{ code: 'F5' }` → refused; an unknown code → `{ refused: '... cannot be used for the game.' }`.
  - A write is not started while another is out (the writes keep their order: two `bind` calls made together finish in the order made).
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement** `haloKeys`: a function `bindingsOf(id)` from the cache (`splitKeys`, names mapped to the engine's case through the set of known names), `write(id, keys)` through the link with a promise chain for the order, and the rules above.
- [ ] **Step 4: Run:** PASS.
- [ ] **Step 5: Commit** (`halo-keys.js`, the new test): "Halo: the keys provider for the game bar, on the game's controls settings".

### Task 3: The rows (`wasm/web/rows.js`)

**Files:** Modify `wasm/web/rows.js`, `wasm/test/rows.test.mjs`.

**Interfaces:** Consumes the existing `haloRows(link)` and its helpers (`toggle`, `words`). Produces: `SETTINGS` gains the 23 `controls.*` names (from `ACTIONS`), `input.mouse_aim_assist`, `display.direct_camera`, `input.controller_navigation`, `input.auto_button_detection`, `input.left_stick_dead_zone`, `input.right_stick_dead_zone`; `menu.mouse.rows` adds Aim assist (default on? the game's default, taken from `port_config.c` and compared by a test) and Instant aim; `menu.gamepad = { help, rows }` with Controller navigation, Auto button detection, Left stick dead zone and Right stick dead zone (choices `Default` (`-1`), `0%` to `50%` in steps of 5, as `DEAD_ZONES` of `tools/port_settings.py`).

- [ ] **Step 1: Write the failing tests** in `rows.test.mjs`, in the style of its existing ones: the rows exist with these labels and, for a link with cached values, show them (`On`/`Off`, `Default`, `25%`); a choice writes `input.left_stick_dead_zone` = `25`; `SETTINGS` has every name above; the dead-zone choices equal `tools/port_settings.py`'s list (the test reads the file); `menu.gamepad` is absent while the link is not available (`rows` add nothing), as the other pages.
- [ ] **Step 2: Run:** `node --test wasm/test/rows.test.mjs`. FAIL.
- [ ] **Step 3: Implement** in `rows.js` with `toggle` and `words`.
- [ ] **Step 4: Run:** PASS (the whole `wasm/test`).
- [ ] **Step 5: Commit** (`rows.js`, `rows.test.mjs`): "Halo: the game bar has the mouse's and the gamepad's settings of the game's own screens".

### Task 4: How to play and the wiring (`wasm/web/shell-config.js`, `boot.js`)

**Files:** Modify `wasm/web/shell-config.js`, `wasm/web/boot.js`, `wasm/test/shell-config.test.mjs`, `wasm/test/page.test.mjs`.

**Interfaces:** `haloShell({ ..., keys = null, howTo = null })` adds `keys` to the shell's options when given, and `howTo` to `bar.menu.howTo`; produces `haloHowTo({ keysOf })`: `{ keyboard(kit): string, more(kit): string }` (the shell's `kit` is described in `wasm/shell/README.md`, the paragraph on `bar.menu.howTo`).

- [ ] **Step 1: Write the failing tests**: `haloShell` without `keys` has none (the bar is as before, for OpenCE's own engine); with it, `options.keys` is that object and `options.bar.menu.howTo` is the object given. `haloHowTo.keyboard(kit)` calls `kit.cluster` for Move with the keys of `controls.move_forward`, `move_backward`, `strafe_left` and `strafe_right`, and `kit.caps` for the rest that the shell does not draw itself; `more(kit)` says that Esc is the pause menu. `boot.js` builds `haloKeys({ link })` beside `haloRows` (a test reads the source as `page.test.mjs` does for the other wiring: the import and the call, and that a failure leaves the bar as it was).
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all page tests:** `node --test "wasm/test/*.test.mjs"`. PASS.
- [ ] **Step 5: Commit**: "Halo: the game bar's key screens and How to play are given the game's keys".

### Task 5: The real engine (`wasm/shell-check.mjs`)

**Files:** Modify `wasm/shell-check.mjs`.

- [ ] **Step 1: Add the cases** after the settings-rows cases (names without spaces in a leading token for `--only=`): `keys-in-the-bar: the key screen lists the game's 23 actions with its keys` (open the panel, Controls, Redefine keyboard keys; read the rows; compare with `controls.*` read through `window.emupediaHalo.link.get`); `keys-in-the-bar: a key given in the bar is the game's setting, and the game's own screen has it` (choose Jump, slot 1, press `KeyX` through `Input.dispatchKeyEvent`; read `controls.jump` through the link: `Space, X`; then open the game's own Controls Setup (`HALO_MENU_OPEN=...controls_setup`) is covered by the link's change count: set a binding through the link as the game's screen would and see the row change); `keys-in-the-bar: a key that another action has moves; Reset puts the defaults back`; `keys-in-the-bar: How to play shows the keys now`.
- [ ] **Step 2: Run** `--only=isolates|imports|keys-in-the-bar` on a packed site (hidden desktop). Expected: all `ok`. Then the whole suite once: 33 cases or so, `all passed`.
- [ ] **Step 3: Commit**: "Halo: the browser check of the game bar's key screens".

### Task 6: The documents

**Files:** Modify `wasm/README.md`.

- [ ] **Step 1:** Add the paragraph on the key screens (what is repeated from the engine and how it is tested, the refused keys, no engine change), the gamepad page and How to play, to the README's section on the game bar.
- [ ] **Step 2: Commit** ("Halo: the README on the game bar's controls").

### After the tasks (the owner's word)

Repack `docs/` (stamp with the last commit, pack through a scratch folder, the full real-engine suite), commit it, and push.
