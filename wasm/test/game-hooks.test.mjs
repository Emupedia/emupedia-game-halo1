// What ends the shell when the game ends (wasm/web/game-hooks.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { endGame, watchCrashes, wrapGameOptions } from '../web/game-hooks.js';

// a window that only keeps listeners, and an event on it (what the browser gives an 'error' or an 'unhandledrejection' listener)
function watched() {
	const listeners = { error: [], unhandledrejection: [] };
	const crashes = [];
	watchCrashes({ addEventListener: (type, listener) => listeners[type].push(listener) }, (error) => crashes.push(error));
	const send = (type, event) => listeners[type].forEach((listener) => listener(event));
	return { crashes, thrown: (error) => send('error', { error }), rejected: (reason) => send('unhandledrejection', { reason }) };
}
// what Emscripten's worker.onerror throws again on the page: the worker's own ErrorEvent
const fromWorker = (message, filename = 'https://site/halo.js?v=1') => ({ filename, lineno: 198, message });
const fromEngine = (error) => Object.assign(error, { stack: `${error.name}: ${error.message}\n    at halo-st.wasm.game_tick (https://site/halo-st.wasm?v=1:wasm-function[1]:0x2)\n    at https://site/halo-st.js?v=1:3:4` });

test('a trap on a thread of the game is a crash, whatever file the browser names for it', () => {
	for (const filename of ['https://site/halo.js?v=1', 'https://site/halo.wasm?v=1', 'wasm://wasm/0a1b2c3d']) {
		const page = watched();
		page.thrown(fromWorker('Uncaught RuntimeError: memory access out of bounds', filename));
		assert.equal(page.crashes.length, 1, filename);
	}
});

test('a trap with no threads is a crash, thrown or rejected', () => {
	const thrown = watched(), rejected = watched();
	thrown.thrown(new WebAssembly.RuntimeError('unreachable'));
	rejected.rejected(new WebAssembly.RuntimeError('unreachable'));
	assert.deepEqual([thrown.crashes.length, rejected.crashes.length], [1, 1]);
});

test('a stack overflow in the game is a crash', () => {
	const threads = watched(), single = watched();
	threads.thrown(fromWorker('Uncaught RangeError: Maximum call stack size exceeded'));
	single.rejected(fromEngine(new RangeError('Maximum call stack size exceeded')));
	assert.deepEqual([threads.crashes.length, single.crashes.length], [1, 1]);
});

test('an error that is not the game\'s end is not a crash', () => {
	const page = watched();
	page.thrown(new TypeError('a script of the page'));
	page.thrown(new RangeError('a script of the page, not the game'));
	page.thrown(fromWorker('Uncaught TypeError: cannot read properties of undefined'));
	page.thrown(null);                                                     // (a file that did not load has no error)
	page.thrown('text');
	page.rejected(undefined);
	page.rejected(new Error('a download that failed'));
	assert.deepEqual(page.crashes, []);
});

test('a crash is told once, however many errors follow it', () => {
	const page = watched();
	page.thrown(fromWorker('Uncaught RuntimeError: unreachable'));
	page.thrown(fromWorker('Uncaught RuntimeError: unreachable'));
	page.rejected(new WebAssembly.RuntimeError('unreachable'));
	assert.equal(page.crashes.length, 1);
});

test('kinds 3 and 4 of haloMessage end the game before the original runs, and other kinds do not', () => {
	const calls = [];
	const options = { haloMessage: (kind, text) => { calls.push(['message', kind, text]); return `result ${kind}`; } };
	assert.equal(wrapGameOptions(options, () => calls.push(['end'])), options);
	assert.equal(options.haloMessage(3, 'fatal'), 'result 3');
	assert.deepEqual(calls, [['end'], ['message', 3, 'fatal']]);
	calls.length = 0;
	options.haloMessage(4, 'quit');
	assert.deepEqual(calls, [['end'], ['message', 4, 'quit']]);
	calls.length = 0;
	for (const kind of [0, 2, 5, 6]) options.haloMessage(kind, 'text');
	assert.deepEqual(calls.map(([name]) => name), ['message', 'message', 'message', 'message']);
});

test('onAbort and onExit end the game first and keep the original\'s result', () => {
	const calls = [];
	const options = { onAbort: (what) => { calls.push(['abort', what]); return 'a'; }, onExit: (status) => { calls.push(['exit', status]); return 'e'; } };
	wrapGameOptions(options, () => calls.push(['end']));
	assert.equal(options.onAbort('stack overflow'), 'a');
	assert.equal(options.onExit(0), 'e');
	assert.deepEqual(calls, [['end'], ['abort', 'stack overflow'], ['end'], ['exit', 0]]);
});

test('members other than the three are the same objects', () => {
	const members = { canvas: {}, arguments: ['--A=1'], print() {}, printErr() {}, haloAsk() {}, haloNetSend() {}, haloP2P() {} };
	const options = { ...members, haloMessage() {}, onAbort() {}, onExit() {} };
	wrapGameOptions(options, () => {});
	for (const [name, value] of Object.entries(members)) assert.equal(options[name], value, name);
});

test('a missing original is tolerated', () => {
	let ended = 0;
	const options = wrapGameOptions({}, () => { ended++; });
	assert.equal(options.haloMessage(3, 'x'), undefined);
	assert.equal(options.onAbort('x'), undefined);
	assert.equal(options.onExit(1), undefined);
	assert.equal(ended, 3);
});

test('endGame stops the shell and leaves fullscreen only when something is fullscreen', async () => {
	let stopped = 0, exits = 0;
	const shell = { stop() { stopped++; } };
	const doc = { fullscreenElement: null, exitFullscreen() { exits++; return Promise.resolve(); } };
	endGame({ shell, doc });
	assert.deepEqual([stopped, exits], [1, 0]);
	doc.fullscreenElement = {};
	endGame({ shell, doc });
	assert.deepEqual([stopped, exits], [2, 1]);
	doc.exitFullscreen = () => Promise.reject(new Error('not fullscreen any more'));
	endGame({ shell, doc });                                               // (a refusal is not the page's trouble)
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(stopped, 3);
});

test('endGame also stops what the page started for the game, and a stop that throws does not keep the others', () => {
	const calls = [];
	const shell = { stop() { calls.push('shell'); } };
	const doc = { fullscreenElement: null };
	endGame({ shell, doc, stops: [() => calls.push('watch'), () => { throw new Error('already stopped'); }, () => calls.push('pause')] });
	assert.deepEqual(calls.sort(), ['pause', 'shell', 'watch']);
});
