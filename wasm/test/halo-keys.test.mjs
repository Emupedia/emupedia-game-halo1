// The game's keyboard and mouse actions and the names of its keys (wasm/web/halo-keys.js), compared with the engine's own sources.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTIONS, GROUPS, MOUSE_BUTTONS, codeOf, engineKey, joinKeys, keyLabel, refusal, splitKeys } from '../web/halo-keys.js';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relative) => fs.readFileSync(path.join(repository, relative), 'latin1');

/** The game's own table of the actions of its Controls Setup screen: [{ id, label, group }], in its order. */
const gameTable = () => [...read('port/linux/game/menu_functions.c').matchAll(/\{ "(controls\.[a-z_]+)", L"([^"]+)", (\d) \}/g)].map(([, id, label, group]) => ({ id, label, group: Number(group) }));

/** What the engine starts a setting with in the web build (port_config.c: a literal, or CROUCH_KEYS, which is its HALO_WEB branch). */
function engineDefault(id) {
	const text = read('port/linux/src/port_config.c');
	const literal = new RegExp(`\\{ "${id.replace('.', '\\.')}", _config_string, "\\\\"([^"\\\\]*)\\\\""`).exec(text);
	if (literal) return literal[1];
	assert.match(text, new RegExp(`\\{ "${id.replace('.', '\\.')}", _config_string, CROUCH_KEYS`), `${id} has a default that this test does not read`);
	return /#ifdef HALO_WEB\s*#define CROUCH_KEYS "\\"([^"\\]*)\\""/.exec(text)[1];
}

test('the actions are the game\'s own table of its Controls Setup screen: the same, in its order, with its labels and its groups', () => {
	const game = gameTable();
	assert.equal(game.length, 24);
	assert.deepEqual(ACTIONS.map((action) => action.id), game.map((action) => action.id));
	assert.deepEqual(ACTIONS.map((action) => action.label.toUpperCase()), game.map((action) => action.label));
	assert.deepEqual(ACTIONS.map((action) => action.group), game.map((action) => GROUPS[action.group]));
	assert.deepEqual(GROUPS, ['Movement', 'Weapons', 'Actions', 'Communication']);
	assert.equal(ACTIONS.find((action) => action.id === 'controls.throw_grenade').label, 'Throw grenade');
});

test('each action starts with the keys that the engine starts it with', () => {
	for (const action of ACTIONS) assert.deepEqual(splitKeys(action.dflt), splitKeys(engineDefault(action.id)), action.id);
	assert.equal(ACTIONS.find((action) => action.id === 'controls.crouch').dflt, 'C', 'in the web build C alone (a page cannot keep Ctrl+W)');
	assert.equal(ACTIONS.find((action) => action.id === 'controls.melee').dflt, 'F, Mouse 4');
});

test('a binding is up to two names, separated by commas', () => {
	assert.deepEqual(splitKeys('W'), ['W']);
	assert.deepEqual(splitKeys('Left Ctrl, C'), ['Left Ctrl', 'C']);
	assert.deepEqual(splitKeys(' W ,, Up , F1'), ['W', 'Up']);
	assert.deepEqual(splitKeys(''), []);
	assert.deepEqual(splitKeys(null), []);
	assert.equal(joinKeys(['Left Ctrl', 'C']), 'Left Ctrl, C');
	assert.equal(joinKeys(['W']), 'W');
	assert.equal(joinKeys([]), '');
});

test('a key is named by its place on the keyboard, as config.toml names it', () => {
	const names = { KeyW: 'W', KeyA: 'A', Digit1: '1', Digit0: '0', Space: 'Space', ControlLeft: 'Left Ctrl', ShiftRight: 'Right Shift', AltLeft: 'Left Alt', ArrowUp: 'Up', ArrowLeft: 'Left',
		Enter: 'Return', Comma: 'Comma', Period: '.', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', BracketLeft: '[', Quote: '\'', Semicolon: ';', Numpad0: 'Keypad 0', NumpadEnter: 'Keypad Enter',
		NumpadAdd: 'Keypad +', NumLock: 'Numlock', F5: 'F5', F13: 'F13', Tab: 'Tab', CapsLock: 'CapsLock', Backspace: 'Backspace', PageDown: 'PageDown', IntlBackslash: 'NonUSBackslash' };
	for (const [code, name] of Object.entries(names)) assert.equal(engineKey(code), name, code);
	assert.equal(engineKey('Escape'), null);
	assert.equal(engineKey('MetaLeft'), null);
	assert.equal(engineKey('Unidentified'), null);
	assert.equal(engineKey(undefined), null);
});

/** SDL's names of its scancodes, from the source that the web build is made with, when it is on this machine (SDL_KEYMAP_C, or EMSDK's ports cache). */
function sdlNames() {
	let file = process.env.SDL_KEYMAP_C;
	if (!file && process.env.EMSDK) {
		const ports = path.join(process.env.EMSDK, 'upstream', 'emscripten', 'cache', 'ports', 'halo_sdl3');
		const release = fs.existsSync(ports) ? fs.readdirSync(ports).find((name) => name.startsWith('SDL-')) : null;
		if (release) file = path.join(ports, release, 'src', 'events', 'SDL_keymap.c');
	}
	if (!file || !fs.existsSync(file)) return null;
	const text = fs.readFileSync(file, 'latin1');
	const table = text.slice(text.indexOf('SDL_scancode_names['));
	return new Set([...table.matchAll(/\/\* *\d+ *\*\/ "((?:[^"\\]|\\.)*)"/g)].map(([, name]) => name.replace(/\\(.)/g, '$1')));
}

test('every name that a key press can have is one that SDL has for a scancode (when its source is here)', (t) => {
	const sdl = sdlNames();
	if (!sdl) return t.skip('SDL\'s SDL_keymap.c is not on this machine (set SDL_KEYMAP_C or EMSDK)');
	const codes = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `Key${c}`).concat([...'0123456789'].map((c) => `Digit${c}`), Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
		['Enter', 'Backspace', 'Tab', 'Space', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash', 'CapsLock', 'PrintScreen',
			'ScrollLock', 'Pause', 'Insert', 'Home', 'PageUp', 'Delete', 'End', 'PageDown', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'NumLock', 'NumpadDivide', 'NumpadMultiply',
			'NumpadSubtract', 'NumpadAdd', 'NumpadEnter', 'NumpadDecimal', 'NumpadEqual', 'IntlBackslash', 'ControlLeft', 'ShiftLeft', 'AltLeft', 'ControlRight', 'ShiftRight', 'AltRight'],
		Array.from({ length: 10 }, (_, i) => `Numpad${i}`));
	for (const code of codes) {
		const name = engineKey(code);
		if (name === null) continue;
		// (the engine names the comma itself: SDL's "," cannot be in a list that is split at commas)
		if (name === 'Comma') continue;
		assert.ok(sdl.has(name), `${code} is named ${name}, which SDL does not have`);
	}
	assert.ok(engineKey('KeyW') && engineKey('F24') && engineKey('NumpadEqual'), 'the table has the keys it is meant to have');
});

test('a key that the game cannot have, or that the browser keeps, is refused with the reason', () => {
	assert.match(refusal('Escape'), /pause menu/i);
	for (const code of ['F5', 'F11', 'F12']) assert.match(refusal(code), /browser/i, code);
	for (const code of ['MetaLeft', 'MetaRight', 'ContextMenu']) assert.match(refusal(code), /browser or the system/i, code);
	assert.equal(refusal('KeyW'), null);
	assert.equal(refusal('Space'), null);
});

test('a key is called on the screen as the game\'s menus call it, and has the picture of its place', () => {
	const labels = { 'Mouse Left': 'Left mouse button', 'Mouse Right': 'Right mouse button', 'Mouse Middle': 'Middle mouse button', 'Mouse 4': 'Mouse button 4', 'Wheel Up': 'Mouse wheel up',
		'Wheel Down': 'Mouse wheel down', Wheel: 'Mouse wheel', Return: 'Enter', Up: 'Up arrow', Left: 'Left arrow', 'Left Ctrl': 'Left Ctrl', W: 'W', Space: 'Space', Comma: ',', 'Keypad 0': 'Keypad 0' };
	for (const [name, label] of Object.entries(labels)) assert.equal(keyLabel(name), label, name);
	const codes = { W: 'KeyW', 1: 'Digit1', 'Left Ctrl': 'ControlLeft', Return: 'Enter', Up: 'ArrowUp', Space: 'Space', Comma: 'Comma', F10: 'F10', 'Keypad 0': 'Numpad0', 'Mouse Left': '', 'Wheel Up': '' };
	for (const [name, code] of Object.entries(codes)) assert.equal(codeOf(name), code, name);
});

test('the mouse\'s buttons are the engine\'s names for them', () => {
	assert.deepEqual(MOUSE_BUTTONS.map((button) => button.key), ['Mouse Left', 'Mouse Right', 'Mouse Middle', 'Mouse 4', 'Mouse 5', 'Wheel', 'Wheel Up', 'Wheel Down']);
	for (const button of MOUSE_BUTTONS) assert.equal(button.label, keyLabel(button.key), button.key);
	// (the picture of the mouse in How to play colours its left, right and middle buttons by what the game says each of these paints: the side buttons are not in the picture)
	assert.deepEqual(MOUSE_BUTTONS.map((button) => [button.key, button.paints]), [['Mouse Left', 'left'], ['Mouse Right', 'right'], ['Mouse Middle', 'middle'], ['Mouse 4', undefined], ['Mouse 5', undefined],
		['Wheel', 'wheel'], ['Wheel Up', 'wheel'], ['Wheel Down', 'wheel']]);
	// (the engine's table of them, xinput_sdl.c's named_inputs)
	const engine = read('port/linux/src/xinput_sdl.c');
	for (const button of MOUSE_BUTTONS) assert.ok(engine.includes(`"${button.key}"`) || /^Mouse [45]$/.test(button.key), `${button.key} is not a name that the engine has`);
});
