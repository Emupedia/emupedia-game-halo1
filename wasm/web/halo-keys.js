// The game's keyboard and mouse controls, for the game bar's Redefine keyboard keys, Redefine mouse buttons and How to play.  The engine keeps each of its 23 actions as a setting,
// controls.<action>: up to two keys or mouse buttons, separated by a comma, a key by the name that SDL has for its place on a US keyboard ("W", "Space", "Left Ctrl"), a mouse button as "Mouse Left",
// "Mouse 4", "Wheel Up" (port/linux/src/port_config.c, xinput_sdl.c).  What is repeated from the engine here is compared with the engine's own sources by wasm/test/halo-keys.test.mjs.
//
// No DOM and no link in this part: the table of the actions, the names of the keys, and what to call and draw them.  The provider that the shell's key screens take (haloKeys) is below it.

/** The groups of the game's own Controls Setup screen (its table controls[], port/linux/game/menu_functions.c), in its order. */
export const GROUPS = ['Movement', 'Weapons', 'Actions', 'Communication'];

// [setting, label, group, the keys that the engine starts it with in the web build]
const TABLE = [
	['move_forward', 'Move forward', 0, 'W'], ['move_backward', 'Move backward', 0, 'S'], ['strafe_left', 'Strafe left', 0, 'A'], ['strafe_right', 'Strafe right', 0, 'D'],
	['jump', 'Jump', 0, 'Space'], ['crouch', 'Crouch', 0, 'C'],
	['fire', 'Fire', 1, 'Mouse Left'], ['throw_grenade', 'Throw grenade', 1, 'Mouse Right, G'], ['melee', 'Melee', 1, 'F, Mouse 4'], ['reload', 'Reload', 1, 'R'], ['zoom', 'Zoom', 1, 'Z, Mouse Middle'],
	['switch_weapon', 'Switch weapon', 1, 'Wheel, 1'], ['switch_grenade', 'Switch grenade', 1, 'X'],
	['action', 'Action', 2, 'E'], ['flashlight', 'Flashlight', 2, 'Q'], ['scoreboard', 'Show scores', 2, 'Tab'], ['pause', 'Pause menu', 2, 'Escape'], ['screenshot', 'Screenshot', 2, 'F10'],
	['push_to_talk', 'Push to talk', 3, 'V'], ['chat', 'Chat', 3, 'T'], ['team_chat', 'Team chat', 3, 'Y'], ['vote_yes', 'Vote yes', 3, 'F1'], ['vote_no', 'Vote no', 3, 'F2'],
];

/** What a key can do: { id: the setting's name, label, group, dflt: the keys that the game starts it with }, in the order of the game's screen. */
export const ACTIONS = Object.freeze(TABLE.map(([name, label, group, dflt]) => Object.freeze({ id: `controls.${name}`, label, group: GROUPS[group], dflt })));

/** The names in a setting's text, at most two: "Left Ctrl, C" is ['Left Ctrl', 'C'], an empty text none. */
export function splitKeys(text) {
	return String(text ?? '').split(',').map((name) => name.trim()).filter(Boolean).slice(0, 2);
}

/** The text of a setting that has these names, as the engine writes it. */
export function joinKeys(keys) {
	return keys.join(', ');
}

/** The game's mouse buttons and wheel, which each do one action: the engine's name, and what to call it. */
export const MOUSE_BUTTONS = Object.freeze([
	['Mouse Left', 'Left mouse button'], ['Mouse Right', 'Right mouse button'], ['Mouse Middle', 'Middle mouse button'], ['Mouse 4', 'Mouse button 4'], ['Mouse 5', 'Mouse button 5'],
	['Wheel', 'Mouse wheel'], ['Wheel Up', 'Mouse wheel up'], ['Wheel Down', 'Mouse wheel down'],
].map(([key, label]) => Object.freeze({ key, label })));

// ---- the names of the keys: KeyboardEvent.code, which names a key by its place, to what SDL calls the scancode of that place (SDL_keymap.c's names), which is how config.toml names it: WASD stays under the
// fingers on any layout, and so does a key's name here.

const NAME_OF_CODE = new Map();
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') NAME_OF_CODE.set(`Key${letter}`, letter);
for (const digit of '1234567890') NAME_OF_CODE.set(`Digit${digit}`, digit);
for (let number = 1; number <= 24; number++) NAME_OF_CODE.set(`F${number}`, `F${number}`);
for (let number = 0; number <= 9; number++) NAME_OF_CODE.set(`Numpad${number}`, `Keypad ${number}`);
for (const [code, name] of Object.entries({
	Enter: 'Return', Backspace: 'Backspace', Tab: 'Tab', Space: 'Space', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: '\'', Backquote: '`',
	// (SDL's name for the comma is ",", which a list of names split at commas cannot hold: the engine calls it Comma)
	Comma: 'Comma', Period: '.', Slash: '/', CapsLock: 'CapsLock', PrintScreen: 'PrintScreen', ScrollLock: 'ScrollLock', Pause: 'Pause', Insert: 'Insert', Home: 'Home', PageUp: 'PageUp',
	Delete: 'Delete', End: 'End', PageDown: 'PageDown', ArrowRight: 'Right', ArrowLeft: 'Left', ArrowDown: 'Down', ArrowUp: 'Up', NumLock: 'Numlock', NumpadDivide: 'Keypad /',
	NumpadMultiply: 'Keypad *', NumpadSubtract: 'Keypad -', NumpadAdd: 'Keypad +', NumpadEnter: 'Keypad Enter', NumpadDecimal: 'Keypad .', NumpadEqual: 'Keypad =', IntlBackslash: 'NonUSBackslash',
	ControlLeft: 'Left Ctrl', ShiftLeft: 'Left Shift', AltLeft: 'Left Alt', ControlRight: 'Right Ctrl', ShiftRight: 'Right Shift', AltRight: 'Right Alt',
})) NAME_OF_CODE.set(code, name);

// the places that the game has a name for and a key cannot be given to (see refusal): they have a picture and a label all the same, where a game's setting has them
const ONLY_NAMED = { Escape: 'Escape', MetaLeft: 'Left GUI', MetaRight: 'Right GUI', ContextMenu: 'Application' };
const CODE_OF_NAME = new Map([...NAME_OF_CODE].map(([code, name]) => [name, code]).concat(Object.entries(ONLY_NAMED).map(([code, name]) => [name, code])));

/** The engine's name for the key at a place (a KeyboardEvent.code), or null when it has none, or the key is one that no action can have (Escape, the Windows keys). */
export function engineKey(code) {
	return typeof code === 'string' ? NAME_OF_CODE.get(code) ?? null : null;
}

/** Why a key cannot be given to an action, or null: the game's pause menu is on Escape, the browser keeps some keys for itself, and the system the rest. */
export function refusal(code) {
	if (code === 'Escape') return 'Esc is the pause menu of the game: it cannot be given to another action here.';
	if (code === 'F5') return 'F5 reloads the page: the browser keeps it.';
	if (code === 'F11') return 'F11 is the browser\'s fullscreen.';
	if (code === 'F12') return 'F12 opens the browser\'s tools.';
	if (['MetaLeft', 'MetaRight', 'ContextMenu'].includes(code)) return 'The browser or the system keeps that key.';
	return null;
}

// what the game's menus call a key whose name is not what is printed on it
const LABELS = {
	Return: 'Enter', Up: 'Up arrow', Down: 'Down arrow', Left: 'Left arrow', Right: 'Right arrow', Comma: ',', Escape: 'Esc', CapsLock: 'Caps Lock', ScrollLock: 'Scroll Lock', Numlock: 'Num Lock',
	PrintScreen: 'Print Screen', PageUp: 'Page up', PageDown: 'Page down', NonUSBackslash: 'Extra backslash', 'Left GUI': 'Left Windows', 'Right GUI': 'Right Windows', Application: 'Menu',
	...Object.fromEntries(MOUSE_BUTTONS.map(({ key, label }) => [key, label])),
};

/** What to call a key or button on the screen. */
export function keyLabel(name) {
	return LABELS[name] ?? name;
}

/** The KeyboardEvent.code of the key that has an engine name, which names the picture of the key in How to play; '' for a mouse button, the wheel or a name that is not a key. */
export function codeOf(name) {
	return CODE_OF_NAME.get(name) ?? '';
}
