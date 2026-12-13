// The page's client of the engine's setting mailbox (wasm/web/settings-link.js), against a model of the game's side of it (port/web/src/web_settings.c).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAUSE_ASK, PAUSE_STATE, STATUS, WORDS, settingsLink } from '../web/settings-link.js';

const HEADER = new URL('../../port/web/src/web_settings.h', import.meta.url);
const camel = (name) => name.replace(/_(\w)/g, (_, letter) => letter.toUpperCase());

/** The game's side: a module over shared memory, whose `step()` is one frame shown (the poll of web_settings.c), and a table of settings. `silent` is a game that shows no frames. */
function makeGame({ at = 64, settings = { 'audio.music_volume': '1.0', 'display.fov': '0.0' } } = {}) {
	const buffer = new SharedArrayBuffer(4096);
	const HEAPU8 = new Uint8Array(buffer);
	const words = new Int32Array(buffer, at, WORDS.count);
	const game = { HEAPU8, HEAPU32: new Uint32Array(buffer), _web_mailbox: () => at, silent: false, settings, handled: [], words, changes: 0, last: 0, step };
	const text = (offset) => { const bytes = HEAPU8.slice(at + offset, at + offset + WORDS.textBytes); const end = bytes.indexOf(0); return new TextDecoder().decode(bytes.subarray(0, end < 0 ? bytes.length : end)); };
	function step() {
		if (game.silent) return;
		Atomics.store(words, WORDS.changes, game.changes);
		const request = Atomics.load(words, WORDS.request);
		if (request === game.last) return;
		const [verb, name, ...rest] = text(WORDS.requestText * 4).split(' ');
		const value = rest.join(' ');
		game.handled.push(`${verb} ${name}${verb === 'set' ? ' ' + value : ''}`);
		let status = STATUS.done, reply = '';
		if (/^(server|network)\./.test(name)) status = STATUS.notAllowed;
		else if (!(name in settings)) status = STATUS.noSuchSetting;
		else if (verb === 'set' && value === 'bad') status = STATUS.badValue;
		else {
			if (verb === 'set') { settings[name] = value; game.changes++; if (name === 'display.max_fps') status = STATUS.notKept; }
			reply = settings[name];
		}
		HEAPU8.fill(0, at + WORDS.replyText * 4, at + WORDS.replyText * 4 + WORDS.textBytes);
		HEAPU8.set(new TextEncoder().encode(reply), at + WORDS.replyText * 4);
		Atomics.store(words, WORDS.status, status);
		game.last = request;
		Atomics.store(words, WORDS.reply, request);
	}
	return game;
}

/** A clock that the test moves: timers run in order of their time, and the game shows a frame every 10 ms of it. */
function makeClock(game) {
	const timers = [];
	let time = 0, frame = 0;
	const clock = {
		now: () => time,
		schedule: (fn, ms) => { timers.push({ at: time + ms, fn }); },
		async advance(ms) {
			const end = time + ms;
			while (time < end) {
				time = Math.min(end, time + 5);
				if (time - frame >= 10) { frame = time; game.step(); }
				for (const timer of timers.filter((t) => t.at <= time)) { timers.splice(timers.indexOf(timer), 1); timer.fn(); }
				await Promise.resolve(); await Promise.resolve();
			}
		},
	};
	return clock;
}

const linkFor = (game, clock) => settingsLink(() => game, { schedule: clock.schedule, now: clock.now });

test('the words and the statuses are the C header\'s', () => {
	const header = fs.readFileSync(HEADER, 'utf8');
	const numbers = Object.fromEntries([...header.matchAll(/\b(_?[A-Za-z][A-Za-z0-9_]*)\s*=\s*(\d+)\s*,/g)].map(([, name, value]) => [name, Number(value)]));
	const words = {}, statuses = {}, asks = {}, states = {};
	for (const [name, value] of Object.entries(numbers)) {
		let match;
		if ((match = /^_web_pause_ask_(\w+)$/.exec(name))) asks[camel(match[1])] = value;
		else if ((match = /^_web_pause_(\w+)$/.exec(name))) states[camel(match[1])] = value;
		else if ((match = /^_web_settings_(done|no_such_setting|not_allowed|bad_value|not_kept)$/.exec(name))) statuses[camel(match[1])] = value;
		else if ((match = /^_web_settings_(\w+)$/.exec(name))) words[camel(match[1])] = value;
	}
	words.textBytes = numbers.WEB_SETTINGS_TEXT_BYTES;
	words.count = numbers.WEB_SETTINGS_WORDS;
	assert.deepEqual({ ...WORDS }, words);
	assert.deepEqual({ ...STATUS }, statuses);
	assert.deepEqual({ ...PAUSE_ASK }, { none: asks.none, pause: asks.pause, resume: asks.resume });
	assert.deepEqual({ ...PAUSE_STATE }, { running: states.running, byPage: states.byPage, otherwise: states.otherwise, impossible: states.impossible });
});

test('a set and a get are answered with what the game holds', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	const done = link.set('audio.music_volume', '0.5');
	await clock.advance(40);
	assert.deepEqual(await done, { status: 'done', value: '0.5' });
	const read = link.get('audio.music_volume');
	await clock.advance(40);
	assert.deepEqual(await read, { status: 'done', value: '0.5' });
	assert.deepEqual(game.handled, ['set audio.music_volume 0.5', 'get audio.music_volume']);
});

test('each status of the game has its name, and a value with spaces is kept whole', async () => {
	const game = makeGame({ settings: { 'audio.music_volume': '1.0', 'display.max_fps': '0', 'input.touch_controls': 'auto' } });
	const clock = makeClock(game), link = linkFor(game, clock);
	const ask = async (promise) => { await clock.advance(40); return promise; };
	assert.equal((await ask(link.get('audio.nothing'))).status, 'noSuchSetting');
	assert.equal((await ask(link.get('server.password'))).status, 'notAllowed');
	assert.equal((await ask(link.set('audio.music_volume', 'bad'))).status, 'badValue');
	assert.deepEqual(await ask(link.set('display.max_fps', '60')), { status: 'notKept', value: '60' });
	assert.deepEqual(await ask(link.set('input.touch_controls', 'a b')), { status: 'done', value: 'a b' });
});

test('a request waits for the one before it: one at a time', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	const first = link.get('audio.music_volume'), second = link.get('display.fov'), third = link.set('display.fov', '90');
	assert.equal(game.words[WORDS.request], 1, 'the first is written at once');
	await clock.advance(15);
	assert.equal(game.words[WORDS.request], 2, 'the second goes out when the first is answered');
	await clock.advance(60);
	assert.deepEqual((await Promise.all([first, second, third])).map((answer) => answer.value), ['1.0', '0.0', '90']);
	assert.deepEqual(game.handled, ['get audio.music_volume', 'get display.fov', 'set display.fov 90']);
});

test('no answer in 1500 ms is a timeout, never a rejection', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	game.silent = true;
	let answer = null;
	link.get('audio.music_volume').then((value) => { answer = value; });
	await clock.advance(1490);
	assert.equal(answer, null);
	await clock.advance(30);
	assert.deepEqual(answer, { status: 'timeout', value: '' });
});

test('a late answer is not taken for the next request\'s', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	game.silent = true;
	const lost = link.set('audio.music_volume', '0.2');
	await clock.advance(1600);
	assert.equal((await lost).status, 'timeout');
	// (the game is not drawing yet: the request that was not answered still stands, and the page writes nothing over it)
	game.silent = false;
	const refused = link.get('display.fov');
	await clock.advance(5);
	// (a request that is sent and waits for the game would be pending here: the real timer is later than every step of the promises)
	assert.deepEqual(await Promise.race([refused, new Promise((resolve) => setTimeout(resolve, 0, 'pending'))]), { status: 'timeout', value: '' });
	assert.equal(game.words[WORDS.request], 1);
	// (the game shows a frame: the old request is done, and the next is the page's own)
	await clock.advance(20);
	assert.equal(game.settings['audio.music_volume'], '0.2');
	const next = link.get('display.fov');
	await clock.advance(40);
	assert.deepEqual(await next, { status: 'done', value: '0.0' });
});

test('with no mailbox in the engine nothing is asked and nothing throws', async () => {
	for (const module of [null, {}, { _web_mailbox: () => 0 }]) {
		const clock = makeClock({ step() {} }), link = settingsLink(() => module, { schedule: clock.schedule, now: clock.now });
		assert.equal(link.available(), false);
		assert.deepEqual(await link.get('audio.music_volume'), { status: 'unavailable', value: '' });
		assert.deepEqual(await link.set('audio.music_volume', '1'), { status: 'unavailable', value: '' });
		assert.equal(link.changes(), 0);
		assert.equal(link.pauseState(), PAUSE_STATE.impossible);
		assert.doesNotThrow(() => link.askPause(PAUSE_ASK.pause));
		assert.equal(link.cached('audio.music_volume'), null);
	}
});

test('the counter goes on from the words, and skips 0 when it wraps', async () => {
	const game = makeGame(), clock = makeClock(game);
	Atomics.store(game.words, WORDS.request, 2147483647);
	Atomics.store(game.words, WORDS.reply, 2147483647);
	game.last = 2147483647;
	const link = linkFor(game, clock);
	const answer = link.get('display.fov');
	assert.equal(game.words[WORDS.request], 1);
	await clock.advance(40);
	assert.equal((await answer).status, 'done');
});

test('a request that does not fit the 128 bytes is refused before it is sent', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	assert.deepEqual(await link.set('input.touch_controls', 'x'.repeat(130)), { status: 'badValue', value: '' });
	assert.deepEqual(await link.set('input.touch_controls', 'é'.repeat(60)), { status: 'badValue', value: '' });
	assert.equal(game.words[WORDS.request], 0);
	assert.equal(game.handled.length, 0);
});

test('cached has what the last answers said, and only those', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	assert.equal(link.cached('display.fov'), null);
	const read = link.get('display.fov');
	await clock.advance(40);
	await read;
	assert.equal(link.cached('display.fov'), '0.0');
	const refused = link.set('display.fov', 'bad');
	await clock.advance(40);
	await refused;
	assert.equal(link.cached('display.fov'), '0.0');
	const wrote = link.set('display.fov', '95');
	await clock.advance(40);
	await wrote;
	assert.equal(link.cached('display.fov'), '95');
});

test('the changes and the clock are the words the game writes, and the pause request is the page\'s', async () => {
	const game = makeGame(), clock = makeClock(game), link = linkFor(game, clock);
	game.changes = 7;
	game.step();
	assert.equal(link.changes(), 7);
	Atomics.store(game.words, WORDS.pauseState, PAUSE_STATE.byPage);
	assert.equal(link.pauseState(), PAUSE_STATE.byPage);
	link.askPause(PAUSE_ASK.pause);
	assert.equal(game.words[WORDS.pauseRequest], PAUSE_ASK.pause);
	link.askPause(PAUSE_ASK.resume);
	assert.equal(game.words[WORDS.pauseRequest], PAUSE_ASK.resume);
});

test('the address of the words is asked of the engine once for a module, not on every look', async () => {
	const game = makeGame(), clock = makeClock(game);
	let asked = 0;
	const address = game._web_mailbox;
	game._web_mailbox = () => { asked++; return address(); };
	const link = linkFor(game, clock);
	for (let i = 0; i < 5; i++) { link.changes(); link.pauseState(); link.available(); }
	const read = link.get('display.fov');
	await clock.advance(40);
	await read;
	assert.equal(asked, 1);
	// (another module: another game, another address)
	const other = makeGame({ at: 128 });
	let current = game;
	const switching = settingsLink(() => current, { schedule: clock.schedule, now: clock.now });
	switching.changes();
	current = other;
	Atomics.store(other.words, WORDS.changes, 9);
	assert.equal(switching.changes(), 9);
});
