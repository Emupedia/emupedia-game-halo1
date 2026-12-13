// What ends the shell when the game ends (wasm/web/game-hooks.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { endGame, wrapGameOptions } from '../web/game-hooks.js';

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
