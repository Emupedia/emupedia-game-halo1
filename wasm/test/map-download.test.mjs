// The launcher's map list and download buttons (wasm/web/map-download.js), on a fake page, a fake worker, a fake lock and a fake storage.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mapDownload } from '../web/map-download.js';
import { fakeRoot, fileBytes } from './fake-opfs.mjs';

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

/** The page's side of the list, as the adapter map-download.js is given: it records what it was told, and the handlers it was given are called by the tests. */
function fakeUi() {
	const ui = {
		calls: [], busy: [], progress: [], questions: [], confirmAnswer: true, handlers: {}, ticked: [], needed: undefined, status: undefined, chosenText: undefined, chosenEnabled: undefined, rows: undefined, playFirst: undefined, started: 0,
		reveal() { ui.calls.push('reveal'); },
		show(rows) { ui.rows = rows; },
		chosen: () => ui.ticked,
		onChoose(fn) { ui.handlers.choose = fn; },
		onDownload(fn) { ui.handlers.download = fn; },
		onNeeded(fn) { ui.handlers.needed = fn; },
		onPlay(fn) { ui.handlers.play = fn; },
		onStop(fn) { ui.handlers.stop = fn; },
		onDelete(fn) { ui.handlers.remove = fn; },
		setPlayFirst(info) { ui.playFirst = info; },
		startGame() { ui.started++; },
		confirm(text) { ui.questions.push(text); return ui.confirmAnswer; },
		setChosen(text, enabled) { ui.chosenText = text; ui.chosenEnabled = enabled; },
		setStatus(text) { ui.status = text; },
		setProgress(text, fraction) { ui.progress.push([text, fraction]); },
		setBusy(on) { ui.busy.push(on); },
		setNeeded(text) { ui.needed = text; },
		tick(...files) { ui.ticked = files; ui.handlers.choose(); },
	};
	return ui;
}

function fakeWorker() {
	const worker = { messages: [], terminated: false, onmessage: null, onerror: null, postMessage(message) { worker.messages.push(message); }, terminate() { worker.terminated = true; }, emit(data) { worker.onmessage({ data }); } };
	return worker;
}

/** A launcher with `present` maps in the storage already (whole, as the manifest says), and the order in which lock, persist and the worker were asked for. */
async function setup({ present = [], query = null, manifest = rawManifest(), lock, stopGraceMs } = {}) {
	const watchers = [];
	const root = fakeRoot();
	const maps = await root.getDirectoryHandle('maps', { create: true });
	for (const name of present) {
		const access = await (await maps.getFileHandle(name, { create: true })).createSyncAccessHandle();
		access.write(Buffer.alloc(sizes[name], 1), { at: 0 });
		access.close();
	}
	const ui = fakeUi();
	const order = [], logs = [];
	const started = ui.startGame;
	ui.startGame = () => { started(); order.push('start'); };
	let refreshes = 0, released = 0, worker = null;
	let announce;
	const workerReady = new Promise((resolve) => { announce = resolve; });
	const clock = { time: 0 }, ticks = [];
	const env = {
		ui, manifestUrl: URL_OF_MANIFEST, query, getRoot: async () => root, log: (line) => logs.push(line), stopGraceMs, watch: (fn) => { watchers.push(fn); return () => {}; },
		now: () => clock.time,
		every: (fn) => { ticks.push(fn); return () => { ticks.splice(ticks.indexOf(fn), 1); }; },
		loadManifest: async () => manifest,
		lock: lock ?? (async () => { order.push('lock'); return async () => { released++; order.push('release'); }; }),
		persist: async () => { order.push('persist'); },
		startWorker: () => { order.push('worker'); worker = fakeWorker(); announce(worker); return worker; },
		refresh: async () => { refreshes++; order.push('refresh'); },
	};
	const handle = await mapDownload(env);
	return { ui, order, logs, handle, root, manifest, workerReady, watchers, clock, ticks, tick: () => [...ticks].forEach((fn) => fn()), refreshes: () => refreshes, released: () => released, worker: () => worker };
}

test('no manifest in the site: nothing of the page is touched, and the launcher is as it was', async () => {
	const ui = fakeUi();
	assert.equal(await mapDownload({ ui, manifestUrl: URL_OF_MANIFEST, query: null, loadManifest: async () => null, getRoot: async () => fakeRoot(), lock: async () => async () => {}, startWorker: () => { throw new Error('no worker'); }, refresh: async () => { throw new Error('no refresh'); } }), null);
	assert.deepEqual(ui.calls, []);
	assert.equal(ui.rows, undefined);
	const logs = [];
	assert.equal(await mapDownload({ ui, manifestUrl: URL_OF_MANIFEST, query: null, loadManifest: async () => { throw new Error('offline'); }, getRoot: async () => fakeRoot(), log: (line) => logs.push(line) }), null);
	assert.match(logs.join('\n'), /offline/);
	assert.equal(await mapDownload({ ui, manifestUrl: URL_OF_MANIFEST, query: null, loadManifest: async () => ({ build: [], chunk: 0, maps: {} }), getRoot: async () => fakeRoot(), log: (line) => logs.push(line) }), null);
	assert.match(logs.join('\n'), /maps\.json: the chunk/);
	assert.deepEqual(ui.calls, []);
});

test('the list shows what is there, and the block is revealed', async () => {
	const s = await setup({ present: ['ui.map'] });
	assert.deepEqual(s.ui.calls, ['reveal']);
	assert.deepEqual(s.ui.rows.map((row) => [row.file, row.state]), [['ui.map', 'ready'], ['bloodgulch.map', 'missing'], ['a10.map', 'missing']]);
	assert.equal(s.ui.rows.find((row) => row.file === 'ui.map').state, 'ready');
	assert.equal(s.ui.rows.find((row) => row.file === 'a10.map').state, 'missing');
	assert.match(s.ui.status, /^ui\.map \(\d+ MB\) is ready; 2 more can be downloaded\.$/);
	assert.equal(s.ui.chosenText, 'Nothing to download');
	assert.equal(s.ui.chosenEnabled, false);
});

test('ticking maps and pressing Download takes the lock, asks for persistence, starts the worker with ui.map first, shows progress, and refreshes the launcher once, at the end', async () => {
	const s = await setup();
	s.ui.tick('bloodgulch.map');
	assert.match(s.ui.chosenText, /^Download 2 maps, \d+ MB$/);
	assert.equal(s.ui.chosenEnabled, true);
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	assert.deepEqual(s.order, ['lock', 'persist', 'worker']);
	assert.deepEqual(worker.messages, [{ type: 'download', manifest: s.manifest, manifestUrl: URL_OF_MANIFEST, names: ['ui.map', 'bloodgulch.map'] }]);
	assert.deepEqual(s.ui.busy, [true]);
	worker.emit({ type: 'progress', file: 'ui.map', done: 1024, total: 3000, index: 1, count: 2, doneAll: 1024, totalAll: 5500 });
	assert.deepEqual(s.ui.progress.at(-1), ['Downloading ui.map (1 of 2)   34%   0 of 0 MB   calculating...', 1024 / 5500]);
	// (the bar is of all the maps and the line of the map; a download that gets no bytes says so, whenever the page looks)
	s.clock.time = 3000;
	s.tick();
	assert.deepEqual(s.ui.progress.at(-1), ['Downloading ui.map (1 of 2)   34%   0 of 0 MB   waiting for data...', 1024 / 5500]);
	assert.equal(s.ticks.length, 1);
	assert.equal(s.refreshes(), 0);
	const maps = await s.root.getDirectoryHandle('maps');
	for (const name of ['ui.map', 'bloodgulch.map']) {
		const access = await (await maps.getFileHandle(name, { create: true })).createSyncAccessHandle();
		access.write(Buffer.alloc(sizes[name], 1), { at: 0 });
		access.close();
	}
	worker.emit({ type: 'done', fetched: ['ui.map', 'bloodgulch.map'], files: ['ui.map', 'bloodgulch.map'], bytes: 5500 });
	await done;
	assert.equal(worker.terminated, true);
	assert.equal(s.released(), 1);
	assert.equal(s.refreshes(), 1);
	assert.deepEqual(s.order, ['lock', 'persist', 'worker', 'release', 'refresh']);
	assert.deepEqual(s.ui.busy, [true, false]);
	assert.equal(s.ticks.length, 0, 'the page stops looking when the download ends');
	assert.match(s.ui.progress.at(-1)[0], /press Play/i);
	assert.match(s.ui.status, /^ui\.map and 1 map \(\d+ MB\) are ready; 1 more can be downloaded\.$/);
	assert.equal(s.ui.rows.find((row) => row.file === 'bloodgulch.map').state, 'ready');
});

test('a worker that reports an error ends the download with the sentence for it, the lock released and the launcher refreshed', async () => {
	const s = await setup();
	s.ui.tick('a10.map');
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	worker.emit({ type: 'error', kind: 'network', message: 'ui.map: the server answered 404' });
	await done;
	assert.match(s.ui.progress.at(-1)[0], /^ui\.map: the server answered 404\. Check the connection and press Download again/);
	assert.equal(s.ui.progress.at(-1)[1], null);
	assert.equal(s.released(), 1);
	assert.equal(s.refreshes(), 1);
	assert.deepEqual(s.ui.busy, [true, false]);
	assert.equal(worker.terminated, true);
	assert.equal(s.ui.chosenEnabled, true);
});

test('a worker that fails to run is an error too', async () => {
	const s = await setup();
	s.ui.tick('a10.map');
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	worker.onerror({ message: 'could not load the worker' });
	await done;
	assert.match(s.ui.progress.at(-1)[0], /^The download failed: could not load the worker/);
	assert.equal(s.released(), 1);
});

test('the lock is busy in another tab: the sentence for it, no worker, nothing refreshed, and the controls are as they were', async () => {
	const s = await setup({ lock: async () => { throw new Error('Map storage is busy in another tab.'); } });
	s.ui.tick('a10.map');
	await s.ui.handlers.download();
	assert.equal(s.worker(), null);
	assert.match(s.ui.progress.at(-1)[0], /^Another tab of this page has the game or a copy of the maps open/);
	assert.equal(s.refreshes(), 0);
	assert.deepEqual(s.ui.busy, [true, false]);
	assert.equal(s.ui.chosenEnabled, true);
});

test('a second press while a download runs does nothing', async () => {
	const s = await setup();
	s.ui.tick('a10.map');
	const first = s.ui.handlers.download();
	const worker = await s.workerReady;
	await s.ui.handlers.download();
	assert.equal(s.order.filter((step) => step === 'lock').length, 1);
	worker.emit({ type: 'done', fetched: [], files: [], bytes: 0 });
	await first;
});

test('Stop tells the worker to stop after its chunk', async () => {
	const s = await setup();
	s.ui.tick('a10.map');
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	s.ui.handlers.stop();
	assert.deepEqual(worker.messages.at(-1), { type: 'stop' });
	worker.emit({ type: 'error', kind: 'stopped', message: 'a10.map: stopped after 1024 bytes' });
	await done;
	assert.match(s.ui.progress.at(-1)[0], /^Stopped\./);
});

test('what Play lacks, for the map in the address, is offered once the menus are there, and gets the same download', async () => {
	const s = await setup({ query: 'bloodgulch', present: ['ui.map'] });
	assert.match(s.ui.needed, /^Download bloodgulch\.map \(\d+ MB\)$/);
	const done = s.ui.handlers.needed();
	const worker = await s.workerReady;
	assert.deepEqual(worker.messages[0].names, ['bloodgulch.map']);
	worker.emit({ type: 'done', fetched: ['bloodgulch.map'], files: [], bytes: 0 });
	await done;
	const both = await setup({ query: 'bloodgulch', present: ['ui.map', 'bloodgulch.map'] });
	assert.equal(both.ui.needed, null);
	const unknown = await setup({ query: 'nosuchmap', present: ['ui.map'] });
	assert.equal(unknown.ui.needed, null);
});

test('the download buttons never start the game: the page only says to press Play', async () => {
	const s = await setup({ query: 'bloodgulch', present: ['ui.map'] });
	const done = s.ui.handlers.needed();
	const worker = await s.workerReady;
	worker.emit({ type: 'done', fetched: ['bloodgulch.map'], files: [], bytes: 0 });
	await done;
	assert.equal(s.ui.started, 0);
	assert.match(s.ui.progress.at(-1)[0], /press Play/i);
	const chosen = await setup();
	chosen.ui.tick('a10.map');
	const again = chosen.ui.handlers.download();
	(await chosen.workerReady).emit({ type: 'done', fetched: ['ui.map', 'a10.map'], files: [], bytes: 0 });
	await again;
	assert.equal(chosen.ui.started, 0);
});

// ---- Play with no menus: the game works without the player asking for data

test('with no menus in the browser, Play is the way to get them: the page says what it will fetch, and the separate row for what Play lacks is not shown', async () => {
	const s = await setup();
	assert.equal(s.ui.playFirst.value, 'Downloads on Play');
	assert.match(s.ui.playFirst.note, /^Press Play to download the menus \(\d+ MB\) and start the game\. The other maps are downloaded when the game needs them\.$/);
	assert.equal(s.ui.needed, null);
	const asked = await setup({ query: 'bloodgulch' });
	assert.match(asked.ui.playFirst.note, /^Press Play to download the menus and bloodgulch\.map \(\d+ MB\) and start the game\./);
	assert.equal(asked.ui.needed, null);
	const menus = await setup({ present: ['ui.map'], query: 'bloodgulch' });
	assert.equal(menus.ui.playFirst, null);
	assert.match(menus.ui.needed, /^Download bloodgulch\.map/);
	const none = await setup({ present: ['ui.map'] });
	assert.equal(none.ui.playFirst, null);
});

test('pressing Play with no menus downloads what Play needs, menus first, under the lock, and starts the game once the launcher has looked at the maps again', async () => {
	const s = await setup({ query: 'bloodgulch' });
	const done = s.ui.handlers.play();
	const worker = await s.workerReady;
	assert.deepEqual(s.order, ['lock', 'persist', 'worker']);
	assert.deepEqual(worker.messages, [{ type: 'download', manifest: s.manifest, manifestUrl: URL_OF_MANIFEST, names: ['ui.map', 'bloodgulch.map'] }]);
	assert.deepEqual(s.ui.busy, [true]);
	worker.emit({ type: 'progress', file: 'ui.map', done: 1024, total: 3000, index: 1, count: 2, doneAll: 1024, totalAll: 5500 });
	assert.match(s.ui.progress.at(-1)[0], /^Downloading ui\.map \(1 of 2\)/);
	assert.equal(s.ui.started, 0);
	const maps = await s.root.getDirectoryHandle('maps');
	for (const name of ['ui.map', 'bloodgulch.map']) {
		const access = await (await maps.getFileHandle(name, { create: true })).createSyncAccessHandle();
		access.write(Buffer.alloc(sizes[name], 1), { at: 0 });
		access.close();
	}
	worker.emit({ type: 'done', fetched: ['ui.map', 'bloodgulch.map'], files: ['ui.map', 'bloodgulch.map'], bytes: 5500 });
	await done;
	assert.deepEqual(s.order, ['lock', 'persist', 'worker', 'release', 'refresh', 'start']);
	assert.equal(s.ui.started, 1);
	assert.deepEqual(s.ui.busy, [true, false]);
	assert.deepEqual(s.ui.progress.at(-1), ['Starting the game...', null]);
	assert.equal(s.ui.playFirst, null, 'the menus are there: Play is the launcher\'s own again');
});

test('a Play whose maps came by another way in the meantime still starts the game', async () => {
	const s = await setup();
	const done = s.ui.handlers.play();
	const worker = await s.workerReady;
	worker.emit({ type: 'done', fetched: [], files: [], bytes: 0 });
	await done;
	assert.equal(s.ui.started, 1);
});

test('a download that Play started and that fails or is stopped starts nothing, says to press Play again, and leaves Play the way to try again', async () => {
	const s = await setup();
	const done = s.ui.handlers.play();
	const worker = await s.workerReady;
	worker.emit({ type: 'error', kind: 'network', message: 'ui.map: the server answered 404' });
	await done;
	assert.match(s.ui.progress.at(-1)[0], /^ui\.map: the server answered 404\. Check the connection and press Play again/);
	assert.equal(s.ui.started, 0);
	assert.deepEqual(s.ui.busy, [true, false]);
	assert.equal(s.released(), 1);
	assert.ok(s.ui.playFirst, 'the menus are still missing');
	const stopped = await setup();
	const second = stopped.ui.handlers.play();
	const other = await stopped.workerReady;
	stopped.ui.handlers.stop();
	other.emit({ type: 'error', kind: 'stopped', message: 'ui.map: stopped after 1024 bytes' });
	await second;
	assert.equal(stopped.ui.progress.at(-1)[0], 'Stopped. Press Play to continue where it stopped.');
	assert.equal(stopped.ui.started, 0);
	const busy = await setup({ lock: async () => { throw new Error('Map storage is busy in another tab.'); } });
	await busy.ui.handlers.play();
	assert.equal(busy.ui.progress.at(-1)[0], 'Another tab of this page has the game or a copy of the maps open. Close it, then press Play again.');
	assert.equal(busy.ui.started, 0);
});

test('Play pressed while a download runs, or when the menus are there, or when the manifest has none, fetches nothing and starts nothing', async () => {
	const s = await setup();
	s.ui.tick('a10.map');
	const first = s.ui.handlers.download();
	const worker = await s.workerReady;
	await s.ui.handlers.play();
	assert.equal(s.order.filter((step) => step === 'lock').length, 1);
	worker.emit({ type: 'done', fetched: [], files: [], bytes: 0 });
	await first;
	const there = await setup({ present: ['ui.map'] });
	await there.ui.handlers.play();
	assert.equal(there.worker(), null);
	assert.equal(there.ui.started, 0);
	const real = rawManifest();
	delete real.maps['ui.map'];
	const without = await setup({ manifest: real });
	assert.equal(without.ui.playFirst, null);
	await without.ui.handlers.play();
	assert.equal(without.worker(), null);
});

test('when the menus go (Delete took them) Play is the way to get them again, and when they come (an import) it is the launcher\'s own again', async () => {
	const s = await setup({ present: ['ui.map', 'a10.map'] });
	assert.equal(s.ui.playFirst, null);
	await (await s.root.getDirectoryHandle('maps')).removeEntry('ui.map');
	await s.watchers[0]();
	assert.equal(s.ui.playFirst.value, 'Downloads on Play');
	const maps = await s.root.getDirectoryHandle('maps');
	const access = await (await maps.getFileHandle('ui.map', { create: true })).createSyncAccessHandle();
	access.write(Buffer.alloc(sizes['ui.map'], 1), { at: 0 });
	access.close();
	await s.watchers[0]();
	assert.equal(s.ui.playFirst, null);
});

// ---- the review's findings for the page

test('Stop ends a download whose worker does not answer: after a grace time the worker is ended, and the page says it stopped, releases the lock and refreshes', async () => {
	const s = await setup({ stopGraceMs: 20 });
	s.ui.tick('a10.map');
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	s.ui.handlers.stop();
	assert.deepEqual(worker.messages.at(-1), { type: 'stop' });
	await done;
	assert.equal(worker.terminated, true);
	assert.match(s.ui.progress.at(-1)[0], /^Stopped\./);
	assert.equal(s.released(), 1);
	assert.equal(s.refreshes(), 1);
	assert.deepEqual(s.ui.busy, [true, false]);
});

test('a Stop that the worker answers in time ends nothing early, and a Stop with nothing running does nothing', async () => {
	const s = await setup({ stopGraceMs: 20 });
	s.ui.handlers.stop();
	s.ui.tick('a10.map');
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	s.ui.handlers.stop();
	worker.emit({ type: 'error', kind: 'stopped', message: 'a10.map: stopped after 1024 bytes' });
	await done;
	await new Promise((resolve) => setTimeout(resolve, 60));
	assert.equal(s.refreshes(), 1);
	assert.equal(s.released(), 1);
});

test('a lock that fails for a reason other than a busy storage says that reason, and does not tell the player to close a tab', async () => {
	const s = await setup({ lock: async () => { throw new Error('This browser cannot safely coordinate map storage between tabs.'); } });
	s.ui.tick('a10.map');
	await s.ui.handlers.download();
	assert.match(s.ui.progress.at(-1)[0], /^The download failed: This browser cannot safely coordinate map storage between tabs/);
	assert.equal(s.worker(), null);
	const busy = await setup({ lock: async () => { throw new Error('Map storage is busy in another tab. Quit that game or finish its download first.'); } });
	busy.ui.tick('a10.map');
	await busy.ui.handlers.download();
	assert.match(busy.ui.progress.at(-1)[0], /^Another tab of this page has the game or a copy of the maps open/);
});

test('the list follows the launcher: when its line changes (Delete data took the maps, or an import brought them) the maps are looked at again, and nothing is done while a download runs', async () => {
	const s = await setup({ present: ['ui.map'] });
	assert.equal(s.watchers.length, 1);
	assert.equal(s.ui.rows.find((row) => row.file === 'ui.map').state, 'ready');
	await (await s.root.getDirectoryHandle('maps')).removeEntry('ui.map');
	await s.watchers[0]();
	assert.equal(s.ui.rows.find((row) => row.file === 'ui.map').state, 'missing');
	assert.match(s.ui.status, /^No maps are downloaded yet/);
	const maps = await s.root.getDirectoryHandle('maps');
	const access = await (await maps.getFileHandle('ui.map', { create: true })).createSyncAccessHandle();
	access.write(Buffer.alloc(3000, 1), { at: 0 });
	access.close();
	s.ui.tick('a10.map');
	const done = s.ui.handlers.download();
	const worker = await s.workerReady;
	const shown = s.ui.rows;
	await s.watchers[0]();
	assert.equal(s.ui.rows, shown);
	worker.emit({ type: 'done', fetched: [], files: [], bytes: 0 });
	await done;
	assert.equal(s.ui.rows.find((row) => row.file === 'ui.map').state, 'ready');
});

// ---- Delete, for a map that is there: the worker removes it (a page cannot write the sign), the page asks first and takes the lock

const asDeleted = (worker, file) => worker.emit({ type: 'deleted', removed: [file] });

test('Delete asks first, and a no does nothing: no lock, no worker', async () => {
	const s = await setup({ present: ['ui.map', 'bloodgulch.map'] });
	s.ui.confirmAnswer = false;
	await s.ui.handlers.remove('bloodgulch.map');
	assert.deepEqual(s.ui.questions, ['Delete bloodgulch.map (0 MB)? It can be downloaded again.']);
	assert.deepEqual(s.order, []);
	assert.equal(s.worker(), null);
	assert.deepEqual(s.ui.busy, []);
});

test('a yes takes the lock, has the worker remove the map, lets the lock go, has the launcher look again, and says what was deleted', async () => {
	const s = await setup({ present: ['ui.map', 'bloodgulch.map'] });
	const done = s.ui.handlers.remove('bloodgulch.map');
	const worker = await s.workerReady;
	assert.deepEqual(s.order, ['lock', 'worker']);
	assert.deepEqual(worker.messages, [{ type: 'delete', manifest: s.manifest, manifestUrl: URL_OF_MANIFEST, name: 'bloodgulch.map' }]);
	assert.deepEqual(s.ui.busy, [true]);
	// (the worker removes the file and the sign's name for it: a page cannot write the sign; here the fake does what it did)
	const maps = await s.root.getDirectoryHandle('maps');
	await maps.removeEntry('bloodgulch.map');
	asDeleted(worker, 'bloodgulch.map');
	await done;
	assert.deepEqual(s.order, ['lock', 'worker', 'release', 'refresh']);
	assert.equal(worker.terminated, true);
	assert.deepEqual(s.ui.busy, [true, false]);
	assert.equal(s.ui.rows.find((row) => row.file === 'bloodgulch.map').state, 'missing');
	assert.equal(s.ui.rows.find((row) => row.file === 'ui.map').state, 'ready');
	assert.match(s.ui.progress.at(-1)[0], /^Deleted bloodgulch\.map \(0 MB\)\. It can be downloaded again\.$/);
	assert.equal(s.ui.progress.at(-1)[1], null);
	assert.match(s.ui.status, /^ui\.map \(\d+ MB\) is ready; 2 more can be downloaded\.$/);
	assert.equal(s.refreshes(), 1);
});

test('Delete with the storage held by another tab says so, starts no worker and removes nothing', async () => {
	const s = await setup({ present: ['ui.map', 'bloodgulch.map'], lock: async () => { throw new Error('Another tab is busy with the maps.'); } });
	await s.ui.handlers.remove('bloodgulch.map');
	assert.match(s.ui.progress.at(-1)[0], /^Another tab of this page has the game or a copy of the maps open\. Close it, then try deleting again\.$/);
	assert.equal(s.worker(), null);
	assert.equal(s.refreshes(), 0);
	assert.deepEqual(s.ui.busy, [true, false]);
});

test('a worker that cannot remove the file (the game has it open) says what to do, and the launcher does not look again', async () => {
	const s = await setup({ present: ['ui.map', 'bloodgulch.map'] });
	const done = s.ui.handlers.remove('bloodgulch.map');
	const worker = await s.workerReady;
	worker.emit({ type: 'error', kind: 'storage', message: 'bloodgulch.map: it cannot be removed (it is open); the game or another tab may have it open' });
	await done;
	assert.match(s.ui.progress.at(-1)[0], /bloodgulch\.map: it cannot be removed.*Close other tabs of this page and try again\.$/);
	assert.equal(worker.terminated, true);
	assert.equal(s.refreshes(), 0);
	assert.equal(s.ui.rows.find((row) => row.file === 'bloodgulch.map').state, 'ready');
	assert.deepEqual(s.order, ['lock', 'worker', 'release']);
});

test('a worker that cannot run is a failed delete too', async () => {
	const s = await setup({ present: ['ui.map', 'bloodgulch.map'] });
	const done = s.ui.handlers.remove('bloodgulch.map');
	const worker = await s.workerReady;
	worker.onerror({ message: 'could not load the worker' });
	await done;
	assert.match(s.ui.progress.at(-1)[0], /^bloodgulch\.map could not be deleted: could not load the worker/);
	assert.deepEqual(s.order, ['lock', 'worker', 'release']);
});

test('Delete while a download runs, or for a name that is not in the manifest, does nothing and asks nothing', async () => {
	const s = await setup({ present: ['ui.map'] });
	s.ui.tick('a10.map');
	const running = s.ui.handlers.download();
	const worker = await s.workerReady;
	await s.ui.handlers.remove('ui.map');
	await s.ui.handlers.remove('nosuch.map');
	assert.deepEqual(s.ui.questions, []);
	assert.equal(s.order.filter((step) => step === 'lock').length, 1);
	worker.emit({ type: 'done', fetched: [], files: [], bytes: 0 });
	await running;
});
