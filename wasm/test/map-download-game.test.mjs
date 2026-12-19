// The page's download of a map that the game asks for (wasm/web/map-download-game.js), with a fake worker, a fake lock and a fake manifest.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { gameMapDownload } from '../web/map-download-game.js';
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

/** What the page is given, and what it did: the order of lock, worker and release, the workers, the lines shown, and how often the manifest was read. */
function setup({ manifest = rawManifest(), lock } = {}) {
	const events = [], workers = [], shown = [];
	let reads = 0;
	const env = {
		manifestUrl: URL_OF_MANIFEST,
		loadManifest: async () => { reads++; if (manifest instanceof Error) throw manifest; return manifest; },
		lock: lock ?? (async () => { events.push('lock'); return async () => { events.push('release'); }; }),
		startWorker: () => { const worker = fakeWorker(); workers.push(worker); events.push('worker'); return worker; },
		show: (text) => shown.push(text),
		log: () => {},
	};
	const downloads = gameMapDownload(env);
	/** a request, and the reports it gets, as the library of the web build is given them */
	const ask = (name) => {
		const reports = [];
		const done = downloads.request(name, (state, message) => reports.push(message === undefined ? [state] : [state, message]));
		return { reports, done };
	};
	return { events, workers, shown, reads: () => reads, manifest, ask };
}

test('a map of the manifest is downloaded by the worker, reported fetching and then done', async () => {
	const s = setup();
	const { reports } = s.ask('levels\\test\\bloodgulch\\bloodgulch');
	await until(() => s.workers.length === 1, 'the worker is started');
	assert.deepEqual(s.events, ['lock', 'worker']);
	assert.deepEqual(s.workers[0].messages, [{ type: 'download', manifest: s.manifest, manifestUrl: URL_OF_MANIFEST, names: ['bloodgulch.map'] }]);
	assert.deepEqual(reports, [['fetching']]);
	s.workers[0].emit({ type: 'progress', file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 1, count: 1, doneAll: 12000000, totalAll: 22571008 });
	assert.deepEqual(s.shown, ['Downloading bloodgulch.map: 12 of 23 MB']);
	s.workers[0].emit({ type: 'done', fetched: ['bloodgulch.map'], files: ['bloodgulch.map'], bytes: 2500 });
	await until(() => reports.length === 2, 'done is reported');
	assert.deepEqual(reports, [['fetching'], ['done']]);
	assert.equal(s.shown.at(-1), '');
	assert.deepEqual(s.events, ['lock', 'worker', 'release']);
	assert.equal(s.workers[0].terminated, true);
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
		assert.match(reports[1][1], new RegExp(message.slice(0, 20).replace(/[.]/g, '[.]')));
		assert.deepEqual(s.events, ['lock', 'worker', 'release']);
		assert.equal(s.workers[0].terminated, true);
	}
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
	// (a browser with no locks says what is wrong, which is not "busy")
	const other = setup({ lock: async () => { throw new Error('This browser cannot safely coordinate map storage between tabs.'); } });
	const second = other.ask('bloodgulch');
	await until(() => second.reports.length === 1, 'the failure is reported');
	assert.equal(second.reports[0][0], 'failed');
	assert.match(second.reports[0][1], /cannot safely coordinate/);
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
