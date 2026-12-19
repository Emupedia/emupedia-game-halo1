// The download of the maps (wasm/web/map-download-core.js), on a fake private storage and a fake server.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DownloadError, ROOM_MARGIN, deleteMap, downloadMap, downloadMaps, haveMaps, readSign, sha256Hex, writeSign } from '../web/map-download-core.js';
import { checkData } from '../web/data-guard.js';
import { addressOf, filesOf } from '../web/map-manifest.js';
import { fakeRoot, fileBytes } from './fake-opfs.mjs';

const CHUNK = 1024, PART = 4096, BUILDS = ['01.10.12.2276'];
const MANIFEST_URL = 'https://site.test/game/maps.json';

// a map of `size` bytes with a header that the game would take, and a body that differs from one byte to the next
function mapBytes(size, { build = '01.10.12.2276', version = 5, seed = 1 } = {}) {
	const bytes = Buffer.alloc(size);
	for (let index = 0; index < size; index++) bytes[index] = (index * 7 + seed) & 255;
	bytes.write('daeh', 0, 'latin1');
	bytes.writeUInt32LE(version, 4);
	bytes.fill(0, 0x40, 0x60);
	bytes.write(build, 0x40, 'latin1');
	bytes.write('toof', 0x7FC, 'latin1');
	return bytes;
}

/** The manifest's entry for `bytes`, stored whole or in parts of PART bytes. */
function entryFor(name, bytes, { parts = true, base = 'https://maps.test/site/' } = {}) {
	const sha256 = [];
	for (let at = 0; at < bytes.length; at += CHUNK) sha256.push(crypto.createHash('sha256').update(bytes.subarray(at, at + CHUNK)).digest('hex'));
	const lengths = [];
	for (let at = 0; parts && at < bytes.length; at += PART) lengths.push(Math.min(PART, bytes.length - at));
	return { name, bytes: bytes.length, base, parts: parts ? lengths : null, sha256 };
}

/** What a server holds: the address of each stored file of the map, and its bytes. */
function stored(entry, bytes) {
	return new Map(filesOf(entry).map((part) => [addressOf(MANIFEST_URL, entry, part.file), bytes.subarray(part.offset, part.offset + part.bytes)]));
}

/** A fetch over `table` that answers in pieces of `piece` bytes (so that a chunk is made of several), honours `Range` unless `ranges` is false, and records what it was asked. */
function fakeServer(table, { ranges = true, piece = 300, delay = 0 } = {}) {
	const requests = [];
	const body = (bytes, signal) => {
		let at = 0;
		return new ReadableStream({ start(controller) { signal?.addEventListener('abort', () => { try { controller.error(new DOMException('This operation was aborted', 'AbortError')); } catch { /* (it has ended) */ } }); }, async pull(controller) { if (delay) await new Promise((resolve) => setTimeout(resolve, delay)); if (at >= bytes.length) return controller.close(); controller.enqueue(bytes.slice(at, at + piece)); at += piece; } });
	};
	const fetch = async (url, init = {}) => {
		const range = init.headers?.Range ?? null;
		requests.push({ url, range });
		const found = table.get(url);
		if (found instanceof Error) throw found;
		if (typeof found === 'number') return new Response('', { status: found });
		if (!found) return new Response('', { status: 404 });
		if (range && ranges) {
			const start = Number(/^bytes=(\d+)-$/.exec(range)[1]);
			return new Response(body(found.subarray(start), init.signal), { status: 206, headers: { 'Content-Range': `bytes ${start}-${found.length - 1}/${found.length}` } });
		}
		return new Response(body(found, init.signal), { status: 200 });
	};
	return { fetch, requests };
}

async function setup({ size = 10000, parts = true, rootOptions, bytes = mapBytes(size), serverOptions } = {}) {
	const entry = entryFor('x.map', bytes, { parts });
	const root = fakeRoot(rootOptions);
	const directory = await root.getDirectoryHandle('maps', { create: true });
	const table = stored(entry, bytes);
	const server = fakeServer(table, serverOptions);
	const run = (options = {}) => downloadMap({ directory, entry, manifestUrl: MANIFEST_URL, chunk: CHUNK, builds: BUILDS, fetch: server.fetch, ...options });
	return { bytes, entry, root, directory, table, server, run };
}

/** A partial file as an earlier download that was stopped left it. */
async function leave(directory, content) {
	const access = await (await directory.getFileHandle('x.map.partial', { create: true })).createSyncAccessHandle();
	access.write(content, { at: 0 });
	access.close();
}

test('a map in three parts is fetched whole, each part by one request without a range, and the partial file is gone', async () => {
	const s = await setup();
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
	assert.equal(fileBytes(s.directory, 'x.map.partial'), undefined);
	assert.deepEqual(s.server.requests.map((request) => request.range), [null, null, null]);
	assert.equal(s.server.requests.length, 3);
});

test('a map stored whole is one request', async () => {
	const s = await setup({ parts: false, size: 3000 });
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
	assert.equal(s.server.requests.length, 1);
});

test('a partial file is cut back to its whole chunks, and the rest is asked for with a range, from the part that holds it', async () => {
	const s = await setup();
	await leave(s.directory, Buffer.concat([s.bytes.subarray(0, 2048), Buffer.alloc(100, 9)]));
	const reported = [];
	await s.run({ onBytes: (done) => reported.push(done) });
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
	assert.deepEqual(s.server.requests.map((request) => request.range), ['bytes=2048-', null, null]);
	assert.equal(reported[0], 2048);
	assert.equal(reported.at(-1), 10000);
	assert.deepEqual(reported, [...reported].sort((a, b) => a - b));
});

test('a partial file whose chunk no longer matches is cut back to the chunk before it', async () => {
	const s = await setup();
	const torn = Buffer.from(s.bytes.subarray(0, 3072));
	torn[1500] ^= 1;
	await leave(s.directory, torn);
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
	assert.equal(s.server.requests[0].range, 'bytes=1024-');
});

test('a partial file that already holds the whole map is only checked and moved', async () => {
	const s = await setup();
	await leave(s.directory, s.bytes);
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
	assert.equal(s.server.requests.length, 0);
});

test('a partial file that is longer than the map is cut to the map\'s length', async () => {
	const s = await setup();
	await leave(s.directory, Buffer.concat([s.bytes, Buffer.alloc(500, 9)]));
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
});

test('a server that ignores the range sends the part whole: it is taken from its start, and no byte is twice in the file', async () => {
	const s = await setup({ serverOptions: { ranges: false } });
	await leave(s.directory, s.bytes.subarray(0, 2048));
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
	assert.equal(s.server.requests.length, 3);
	assert.equal(s.server.requests[0].range, 'bytes=2048-');
});

test('a chunk that is not the manifest\'s is fetched again, three times in all, and then refused, with the good chunks kept', async () => {
	const s = await setup();
	const wrong = Buffer.from(s.bytes);
	wrong[5000] ^= 1;
	const table = stored(s.entry, wrong);
	const server = fakeServer(table);
	await assert.rejects(s.run({ fetch: server.fetch }), (error) => error instanceof DownloadError && error.kind === 'bytes' && /x\.map/.test(error.message) && /chunk 4/.test(error.message));
	assert.equal(server.requests.filter((request) => request.url.endsWith('x.map.001')).length, 3);
	assert.equal(fileBytes(s.directory, 'x.map.partial').length, 4096);
	assert.equal(fileBytes(s.directory, 'x.map'), undefined);
});

test('a file the server does not have, and a connection that fails, are network errors that keep what was verified', async () => {
	const s = await setup();
	const lacking = new Map(s.table);
	lacking.set(addressOf(MANIFEST_URL, s.entry, 'x.map.001'), 404);
	await assert.rejects(s.run({ fetch: fakeServer(lacking).fetch }), (error) => error.kind === 'network' && /404/.test(error.message) && /x\.map\.001/.test(error.message));
	assert.equal(fileBytes(s.directory, 'x.map.partial').length, 4096);
	const broken = new Map(s.table);
	broken.set(addressOf(MANIFEST_URL, s.entry, 'x.map.001'), new TypeError('Failed to fetch'));
	await assert.rejects(s.run({ fetch: fakeServer(broken).fetch }), (error) => error.kind === 'network' && /Failed to fetch/.test(error.message));
});

test('a map that does not begin as the game loads one is refused, and the file is removed', async () => {
	for (const bytes of [mapBytes(3000, { build: '01.00.00.0000' }), mapBytes(3000, { version: 4 })]) {
		const s = await setup({ bytes, parts: false });
		await assert.rejects(s.run(), (error) => error.kind === 'header' && /x\.map/.test(error.message));
		assert.equal(fileBytes(s.directory, 'x.map.partial'), undefined);
		assert.equal(fileBytes(s.directory, 'x.map'), undefined);
	}
});

test('a stop between two chunks keeps the partial file', async () => {
	const s = await setup();
	// (asked once after the checked part of the file, and once after each chunk: the second is the first chunk)
	let asked = 0;
	await assert.rejects(s.run({ shouldStop: () => ++asked > 1 }), (error) => error.kind === 'stopped');
	assert.equal(fileBytes(s.directory, 'x.map.partial').length, 1024);
});

test('where the browser has no move, or its move fails, the file is copied and the partial removed', async () => {
	for (const move of [false, 'throws']) {
		const s = await setup({ rootOptions: { move } });
		await s.run();
		assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes), String(move));
		assert.equal(fileBytes(s.directory, 'x.map.partial'), undefined);
	}
});

test('a storage that fills up is a room error', async () => {
	const s = await setup({ rootOptions: { quota: 3000 } });
	await assert.rejects(s.run(), (error) => error.kind === 'room');
});

test('a file that another download has open is reported, not overwritten', async () => {
	const s = await setup();
	const open = await (await s.directory.getFileHandle('x.map.partial', { create: true })).createSyncAccessHandle();
	await assert.rejects(s.run(), (error) => error instanceof DownloadError && /x\.map/.test(error.message));
	open.close();
});

test('the hash of a chunk is its SHA-256 in hex', async () => {
	assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

// ---- several maps, and the sign

/** A manifest of the maps in `contents` (name -> bytes; a name in `whole` is stored whole, the others in parts), a server that has them, and the storage's root. */
async function setupMany(contents, { whole = ['ui.map'], rootOptions, serverOptions } = {}) {
	const maps = new Map(), table = new Map();
	for (const [name, bytes] of Object.entries(contents)) {
		const entry = entryFor(name, bytes, { parts: !whole.includes(name) });
		maps.set(name, entry);
		for (const [address, stored_] of stored(entry, bytes)) table.set(address, stored_);
	}
	const manifest = { build: BUILDS, chunk: CHUNK, maps };
	const root = fakeRoot(rootOptions);
	const server = fakeServer(table, serverOptions);
	const run = (names, options = {}) => downloadMaps({ root, manifest, manifestUrl: MANIFEST_URL, names, fetch: server.fetch, estimate: async () => ({ usage: 0, quota: 1e12 }), ...options });
	return { manifest, root, server, table, run, contents };
}

const threeMaps = () => ({ 'ui.map': mapBytes(3000, { seed: 1 }), 'a.map': mapBytes(10000, { seed: 2 }), 'b.map': mapBytes(2500, { seed: 3 }) });
const signOf = async (root) => readSign(await root.getDirectoryHandle('maps'));
const withFiles = async (root, files) => {
	const maps = await root.getDirectoryHandle('maps', { create: true });
	for (const [name, bytes] of Object.entries(files)) {
		const access = await (await maps.getFileHandle(name, { create: true })).createSyncAccessHandle();
		access.write(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, { at: 0 });
		access.close();
	}
	return maps;
};
const signText = (files, bytes) => JSON.stringify({ files, bytes });

test('the maps come one after the other, ui.map first, and the sign names exactly the whole files, last', async () => {
	const s = await setupMany(threeMaps());
	const result = await s.run(['b.map', 'a.map', 'ui.map']);
	assert.deepEqual(result.fetched, ['ui.map', 'b.map', 'a.map']);
	assert.match(s.server.requests[0].url, /ui\.map$/);
	assert.deepEqual(await signOf(s.root), { files: ['ui.map', 'a.map', 'b.map'] });
	const maps = await s.root.getDirectoryHandle('maps');
	assert.equal(JSON.parse(await (await (await maps.getFileHandle('.complete')).getFile()).text()).bytes, 3000 + 10000 + 2500);
	assert.deepEqual(await checkData(s.root), { state: 'good' });
	assert.deepEqual(result, { fetched: ['ui.map', 'b.map', 'a.map'], files: ['ui.map', 'a.map', 'b.map'], bytes: 15500, removed: [] });
	assert.equal(fileBytes(maps, 'a.map.partial'), undefined);
});

test('a map that fails leaves the ones before it whole and named, and itself as a partial file that the sign does not name', async () => {
	const s = await setupMany(threeMaps());
	s.table.delete([...s.table.keys()].find((address) => address.endsWith('a.map.001')));
	await assert.rejects(s.run(['ui.map', 'a.map', 'b.map']), (error) => error.kind === 'network');
	assert.deepEqual(await signOf(s.root), { files: ['ui.map'] });
	const maps = await s.root.getDirectoryHandle('maps');
	assert.ok(fileBytes(maps, 'a.map.partial').length > 0);
	assert.equal(fileBytes(maps, 'b.map'), undefined);
	assert.deepEqual(await checkData(s.root), { state: 'good' });
});

test('a map that is already whole is not fetched again, and is not touched', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'], '.complete': signText(['ui.map'], 3000) });
	const result = await s.run(['ui.map', 'b.map']);
	assert.deepEqual(result.fetched, ['b.map']);
	assert.equal(s.server.requests.filter((request) => request.url.endsWith('ui.map')).length, 0);
	assert.deepEqual(await signOf(s.root), { files: ['ui.map', 'b.map'] });
});

test('a disc copy is kept: its other files stay in the sign, and no whole file is rewritten', async () => {
	const s = await setupMany(threeMaps());
	const picture = new Uint8Array(100).fill(7);
	const maps = await withFiles(s.root, { 'ui.map': s.contents['ui.map'], 'a.map': s.contents['a.map'], 'loading.tga': picture, '.complete': signText(['ui.map', 'a.map', 'loading.tga'], 3000 + 10000 + 100) });
	const result = await s.run(['ui.map', 'a.map', 'b.map']);
	assert.deepEqual(result.fetched, ['b.map']);
	assert.deepEqual((await signOf(s.root)).files.sort(), ['a.map', 'b.map', 'loading.tga', 'ui.map']);
	assert.equal(JSON.parse(await (await (await maps.getFileHandle('.complete')).getFile()).text()).bytes, 3000 + 10000 + 100 + 2500);
	assert.deepEqual(fileBytes(maps, 'loading.tga'), picture);
	assert.deepEqual(await checkData(s.root), { state: 'good' });
});

test('every map there already: nothing is fetched and the list says all are ready', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { ...s.contents, '.complete': signText(Object.keys(s.contents), 15500) });
	assert.deepEqual([...await haveMaps({ root: s.root, manifest: s.manifest })].sort(), ['a.map', 'b.map', 'ui.map']);
	assert.deepEqual((await s.run(['ui.map', 'a.map', 'b.map'])).fetched, []);
	assert.equal(s.server.requests.length, 0);
});

test('a map of a wrong length is not whole: it is fetched again', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'].subarray(0, 2000) });
	assert.deepEqual([...await haveMaps({ root: s.root, manifest: s.manifest })], []);
	assert.deepEqual((await s.run(['ui.map'])).fetched, ['ui.map']);
	assert.deepEqual(fileBytes(await s.root.getDirectoryHandle('maps'), 'ui.map'), new Uint8Array(s.contents['ui.map']));
});

test('a sign that cannot be read is made again from the maps that are whole', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'], 'b.map': s.contents['b.map'], '.complete': '{' });
	assert.equal(await signOf(s.root), null);
	await s.run(['ui.map', 'a.map']);
	assert.deepEqual((await signOf(s.root)).files.sort(), ['a.map', 'b.map', 'ui.map']);
	assert.deepEqual(await checkData(s.root), { state: 'good' });
});

test('a map that was renamed before the sign was written is named by the next run', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'], 'b.map': s.contents['b.map'], '.complete': signText(['ui.map'], 3000) });
	await s.run(['ui.map']);
	assert.deepEqual((await signOf(s.root)).files.sort(), ['b.map', 'ui.map']);
});

test('without room: a message with the figures before a byte is written, and no sign', async () => {
	const s = await setupMany(threeMaps());
	const needed = 3000 + 10000 + ROOM_MARGIN;
	await assert.rejects(s.run(['ui.map', 'a.map'], { estimate: async () => ({ usage: 100, quota: 100 + needed - 1 }) }), (error) => error.kind === 'room' && /MB/.test(error.message));
	assert.equal(s.server.requests.length, 0);
	assert.equal(await s.root.getDirectoryHandle('maps').then(async (maps) => fileBytes(maps, '.complete')), undefined);
	await s.run(['ui.map', 'a.map'], { estimate: async () => ({ usage: 100, quota: 100 + needed }) });
});

test('the message of a refusal for room names the room that is kept for the game, so that the figures add up (more free than the maps need is still no room)', async () => {
	const s = await setupMany(threeMaps());
	// (13,000 bytes are needed, and 20 MB are free: that is more than the maps need, and less than the 64 MiB, 68 MB, that stay free)
	await assert.rejects(s.run(['ui.map', 'a.map'], { estimate: async () => ({ usage: 0, quota: 20e6 }) }), (error) => error.kind === 'room'
		&& error.message === 'The maps need 1 MB more and 68 MB must stay free for the game, but the browser has 20 MB free (it allows this site 20 MB in all, and 0 MB are in use).'
		// (the figures are on the error too: the game's dialog has no room for the sentence, and says them in its own words)
		&& error.quota === 20e6 && error.usage === 0);
	assert.equal(s.server.requests.length, 0);
});

// ---- making room for a map that the game asks for

const fourMaps = () => ({ ...threeMaps(), 'c.map': mapBytes(6000, { seed: 4 }) });

/**
 * The storage holds the maps in `present` (written in that order, so the first was written longest ago) and the browser has room for c.map (6000 bytes) and the margin, less `short` bytes.  run() asks for
 * c.map the way the game does; `asked` counts how often the browser was asked how much room it has.
 */
async function crowded(short, { present = ['a.map', 'b.map', 'ui.map'], held = {}, makeRoom = true } = {}) {
	const s = await setupMany(fourMaps());
	const files = {};
	for (const name of present) files[name] = held[name] ?? s.contents[name];
	await withFiles(s.root, { ...files, '.complete': signText(present, 15500) });
	let asked = 0;
	const estimate = async () => { asked++; return { usage: 0, quota: ROOM_MARGIN + 6000 - short }; };
	const names = async () => [...(await s.root.getDirectoryHandle('maps')).files.keys()].filter((name) => !name.startsWith('.')).sort();
	return { ...s, names, asked: () => asked, run: (extra = {}) => s.run(['c.map'], { estimate, makeRoom, ...extra }) };
}

test('to make room for the map that the game asks for, the map that was written longest ago is removed, and only as many as are needed', async () => {
	const s = await crowded(7000);
	const result = await s.run();
	assert.deepEqual(result.removed, ['a.map']);
	assert.deepEqual(result.fetched, ['c.map']);
	assert.deepEqual(await s.names(), ['b.map', 'c.map', 'ui.map']);
	assert.deepEqual(await signOf(s.root), { files: ['ui.map', 'b.map', 'c.map'] });
	assert.equal(s.asked(), 1, 'the room that was freed is counted, not asked again');
});

test('when one map is not enough, the next one written longest ago goes too, and ui.map never goes, however old it is', async () => {
	const s = await crowded(12000, { present: ['ui.map', 'a.map', 'b.map'] });
	const result = await s.run();
	assert.deepEqual(result.removed, ['a.map', 'b.map']);
	assert.deepEqual(await s.names(), ['c.map', 'ui.map']);
});

test('nothing is removed when the maps that can be would not make enough room: the player keeps them, and is told the storage is too small', async () => {
	const s = await crowded(13000);
	await assert.rejects(s.run(), (error) => error.kind === 'small' && /could be removed hold 1 MB\./.test(error.message) && /^The maps need 1 MB more and 68 MB must stay free for the game, but the browser has 68 MB free \(it allows this site 68 MB in all, and 0 MB are in use\), and the other maps/.test(error.message) && error.quota === ROOM_MARGIN + 6000 - 13000 && error.usage === 0);
	assert.deepEqual(await s.names(), ['a.map', 'b.map', 'ui.map']);
	assert.equal(s.server.requests.length, 0);
	assert.deepEqual(await signOf(s.root), { files: ['a.map', 'b.map', 'ui.map'] });
});

test('a map that the game or another tab has open is not taken, and the one written after it is', async () => {
	const s = await crowded(2000);
	const maps = await s.root.getDirectoryHandle('maps');
	const open = await (await maps.getFileHandle('a.map')).createSyncAccessHandle();
	const result = await s.run();
	assert.deepEqual(result.removed, ['b.map']);
	assert.deepEqual(await s.names(), ['a.map', 'c.map', 'ui.map']);
	open.close();
	// (and when what is left that is not open is too little, nothing is removed at all)
	const tight = await crowded(7000);
	const held = await (await (await tight.root.getDirectoryHandle('maps')).getFileHandle('a.map')).createSyncAccessHandle();
	await assert.rejects(tight.run(), (error) => error.kind === 'small');
	assert.deepEqual(await tight.names(), ['a.map', 'b.map', 'ui.map']);
	held.close();
});

test('a map of another build, which is the player\'s own, is not taken', async () => {
	const own = mapBytes(9000, { build: '01.10.08.0000', seed: 9 });
	const s = await crowded(7000, { held: { 'a.map': own } });
	await assert.rejects(s.run(), (error) => error.kind === 'small');
	assert.deepEqual(await s.names(), ['a.map', 'b.map', 'ui.map']);
});

test('without makeRoom, the same shortage is a room error and nothing is removed; with room enough, nothing is removed either', async () => {
	const s = await crowded(7000, { makeRoom: false });
	await assert.rejects(s.run(), (error) => error.kind === 'room');
	assert.deepEqual(await s.names(), ['a.map', 'b.map', 'ui.map']);
	const roomy = await crowded(-1000);
	assert.deepEqual((await roomy.run()).removed, []);
	assert.deepEqual(await roomy.names(), ['a.map', 'b.map', 'c.map', 'ui.map']);
});

test('the names of the maps that were removed are told when they go, before the map comes', async () => {
	const s = await crowded(7000);
	const told = [];
	const result = await s.run({ onRemoved: (names) => told.push([...names]), onProgress: () => told.push('progress') });
	assert.deepEqual(told[0], ['a.map']);
	assert.ok(told.length > 1 && told.slice(1).every((item) => item === 'progress'), 'the progress comes after it');
	assert.deepEqual(result.removed, ['a.map']);
});

test('a storage that fills up in the middle is a room error that leaves no partial file and the sign as it was', async () => {
	const s = await setupMany(threeMaps(), { rootOptions: { quota: 3000 + 1500 } });
	await assert.rejects(s.run(['ui.map', 'a.map']), (error) => error.kind === 'room');
	const maps = await s.root.getDirectoryHandle('maps');
	assert.equal(fileBytes(maps, 'a.map.partial'), undefined);
	assert.deepEqual(await signOf(s.root), { files: ['ui.map'] });
});

test('a name that is not in the manifest is refused before anything is fetched', async () => {
	const s = await setupMany(threeMaps());
	await assert.rejects(s.run(['ui.map', 'nosuch.map']), /nosuch\.map/);
	assert.equal(s.server.requests.length, 0);
});

test('progress says which map of how many, and how many bytes of all', async () => {
	const s = await setupMany(threeMaps());
	const events = [];
	await s.run(['ui.map', 'b.map'], { onProgress: (event) => events.push(event) });
	assert.deepEqual(events.at(-1), { file: 'b.map', done: 2500, total: 2500, index: 2, count: 2, doneAll: 5500, totalAll: 5500 });
	assert.ok(events.every((event, at) => at === 0 || event.doneAll >= events[at - 1].doneAll));
	assert.ok(events.some((event) => event.file === 'ui.map' && event.index === 1 && event.count === 2));
});

// ---- progress as the bytes come: the bar moves between two checked chunks, and a reading of it is never a step back

/** A clock that moves `step` ms each time it is read; `state.time` is the time now. */
const ticking = (step = 100) => {
	const state = { time: 0 };
	return { state, clock: () => (state.time += step) };
};

test('the bytes that have come are reported between two checked chunks, at most every quarter second, and never fewer than before', async () => {
	const s = await setup({ parts: false });
	const { state, clock } = ticking(100);
	const events = [];
	await s.run({ clock, onBytes: (done) => events.push(['checked', done, state.time]), onReceived: (received) => events.push(['received', received, state.time]) });
	const received = events.filter((event) => event[0] === 'received');
	const checked = events.filter((event) => event[0] === 'checked');
	assert.ok(received.some((event) => !checked.some((other) => other[1] === event[1])), 'a count that no checked chunk ends at');
	assert.deepEqual(events.map((event) => event[1]), events.map((event) => event[1]).sort((a, b) => a - b));
	for (let at = 1; at < received.length; at++) assert.ok(received[at][2] - received[at - 1][2] >= 250, `${received[at - 1][2]} then ${received[at][2]}`);
	assert.ok(received.length >= 5 && received.length < 20, `${received.length} reports`);
});

test('a download that goes on from a partial file reports the checked part first, and then what comes after it', async () => {
	const s = await setup();
	await leave(s.directory, s.bytes.subarray(0, 2048));
	const { clock } = ticking(300);
	const events = [];
	await s.run({ clock, onBytes: (done) => events.push(['checked', done]), onReceived: (received) => events.push(['received', received]) });
	assert.deepEqual(events[0], ['checked', 2048]);
	assert.ok(events.find((event) => event[0] === 'received')[1] > 2048);
});

test('a chunk that is fetched again does not make the count of bytes that came go back', async () => {
	const s = await setup();
	const wrong = Buffer.from(s.bytes);
	wrong[5000] ^= 1;
	const { clock } = ticking(300);
	const counts = [];
	await assert.rejects(s.run({ fetch: fakeServer(stored(s.entry, wrong)).fetch, clock, onBytes: (done) => counts.push(done), onReceived: (received) => counts.push(received) }), (error) => error.kind === 'bytes');
	assert.ok(counts.length > 4);
	assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
});

test('the progress of all the maps carries the bytes that have come, so that the bar moves inside a map', async () => {
	const s = await setupMany(threeMaps());
	const { clock } = ticking(300);
	const events = [];
	await s.run(['ui.map', 'a.map'], { clock, onProgress: (event) => events.push(event) });
	assert.ok(events.some((event) => event.file === 'a.map' && event.done % CHUNK !== 0 && event.done < event.total), 'a count inside a chunk');
	assert.ok(events.every((event, at) => at === 0 || event.doneAll >= events[at - 1].doneAll));
	assert.ok(events.every((event) => event.doneAll === (event.file === 'a.map' ? 3000 : 0) + event.done && event.totalAll === 13000));
	assert.deepEqual(events.at(-1), { file: 'a.map', done: 10000, total: 10000, index: 2, count: 2, doneAll: 13000, totalAll: 13000 });
});

test('what a partial file already holds is not asked of the storage again', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'a.map.partial': s.contents['a.map'].subarray(0, 4096) });
	const tight = (held) => ({ estimate: async () => ({ usage: 0, quota: 10000 - held + ROOM_MARGIN }) });
	await assert.rejects(s.run(['a.map'], tight(4096 + 1)), (error) => error.kind === 'room');
	assert.deepEqual((await s.run(['a.map'], tight(4096))).fetched, ['a.map']);
});

// ---- the review's two findings: a disc copy of the other build, and a connection that stalls

test('a map of another build that the importer takes (a disc copy of the beta) is not replaced: it counts as there, with or without a sign', async () => {
	const other = mapBytes(3500, { build: '01.01.14.2342', seed: 9 });
	for (const sign of [true, false]) {
		const s = await setupMany(threeMaps());
		await withFiles(s.root, sign ? { 'ui.map': other, '.complete': signText(['ui.map'], 3500) } : { 'ui.map': other });
		assert.deepEqual([...await haveMaps({ root: s.root, manifest: s.manifest })], ['ui.map']);
		const result = await s.run(['ui.map', 'b.map']);
		assert.deepEqual(result.fetched, ['b.map']);
		const maps = await s.root.getDirectoryHandle('maps');
		assert.deepEqual(fileBytes(maps, 'ui.map'), new Uint8Array(other));
		assert.equal(s.server.requests.filter((request) => request.url.endsWith('ui.map')).length, 0);
		assert.deepEqual((await signOf(s.root)).files.sort(), ['b.map', 'ui.map']);
	}
});

test('a map of the manifest\'s own build that was cut short is still fetched again, and so is a file too short to have a header', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'].subarray(0, 2500), 'b.map': Buffer.alloc(100, 1) });
	assert.deepEqual([...await haveMaps({ root: s.root, manifest: s.manifest })], []);
});

/** A fetch that never gives anything: no answer at all, or an answer whose body gives `first` and then nothing; both end when the request is aborted. */
const stalling = (what, first = null) => async (url, init) => {
	const aborted = () => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))));
	if (what === 'headers') return aborted();
	let sent = false;
	return new Response(new ReadableStream({ pull(controller) { if (first && !sent) { sent = true; controller.enqueue(first); return undefined; } return aborted(); } }), { status: 200 });
};

test('a connection that gives nothing for a while ends the download with a network error, with what was verified kept', async () => {
	const s = await setup();
	await assert.rejects(s.run({ fetch: stalling('headers'), stallMs: 40 }), (error) => error.kind === 'network' && /x\.map\.000/.test(error.message) && /no data for/.test(error.message));
	await assert.rejects(s.run({ fetch: stalling('body', s.bytes.subarray(0, 1024)), stallMs: 40 }), (error) => error.kind === 'network' && /no data for/.test(error.message));
	assert.equal(fileBytes(s.directory, 'x.map.partial').length, 1024);
	await s.run();
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
});

test('a slow connection that keeps giving bytes is not stalled', async () => {
	const s = await setup({ size: 3000, parts: false, serverOptions: { piece: 100, delay: 15 } });
	await s.run({ stallMs: 60 });
	assert.deepEqual(fileBytes(s.directory, 'x.map'), new Uint8Array(s.bytes));
});

// ---- the minors of the review: a full disk during the copy, the sign's write, and a Stop between maps

test('a disk that fills up during the copy that stands in for a move leaves no half file, and keeps the checked partial file, so that a retry fetches nothing', async () => {
	const s = await setupMany(threeMaps(), { rootOptions: { move: false, quota: 4500 } });
	await assert.rejects(s.run(['ui.map']), (error) => error.kind === 'room');
	const maps = await s.root.getDirectoryHandle('maps');
	assert.equal(fileBytes(maps, 'ui.map'), undefined);
	assert.equal(fileBytes(maps, 'ui.map.partial').length, 3000);
	assert.equal(await signOf(s.root), null);
	const asked = s.server.requests.length;
	s.root.setQuota(1e9);
	assert.deepEqual((await s.run(['ui.map'])).fetched, ['ui.map']);
	assert.equal(s.server.requests.length, asked);
	assert.deepEqual(fileBytes(maps, 'ui.map'), new Uint8Array(s.contents['ui.map']));
	assert.equal(fileBytes(maps, 'ui.map.partial'), undefined);
});

test('a map that was cut short and is being repaired, and could not be, is not left in the sign', async () => {
	const s = await setupMany(threeMaps(), { rootOptions: { move: false, quota: 5800 } });
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'].subarray(0, 2500), '.complete': signText(['ui.map'], 2500) });
	await assert.rejects(s.run(['ui.map']), (error) => error.kind === 'room');
	const maps = await s.root.getDirectoryHandle('maps');
	assert.equal(fileBytes(maps, 'ui.map'), undefined);
	assert.equal(fileBytes(maps, '.complete'), undefined);
});

test('no maps and nothing asked for: no sign is written', async () => {
	const s = await setupMany(threeMaps());
	assert.deepEqual(await s.run([]), { fetched: [], files: [], bytes: 0, removed: [] });
	assert.equal(fileBytes(await s.root.getDirectoryHandle('maps'), '.complete'), undefined);
});

test('the sign is written over the old one and then cut, so that a write that does not fit leaves the old sign as it was', async () => {
	const root = fakeRoot();
	const maps = await root.getDirectoryHandle('maps', { create: true });
	await writeSign(maps, ['ui.map', 'a.map', 'b.map'], 12345);
	assert.deepEqual(await readSign(maps), { files: ['ui.map', 'a.map', 'b.map'] });
	await writeSign(maps, ['ui.map'], 3000);
	assert.equal(new TextDecoder().decode(fileBytes(maps, '.complete')), '{"files":["ui.map"],"bytes":3000}');
	const full = fakeRoot({ quota: 100 });
	const small = await full.getDirectoryHandle('maps', { create: true });
	await writeSign(small, ['ui.map'], 3000);
	const old = new Uint8Array(fileBytes(small, '.complete'));
	full.setQuota(old.length);
	await assert.rejects(writeSign(small, ['ui.map', 'a.map'], 13000), (error) => error.kind === 'room');
	assert.deepEqual(fileBytes(small, '.complete'), old);
	assert.deepEqual(await readSign(small), { files: ['ui.map'] });
});

test('a Stop is seen between two maps: the second is not asked for, and the first stays named', async () => {
	const s = await setupMany(threeMaps());
	// (ui.map asks five times: before the map, after its checked part, and after each of its three chunks; the sixth is the one before the next map)
	let asked = 0;
	await assert.rejects(s.run(['ui.map', 'b.map'], { shouldStop: () => ++asked >= 6 }), (error) => error.kind === 'stopped');
	assert.equal(s.server.requests.filter((request) => request.url.includes('b.map')).length, 0);
	assert.ok(s.server.requests.length > 0);
	assert.deepEqual(await signOf(s.root), { files: ['ui.map'] });
});

test('a Stop is seen after the checked part of a partial file, before anything is asked for', async () => {
	const s = await setup();
	await leave(s.directory, s.bytes.subarray(0, 2048));
	await assert.rejects(s.run({ shouldStop: () => true }), (error) => error.kind === 'stopped');
	assert.equal(s.server.requests.length, 0);
	assert.equal(fileBytes(s.directory, 'x.map.partial').length, 2048);
});

// ---- deleting a map: the file, the partial file of an earlier try, and the sign

test('deleting a map removes its file and the partial file of an earlier try, and the sign no longer names it', async () => {
	const s = await setupMany(threeMaps());
	await s.run(['ui.map', 'a.map']);
	await withFiles(s.root, { 'a.map.partial': Buffer.alloc(100, 1) });
	const maps = await s.root.getDirectoryHandle('maps');
	const result = await deleteMap({ root: s.root, manifest: s.manifest, name: 'a.map' });
	assert.deepEqual(result.removed.sort(), ['a.map', 'a.map.partial']);
	assert.equal(fileBytes(maps, 'a.map'), undefined);
	assert.equal(fileBytes(maps, 'a.map.partial'), undefined);
	assert.deepEqual(fileBytes(maps, 'ui.map'), new Uint8Array(s.contents['ui.map']), 'the other map is as it was');
	assert.deepEqual((await signOf(s.root)).files, ['ui.map']);
	assert.deepEqual([...await haveMaps({ root: s.root, manifest: s.manifest })], ['ui.map']);
});

test('deleting a map of a disc copy keeps the other files that its sign names, and the last file of the sign takes the sign away', async () => {
	const s = await setupMany(threeMaps());
	await withFiles(s.root, { 'ui.map': s.contents['ui.map'], 'loading.tga': Buffer.alloc(50, 2), '.complete': signText(['ui.map', 'loading.tga'], 3050) });
	await deleteMap({ root: s.root, manifest: s.manifest, name: 'ui.map' });
	const maps = await s.root.getDirectoryHandle('maps');
	assert.deepEqual((await signOf(s.root)).files, ['loading.tga']);
	assert.equal(fileBytes(maps, 'loading.tga').length, 50);
	await s.run(['b.map']);
	await deleteMap({ root: s.root, manifest: s.manifest, name: 'b.map' });
	await maps.removeEntry('loading.tga');
	await deleteMap({ root: s.root, manifest: s.manifest, name: 'ui.map' });
	assert.equal(await signOf(s.root), null, 'no map is there: no sign says so');
});

test('deleting a map that is not there, or when the storage has no maps folder, is no error', async () => {
	const s = await setupMany(threeMaps());
	await s.run(['ui.map']);
	assert.deepEqual((await deleteMap({ root: s.root, manifest: s.manifest, name: 'a.map' })).removed, []);
	assert.deepEqual((await signOf(s.root)).files, ['ui.map']);
	assert.deepEqual((await deleteMap({ root: fakeRoot(), manifest: s.manifest, name: 'a.map' })).removed, []);
});

test('a map that is not in the manifest is not deleted, and a file that the game has open is a storage error that leaves it', async () => {
	const s = await setupMany(threeMaps());
	await s.run(['ui.map', 'a.map']);
	await assert.rejects(deleteMap({ root: s.root, manifest: s.manifest, name: 'loading.tga' }), /not one of the maps/);
	const maps = await s.root.getDirectoryHandle('maps');
	const held = await (await maps.getFileHandle('a.map')).createSyncAccessHandle();
	try {
		await assert.rejects(deleteMap({ root: s.root, manifest: s.manifest, name: 'a.map' }), (error) => error instanceof DownloadError && error.kind === 'storage' && /a\.map/.test(error.message));
	} finally {
		held.close();
	}
	assert.ok(fileBytes(maps, 'a.map'));
	assert.deepEqual((await signOf(s.root)).files.sort(), ['a.map', 'ui.map']);
});

test('a sign that cannot be written is told, after the file is removed, and not kept quiet', async () => {
	const s = await setupMany(threeMaps());
	await s.run(['ui.map', 'a.map']);
	const maps = await s.root.getDirectoryHandle('maps');
	const held = await (await maps.getFileHandle('.complete')).createSyncAccessHandle();
	try {
		await assert.rejects(deleteMap({ root: s.root, manifest: s.manifest, name: 'a.map' }), (error) => error instanceof DownloadError && error.kind === 'storage' && /list of the maps/.test(error.message));
	} finally {
		held.close();
	}
	assert.equal(fileBytes(maps, 'a.map'), undefined, 'the file went');
	await deleteMap({ root: s.root, manifest: s.manifest, name: 'a.map' });
	assert.deepEqual((await signOf(s.root)).files, ['ui.map'], 'and the next try makes the sign true');
});
