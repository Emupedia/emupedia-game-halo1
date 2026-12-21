// What the page tells the shell about the game (wasm/web/shell-config.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { aboutHtml, haloHowTo, haloShell, moveLayers, webFrames } from '../web/shell-config.js';

const STAMP = { version: 'abc', build: 534, flavor: 'release', commit: 'd75a850e1342ecfa7365fec55d383773cc3d4b30', network_version: 44 };

test('haloShell gives the step 1 options', () => {
	const canvas = {}, mount = {}, frames = () => 1;
	const options = haloShell({ canvas, mount, frames, stamp: STAMP });
	assert.deepEqual(Object.keys(options).sort(), ['bar', 'canvas', 'capture', 'effects', 'frames', 'fullscreenKeys', 'id', 'mount', 'sdl', 'stage']);
	assert.equal(options.id, 'halo');
	assert.equal(options.canvas, canvas);
	assert.equal(options.mount, mount);
	assert.equal(options.frames, frames);
	assert.equal(options.effects, false);
	assert.equal(options.sdl, true);
	assert.equal(options.capture, true);
	assert.deepEqual(options.fullscreenKeys, ['Escape']);
	assert.equal(options.stage.label, 'Halo: Combat Evolved');
	assert.equal(options.stage.about, aboutHtml(STAMP));
	assert.deepEqual(options.bar.about, { label: 'About Halo', help: 'What this page runs, and which build.' });
});

test('aboutHtml says the build, the first twelve characters of the commit and the network version', () => {
	const html = aboutHtml(STAMP);
	assert.match(html, /534 \(release\)/);
	assert.match(html, /d75a850e1342(?![0-9a-f])/);
	assert.match(html, /\b44\b/);
	assert.doesNotMatch(html, /unknown/);
	assert.match(aboutHtml({ ...STAMP, build: 0, flavor: 'debug' }), /local \(debug\)/);
});

test('aboutHtml shows the game\'s icon, a file of the page, as the other games\' About blocks do', () => {
	const html = aboutHtml(STAMP);
	assert.match(html, /^<section class="about-block" data-about="game">\n  <img class="about-logo" src="halo-icon\.png" width="88" height="88" alt="Halo: Combat Evolved">\n  <h3>/);
	assert.ok(fs.existsSync(new URL('../web/halo-icon.png', import.meta.url)));
});

test('aboutHtml says where the maps are kept, true for a page that downloads them and for one that copies them from a disc: it does not say that a disc image is needed', () => {
	const html = aboutHtml(STAMP).replace(/\s+/g, ' ');
	assert.doesNotMatch(html, /disc image|It needs your own/);
	assert.match(html, /The game's maps are kept in this browser: nothing is uploaded\./);
});

test('aboutHtml escapes what version.json says', () => {
	const html = aboutHtml({ build: '<b>1</b>', flavor: '"', commit: '<img src=x onerror=alert(1)>', network_version: '<i>' });
	assert.equal((html.match(/<img/g) ?? []).length, 1, 'the game\'s own icon is the only picture');
	assert.doesNotMatch(html, /<b>|<i>|onerror=alert\(1\)>/);
	assert.match(html, /&lt;img src=x o/);
	assert.match(html, /&lt;b&gt;1&lt;\/b&gt;/);
});

test('aboutHtml with no stamp, an empty one or null says unknown', () => {
	for (const stamp of [undefined, null, {}]) assert.equal((aboutHtml(stamp).match(/unknown/g) ?? []).length, 3, JSON.stringify(stamp));
});

test('webFrames reads word 0 of the game\'s memory and answers 0 without a game or without the function', () => {
	const memory = new Uint32Array(16);
	memory[2] = 123;                                                            // (web_state() is the address 8: word 2 of the memory)
	const game = { HEAPU32: memory, _web_state: () => 8 };
	assert.equal(webFrames(() => game)(), 123);
	memory[2] = 124;
	assert.equal(webFrames(() => game)(), 124);                                 // (read again each time)
	assert.equal(webFrames(() => null)(), 0);
	assert.equal(webFrames(() => ({ HEAPU32: memory }))(), 0);
	assert.equal(webFrames(() => ({ _web_state: () => 8 }))(), 0);
	assert.equal(webFrames(() => ({ HEAPU32: memory, _web_state: () => 4000 }))(), 0);
});

test('moveLayers puts the touch controls, the loading spinner, the invite and the strip for a map that is coming into the frame, in that order, and says which it moved', () => {
	const elements = { touch: { id: 'touch' }, starting: { id: 'starting' }, invite: { id: 'invite' }, 'map-progress': { id: 'map-progress' }, other: { id: 'other' } };
	const frame = { children: [], append(element) { this.children.push(element); } };
	const doc = { getElementById: (id) => elements[id] ?? null };
	assert.deepEqual(moveLayers(frame, doc), ['touch', 'starting', 'invite', 'map-progress']);
	assert.deepEqual(frame.children.map((element) => element.id), ['touch', 'starting', 'invite', 'map-progress']);
});

test('moveLayers tolerates a layer that the page does not have', () => {
	const frame = { children: [], append(element) { this.children.push(element); } };
	const doc = { getElementById: (id) => (id === 'starting' ? { id } : null) };
	assert.deepEqual(moveLayers(frame, doc), ['starting']);
	assert.equal(frame.children.length, 1);
});

test('haloShell without the rows of the game has no menu: an engine with no mailbox is step 1\'s page', () => {
	const canvas = {}, mount = {}, frames = () => 0;
	const options = haloShell({ canvas, mount, frames, stamp: STAMP });
	assert.deepEqual(Object.keys(options.bar), ['about']);
	assert.deepEqual(haloShell({ canvas, mount, frames, stamp: STAMP, rows: null }), options);
});

test('haloShell with the rows of the game gives them as the bar\'s menu and keeps the rest', () => {
	const rows = { menu: { sound() {}, video() {}, mouse: { rows() {} }, touch: { rows() {} } } };
	const options = haloShell({ canvas: {}, mount: {}, frames: () => 0, stamp: STAMP, rows });
	assert.equal(options.bar.menu, rows.menu);
	assert.deepEqual(options.bar.about, { label: 'About Halo', help: 'What this page runs, and which build.' });
	assert.deepEqual(Object.keys(options.bar).sort(), ['about', 'menu']);
	assert.equal(options.effects, false);
	assert.equal(options.sdl, true);
});

test('haloShell with the key provider gives it to the shell, and How to play with the menu of the rows; without it the menu is the rows\' own', () => {
	const rows = { menu: { sound() {}, video() {}, mouse: { rows() {} }, gamepad: { rows() {} }, touch: { rows() {} } } };
	const keys = { actions: [] };
	const options = haloShell({ canvas: {}, mount: {}, frames: () => 0, stamp: STAMP, rows, keys });
	assert.equal(options.keys, keys);
	assert.equal(options.bar.menu.howTo, haloHowTo);
	for (const name of Object.keys(rows.menu)) assert.equal(options.bar.menu[name], rows.menu[name], name);
	assert.equal(rows.menu.howTo, undefined, 'the menu of the rows is not changed');
	const without = haloShell({ canvas: {}, mount: {}, frames: () => 0, stamp: STAMP, rows });
	assert.equal(without.keys, undefined);
	assert.equal(without.bar.menu, rows.menu);
});

/** The shell's kit for How to play, as text: what the page asks it to draw, and for which keys. */
function fakeKit(bindings = {}, { touchOff = false } = {}) {
	const picture = (pair) => (pair ? `${pair[1]}` : '-');
	return {
		touchOff,
		keysOf: (action) => bindings[action] ?? [],
		caps: (pairs) => `CAPS(${pairs.filter(Boolean).map(picture).join(' ')})`,
		cluster: (places) => `CLUSTER(${['up', 'down', 'left', 'right'].map((place) => picture(places[place])).join(' ')})`,
		row: (caps, text) => `ROW[${caps} | ${text}]`,
		capCode: (code, label) => `CODE(${code} ${label})`,
		capText: (text) => `TEXT(${text})`,
	};
}
const WASD = { 'controls.move_forward': ['W'], 'controls.move_backward': ['S'], 'controls.strafe_left': ['A'], 'controls.strafe_right': ['D'], 'controls.jump': ['Space'], 'controls.crouch': ['C'] };

test('How to play draws WASD as the keys of a keyboard, and Jump and Crouch beside it', () => {
	const html = haloHowTo.keyboard(fakeKit(WASD));
	assert.equal(html, 'ROW[CLUSTER(W S A D) | Move forward and back, and strafe left and right]ROW[CAPS(Space C) | Jump and crouch]');
});

test('How to play draws the arrow keys as a second cluster, when an action has them, and keeps a mouse button out of a cluster', () => {
	const html = haloHowTo.keyboard(fakeKit({ ...WASD, 'controls.move_forward': ['W', 'Up'], 'controls.move_backward': ['Mouse Middle', 'Down'], 'controls.jump': [], 'controls.crouch': ['Left Ctrl'] }));
	assert.equal(html, 'ROW[CLUSTER(W - A D) | Move forward and back, and strafe left and right]ROW[CLUSTER(Up Down - -) | Move forward and back]ROW[CAPS(Left Ctrl) | Jump and crouch]');
});

test('How to play says nothing of a keyboard that has no movement keys, and nothing of Jump and Crouch with no key', () => {
	assert.equal(haloHowTo.keyboard(fakeKit({})), '');
	assert.equal(haloHowTo.keyboard(fakeKit({ 'controls.jump': ['Mouse 4'] })), '', 'a mouse button is for the Mouse section');
});

test('How to play has the touch screen unless the touch controls are never used, and a note under the mouse', () => {
	assert.match(haloHowTo.more(fakeKit()), /<h3>Touch screen<\/h3>/);
	assert.match(haloHowTo.more(fakeKit()), /stick on the left/);
	assert.equal(haloHowTo.more(fakeKit({}, { touchOff: true })), '');
	assert.match(haloHowTo.mouseNote, /Move the mouse to look around/);
});

test('haloShell with the saved data gives the shell its Export, Import and Forget: the module is bar.data, Forget asks first and clears it, and the button says that the maps stay', async () => {
	let cleared = 0;
	const saved = { available() { return true; }, files() {}, importable() {}, read() {}, apply() {}, accept: '.zip', limits: {}, clear: async () => { cleared++; } };
	const options = haloShell({ canvas: {}, mount: {}, frames: () => 0, stamp: STAMP, saved });
	assert.equal(options.bar.data, saved);
	assert.match(options.forget.confirm, /saved games and the settings/);
	assert.match(options.forget.confirm, /maps that were downloaded stay/);
	assert.equal(options.forget.clear.length, 0);
	await options.forget.clear();
	assert.equal(cleared, 1);
	assert.match(options.stage.texts['b-forget'].title, /saved games and the settings/);
	assert.match(options.stage.texts['b-forget'].title, /downloaded maps stay/);
	assert.equal(options.stage.label, 'Halo: Combat Evolved');
	assert.equal(options.stage.about, aboutHtml(STAMP), 'and the rest of the stage is as it was');
});

test('haloShell without the saved data has no data and no forget: the options are as they were', () => {
	const options = haloShell({ canvas: {}, mount: {}, frames: () => 0, stamp: STAMP });
	assert.equal(options.bar.data, undefined);
	assert.equal(options.forget, undefined);
	assert.equal(options.stage.texts, undefined);
});
