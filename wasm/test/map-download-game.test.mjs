// The page's download of a map that the game asks for (wasm/web/map-download-game.js), with a fake worker, a fake lock and a fake manifest.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { domPanel, gameMapDownload } from '../web/map-download-game.js';
import { messageFor } from '../web/map-download-view.js';

const CHUNK = 1024, URL_OF_MANIFEST = 'https://site.test/game/maps.json';
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const sizes = { 'ui.map': 3000, 'bloodgulch.map': 2500, 'a10.map': 5000 };

/** maps.json as it is read from the page: three small maps. */
function rawManifest() {
	const maps = {};
	for (const [name, bytes] of Object.entries(sizes)) {
		const sha256 = [];
		for (let at = 0; at < bytes; at += CHUNK) sha256.push(hash(Buffer.alloc(Math.min(CHUNK, bytes - at), at)));
		maps[name] = { bytes, base: 'https://maps.test/site/', sha256 };
	}
	return { build: ['01.10.12.2276'], chunk: CHUNK, maps };
}

function fakeWorker() {
	const worker = { messages: [], terminated: false, onmessage: null, onerror: null, postMessage(message) { worker.messages.push(message); }, terminate() { worker.terminated = true; }, emit(data) { worker.onmessage({ data }); } };
	return worker;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
async function until(condition, what) {
	for (let tries = 0; tries < 200 && !condition(); tries++) await settle();
	assert.ok(condition(), what);
}

/**
 * What the page is given, and what it did: the order of lock, worker and release, the workers, what the panel was told (a view { details, fraction }, or 'hidden'), the clock that the meter reads,
 * the functions that the page would run every half second (tick runs them), and how often the manifest was read.  cancel() is the Cancel button.
 */
function setup({ manifest = rawManifest(), lock, stopGraceMs = 30 } = {}) {
	const events = [], workers = [], shown = [], ticks = [], logs = [], clock = { time: 0 };
	let reads = 0, pressed = null;
	const env = {
		manifestUrl: URL_OF_MANIFEST,
		loadManifest: async () => { reads++; if (manifest instanceof Error) throw manifest; return manifest; },
		lock: lock ?? (async () => { events.push('lock'); return async () => { events.push('release'); }; }),
		startWorker: () => { const worker = fakeWorker(); workers.push(worker); events.push('worker'); return worker; },
		panel: { show: (view) => shown.push(view), hide: () => shown.push('hidden'), onCancel: (fn) => { pressed = fn; } },
		now: () => clock.time,
		every: (fn) => { ticks.push(fn); return () => { ticks.splice(ticks.indexOf(fn), 1); }; },
		stopGraceMs,
		log: (line) => logs.push(line),
	};
	const downloads = gameMapDownload(env);
	/** a request, and the reports it gets, as the library of the web build is given them */
	const ask = (name, options) => {
		const reports = [];
		const done = downloads.request(name, (state, message) => reports.push(message === undefined ? [state] : [state, message]), options);
		return { reports, done };
	};
	return { events, workers, shown, logs, clock, ticks, tick: () => [...ticks].forEach((fn) => fn()), cancel: () => pressed(), reads: () => reads, manifest, ask };
}

test('a map of the manifest is downloaded by the worker, reported fetching and then done, with a progress bar that says how it goes', async () => {
	const s = setup();
	const { reports } = s.ask('levels\\test\\bloodgulch\\bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	assert.deepEqual(s.events, ['lock', 'worker']);
	// (makeRoom: the player cannot press Delete from the game, so the worker may remove the maps that were written longest ago)
	assert.deepEqual(s.workers[0].messages, [{ type: 'download', manifest: s.manifest, manifestUrl: URL_OF_MANIFEST, names: ['bloodgulch.map'], makeRoom: true }]);
	assert.deepEqual(reports, [['fetching']]);
	// (the panel is there as soon as the worker is, with what the manifest says of the map)
	assert.deepEqual(s.shown.at(-1), { details: 'Downloading bloodgulch.map   0%   0 of 0 MB   calculating...', fraction: 0 });
	s.workers[0].emit({ type: 'progress', file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 1, count: 1, doneAll: 12000000, totalAll: 22571008 });
	assert.deepEqual(s.shown.at(-1), { details: 'Downloading bloodgulch.map   53%   12 of 23 MB   calculating...', fraction: 12000000 / 22571008 });
	s.clock.time = 2000;
	s.workers[0].emit({ type: 'progress', file: 'bloodgulch.map', done: 14000000, total: 22571008, index: 1, count: 1, doneAll: 14000000, totalAll: 22571008 });
	// (2 MB in the 2 s since the worker's first message: 1 MB a second, and not the 7 that the panel's own first line, which had no bytes, would make of it)
	assert.deepEqual(s.shown.at(-1), { details: 'Downloading bloodgulch.map   62%   14 of 23 MB   1.0 MB/s   9 s left', fraction: 14000000 / 22571008 });
	s.workers[0].emit({ type: 'done', fetched: ['bloodgulch.map'], files: ['bloodgulch.map'], bytes: 2500 });
	await until(() => reports.length === 2, 'done is reported');
	assert.deepEqual(reports, [['fetching'], ['done']]);
	assert.equal(s.shown.at(-1), 'hidden');
	assert.deepEqual(s.events, ['lock', 'worker', 'release']);
	assert.equal(s.workers[0].terminated, true);
});

test('the numbers begin again for each map, and a download that gets no bytes says so, each half second that the page looks', async () => {
	const s = setup();
	s.ask('bloodgulch');
	const second = s.ask('a10');
	await until(() => s.workers.length === 1, 'the worker is started');
	assert.equal(s.ticks.length, 1, 'the page looks while a download runs');
	s.clock.time = 3000;
	s.tick();
	assert.equal(s.shown.at(-1).details, 'Downloading bloodgulch.map   0%   0 of 0 MB   waiting for data...');
	s.workers[0].emit({ type: 'done', fetched: ['bloodgulch.map'], files: ['bloodgulch.map'], bytes: 2500 });
	await until(() => s.workers.length === 2, 'the second worker is started');
	assert.equal(s.ticks.length, 1, 'one look at a time');
	assert.deepEqual(s.shown.at(-1), { details: 'Downloading a10.map   0%   0 of 0 MB   calculating...', fraction: 0 });
	s.workers[1].emit({ type: 'done', fetched: ['a10.map'], files: ['a10.map'], bytes: 5000 });
	await until(() => second.reports.length === 2, 'the second is done');
	assert.equal(s.ticks.length, 0, 'it stops looking when nothing runs');
});

test('a map that the game asked for to have it later is called the next level, and one that it waits for is not', async () => {
	const s = setup();
	s.ask('a10', { ahead: true });
	await until(() => s.workers.length === 1, 'the worker is started');
	assert.equal(s.shown.at(-1).details, 'Next level: a10.map   0%   0 of 0 MB   calculating...');
	s.workers[0].emit({ type: 'progress', file: 'a10.map', done: 2000, total: 5000, index: 1, count: 1, doneAll: 2000, totalAll: 5000 });
	assert.match(s.shown.at(-1).details, /^Next level: a10\.map   40%/);
	s.workers[0].emit({ type: 'done', fetched: ['a10.map'], files: ['a10.map'], bytes: 5000 });
	await until(() => s.ticks.length === 0, 'it is done');
	s.ask('bloodgulch', { ahead: false });
	await until(() => s.workers.length === 2, 'the next worker is started');
	assert.match(s.shown.at(-1).details, /^Downloading bloodgulch\.map /);
});

test('Cancel tells the game once, hides the panel, asks the worker to stop, and lets the next map in the queue run when the worker has ended', async () => {
	const s = setup();
	const first = s.ask('bloodgulch');
	const second = s.ask('a10');
	await until(() => s.workers.length === 1, 'the worker is started');
	s.cancel();
	assert.deepEqual(first.reports, [['fetching'], ['cancelled']]);
	assert.equal(s.shown.at(-1), 'hidden');
	assert.deepEqual(s.workers[0].messages.at(-1), { type: 'stop' });
	// (the worker ends after its chunk; what it still says is not the player's business)
	s.workers[0].emit({ type: 'progress', file: 'bloodgulch.map', done: 1024, total: 2500, index: 1, count: 1, doneAll: 1024, totalAll: 2500 });
	assert.equal(s.shown.at(-1), 'hidden');
	s.workers[0].emit({ type: 'error', kind: 'stopped', message: 'bloodgulch.map: stopped after 1024 bytes' });
	await until(() => s.workers.length === 2, 'the next map runs');
	assert.deepEqual(first.reports, [['fetching'], ['cancelled']]);
	assert.deepEqual(s.events, ['lock', 'worker', 'release', 'lock', 'worker']);
	assert.deepEqual(second.reports, [['fetching']]);
	assert.equal(s.workers[0].terminated, true);
	assert.equal(s.ticks.length, 1);
	s.cancel();
	assert.deepEqual(second.reports, [['fetching'], ['cancelled']]);
});

test('a worker that does not answer a Cancel is ended after the grace time, and a map asked for again waits for it and then begins', async () => {
	const s = setup({ stopGraceMs: 20 });
	const first = s.ask('bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	s.cancel();
	const again = s.ask('bloodgulch');
	await settle();
	assert.deepEqual(again.reports, [], 'it does not join the download that was cancelled');
	assert.equal(s.workers[0].terminated, false, 'the worker is given its time');
	await new Promise((resolve) => setTimeout(resolve, 80));
	assert.equal(s.workers[0].terminated, true, 'the worker is ended');
	await until(() => s.workers.length === 2, 'the map is asked for again');
	assert.deepEqual(first.reports, [['fetching'], ['cancelled']]);
	assert.deepEqual(again.reports, [['fetching']]);
	assert.deepEqual(s.events, ['lock', 'worker', 'release', 'lock', 'worker']);
});

test('a Cancel with nothing downloading does nothing, and one before the lock is given stops the map from starting', async () => {
	const none = setup();
	none.cancel();
	assert.deepEqual(none.shown, []);
	let give = null;
	const s = setup({ lock: () => new Promise((resolve) => { give = () => resolve(async () => {}); }) });
	const waiting = s.ask('bloodgulch');
	await until(() => give !== null, 'the lock is asked for');
	s.cancel();
	assert.deepEqual(waiting.reports, [['cancelled']]);
	give();
	await settle();
	await settle();
	assert.equal(s.workers.length, 0, 'no worker is started for a map that was cancelled');
});

test('a level name is read as ?map= is, a bare map name too', async () => {
	const s = setup();
	s.ask('a10');
	await until(() => s.workers.length === 1, 'the worker is started');
	assert.deepEqual(s.workers[0].messages[0].names, ['a10.map']);
});

test('no manifest, one that cannot be read, a name that is not in it, a Custom Edition map and no name are declined, with no lock and no worker', async () => {
	for (const [manifest, name] of [[null, 'bloodgulch'], [new Error('offline'), 'bloodgulch'], [{ build: [], chunk: 0, maps: {} }, 'bloodgulch'], [rawManifest(), 'nosuchmap'], [rawManifest(), 'custom_maps\\mymap'], [rawManifest(), ''], [rawManifest(), 'levels\\a10\\a10\\..\\..']]) {
		const s = setup({ manifest });
		const { reports, done } = s.ask(name);
		await done;
		assert.deepEqual(reports, [['declined']], `${name} with ${manifest instanceof Error ? 'an error' : JSON.stringify(manifest)?.slice(0, 20)}`);
		assert.deepEqual(s.events, []);
		assert.equal(s.workers.length, 0);
	}
});

test('a worker that fails is reported failed with the launcher\'s sentence, and the lock and the worker are let go', async () => {
	for (const [kind, message] of [['network', 'bloodgulch.map: the server answered 404'], ['bytes', 'bloodgulch.map: chunk 0 is not the one the manifest has (3 tries)'], ['room', 'The maps need 150 MB more and the browser has 30 MB free.'], ['header', 'bloodgulch.map does not begin as a map that the game loads']]) {
		const s = setup();
		const { reports } = s.ask('bloodgulch');
		await until(() => s.workers.length === 1, 'the worker is started');
		s.workers[0].emit({ type: 'error', kind, message });
		await until(() => reports.length === 2, 'the failure is reported');
		assert.deepEqual(reports[1], ['failed', messageFor({ kind, message }, true)]);
		// (the game's dialog has room for two short lines, so what the error said is for the log)
		assert.ok(s.logs.some((line) => line.includes('bloodgulch.map') && line.includes(message)), `${kind}: the log has what the error said`);
		assert.deepEqual(s.events, ['lock', 'worker', 'release']);
		assert.equal(s.workers[0].terminated, true);
	}
});

test('the maps that the worker removed to make room are in the log and in the panel, which goes on saying so while the map comes', async () => {
	const s = setup();
	const { reports } = s.ask('levels\\test\\bloodgulch\\bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	s.workers[0].emit({ type: 'removed', names: ['a10.map', 'a30.map'] });
	assert.ok(s.logs.some((line) => line.includes('a10.map, a30.map') && line.includes('bloodgulch.map')), 'the log names them');
	assert.match(s.shown.at(-1).details, /Downloading bloodgulch\.map.*Removed a10\.map, a30\.map to make room\.$/);
	s.workers[0].emit({ type: 'progress', file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 1, count: 1, doneAll: 12000000, totalAll: 22571008 });
	assert.match(s.shown.at(-1).details, /12 of 23 MB.*Removed a10\.map, a30\.map to make room\.$/);
	s.workers[0].emit({ type: 'done', fetched: ['bloodgulch.map'], files: ['bloodgulch.map'], bytes: 2500, removed: ['a10.map', 'a30.map'] });
	await until(() => reports.length === 2, 'done is reported');
	assert.deepEqual(reports[1], ['done']);
});

test('the figures of a refusal for room, which the worker sends with the error, are in the game\'s sentence', async () => {
	const s = setup();
	const { reports } = s.ask('bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	s.workers[0].emit({ type: 'error', kind: 'small', message: 'The maps need 177 MB more ...', quota: 845e6, usage: 793e6 });
	await until(() => reports.length === 2, 'the failure is reported');
	assert.deepEqual(reports[1], ['failed', 'This site may keep 845 MB.\r\nThe map needs more room.']);
});

test('a worker that cannot run is reported failed too', async () => {
	const s = setup();
	const { reports } = s.ask('bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	s.workers[0].onerror({ message: 'the script did not load' });
	await until(() => reports.length === 2, 'the failure is reported');
	assert.deepEqual(reports[1], ['failed', messageFor(new Error('the script did not load'), true)]);
});

test('a lock that another tab holds is reported failed, with the sentence for it, and no worker is started', async () => {
	const s = setup({ lock: async () => { throw new Error('Another tab is busy with the maps.'); } });
	const { reports, done } = s.ask('bloodgulch');
	await done;
	await until(() => reports.length === 1, 'the failure is reported');
	assert.equal(reports[0][0], 'failed');
	assert.match(reports[0][1], /another tab/i);
	assert.equal(s.workers.length, 0);
	// (a browser with no locks is not told it is "busy": the dialog gets the general sentence, and the log what is wrong)
	const other = setup({ lock: async () => { throw new Error('This browser cannot safely coordinate map storage between tabs.'); } });
	const second = other.ask('bloodgulch');
	await until(() => second.reports.length === 1, 'the failure is reported');
	assert.equal(second.reports[0][0], 'failed');
	assert.doesNotMatch(second.reports[0][1], /another tab/i);
	assert.ok(other.logs.some((line) => /cannot safely coordinate/.test(line)));
});

test('requests for two maps are served one after the other, in order', async () => {
	const s = setup();
	const first = s.ask('bloodgulch');
	const second = s.ask('a10');
	await until(() => s.workers.length === 1, 'the first worker is started');
	await settle();
	assert.equal(s.workers.length, 1, 'the second map waits');
	assert.deepEqual(first.reports, [['fetching']]);
	assert.deepEqual(second.reports, []);
	s.workers[0].emit({ type: 'done', fetched: ['bloodgulch.map'], files: ['bloodgulch.map'], bytes: 2500 });
	await until(() => s.workers.length === 2, 'the second worker is started');
	assert.deepEqual(first.reports, [['fetching'], ['done']]);
	assert.deepEqual(s.workers[1].messages[0].names, ['a10.map']);
	assert.deepEqual(s.events, ['lock', 'worker', 'release', 'lock', 'worker']);
	assert.deepEqual(second.reports, [['fetching']]);
	s.workers[1].emit({ type: 'done', fetched: ['a10.map'], files: ['a10.map'], bytes: 5000 });
	await until(() => second.reports.length === 2, 'the second is done');
});

test('a map that is asked for again while it is out is downloaded once, and both are told', async () => {
	const s = setup();
	const first = s.ask('bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	const second = s.ask('levels\\test\\bloodgulch\\bloodgulch');
	await until(() => second.reports.length === 1, 'the second is told it is being fetched');
	assert.deepEqual(second.reports, [['fetching']]);
	s.workers[0].emit({ type: 'done', fetched: ['bloodgulch.map'], files: ['bloodgulch.map'], bytes: 2500 });
	await until(() => first.reports.length === 2 && second.reports.length === 2, 'both are told it is done');
	assert.equal(s.workers.length, 1);
	assert.deepEqual(second.reports, [['fetching'], ['done']]);
});

test('the manifest is read once, and requests that come while it is being read wait for it', async () => {
	const s = setup();
	const first = s.ask('bloodgulch');
	const second = s.ask('a10');
	const third = s.ask('nosuchmap');
	await third.done;
	assert.equal(s.reads(), 1);
	assert.deepEqual(third.reports, [['declined']]);
	await until(() => s.workers.length === 1, 'the first worker is started');
	assert.equal(s.reads(), 1);
	assert.deepEqual(first.reports, [['fetching']]);
	assert.deepEqual(second.reports, []);
});

test('a manifest that could not be read at that moment is read again for the next request, and one that the site does not have is not looked for again', async () => {
	let reads = 0;
	const events = [];
	const downloads = gameMapDownload({
		manifestUrl: URL_OF_MANIFEST,
		loadManifest: async () => { reads++; if (reads === 1) throw new Error('offline'); return rawManifest(); },
		lock: async () => { events.push('lock'); return async () => {}; },
		startWorker: () => { events.push('worker'); return fakeWorker(); },
		every: () => () => {},
		log: () => {},
	});
	const first = [], second = [];
	await downloads.request('bloodgulch', (state) => first.push(state));
	assert.deepEqual(first, ['declined']);
	await downloads.request('bloodgulch', (state) => second.push(state));
	await until(() => second.length === 1, 'the second request is answered');
	assert.deepEqual(second, ['fetching']);
	assert.equal(reads, 2);
	// (a site with no maps.json answers null, which is an answer)
	let looks = 0;
	const none = gameMapDownload({ manifestUrl: URL_OF_MANIFEST, loadManifest: async () => { looks++; return null; }, lock: async () => async () => {}, startWorker: fakeWorker, log: () => {} });
	await none.request('bloodgulch', () => {});
	await none.request('a10', () => {});
	assert.equal(looks, 1);
});

// ---- the panel over the game

/** A page with the panel's elements, which keeps what was done to them. */
function fakePage() {
	const element = () => ({ hidden: true, textContent: '', style: {}, attributes: {}, listeners: {}, setAttribute(name, value) { this.attributes[name] = value; }, addEventListener(type, fn) { this.listeners[type] = fn; } });
	const elements = Object.fromEntries(['map-progress', 'map-progress-bar', 'map-progress-fill', 'map-progress-text', 'map-progress-cancel'].map((id) => [id, element()]));
	return { elements, document: { getElementById: (id) => elements[id] } };
}

test('the panel shows the line, how much has come on the bar, and the value for those who cannot see it, and goes when it is hidden', () => {
	const { elements, document } = fakePage();
	const panel = domPanel(document);
	panel.show({ details: 'Downloading a10.map   38%   66 of 174 MB   4.2 MB/s   26 s left', fraction: 0.381 });
	assert.equal(elements['map-progress'].hidden, false);
	assert.equal(elements['map-progress-text'].textContent, 'Downloading a10.map   38%   66 of 174 MB   4.2 MB/s   26 s left');
	assert.equal(elements['map-progress-fill'].style.width, '38.1%');
	assert.equal(elements['map-progress-bar'].attributes['aria-valuenow'], '38');
	assert.equal(elements['map-progress-bar'].attributes['aria-valuetext'], 'Downloading a10.map   38%   66 of 174 MB   4.2 MB/s   26 s left');
	panel.hide();
	assert.equal(elements['map-progress'].hidden, true);
});

test('the Cancel button runs what the page gave the panel, once for each press, and the press does not reach the game', () => {
	const { elements, document } = fakePage();
	const panel = domPanel(document);
	let cancelled = 0, stopped = 0, prevented = 0;
	panel.onCancel(() => cancelled++);
	const press = { stopPropagation: () => stopped++, preventDefault: () => prevented++ };
	elements['map-progress-cancel'].listeners.click(press);
	elements['map-progress-cancel'].listeners.click(press);
	assert.deepEqual([cancelled, stopped, prevented], [2, 2, 2]);
});

test('a download that goes on from a partial file is measured from where it goes on: the panel does not read the partial file as a burst of speed', async () => {
	const s = setup();
	s.ask('a10');
	await until(() => s.workers.length === 1, 'the worker is started');
	s.clock.time = 300;
	s.workers[0].emit({ type: 'progress', file: 'a10.map', done: 80000000, total: 174000000, index: 1, count: 1, doneAll: 80000000, totalAll: 174000000 });
	assert.equal(s.shown.at(-1).details, 'Downloading a10.map   45%   80 of 174 MB   calculating...');
	s.clock.time = 1300;
	s.workers[0].emit({ type: 'progress', file: 'a10.map', done: 81000000, total: 174000000, index: 1, count: 1, doneAll: 81000000, totalAll: 174000000 });
	assert.equal(s.shown.at(-1).details, 'Downloading a10.map   46%   81 of 174 MB   1.0 MB/s   1 min 33 s left');
});
