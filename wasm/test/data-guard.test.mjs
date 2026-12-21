// The look at the game data that the launcher says it has (wasm/web/data-guard.js), on a fake of the private storage.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkData, dataGuard, isMapHeader } from '../web/data-guard.js';

function mapBytes(size, { version = 5 } = {}) {
	const bytes = new Uint8Array(size);
	bytes.set([0x64, 0x61, 0x65, 0x68], 0);                       // "daeh"
	new DataView(bytes.buffer).setUint32(4, version, true);
	bytes.set([0x74, 0x6f, 0x6f, 0x66], 0x7fc);                   // "toof"
	return bytes;
}

const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });

/** A directory of files (name -> bytes, or a function that throws), like the handles of the private storage. */
function fakeDirectory(files) {
	return {
		files,
		removed: [],
		async getFileHandle(name) {
			if (!(name in files)) throw notFound();
			const content = files[name];
			return {
				async getFile() {
					if (content instanceof Error) throw content;
					return {
						size: content.length,
						async text() { return new TextDecoder().decode(content); },
						slice: (from, to) => ({ arrayBuffer: async () => content.slice(from, to).buffer }),
					};
				},
			};
		},
		async removeEntry(name) {
			if (!(name in files)) throw notFound();
			delete files[name];
			this.removed.push(name);
		},
	};
}

function fakeRoot(maps) {
	return { async getDirectoryHandle(name) { if (name !== 'maps' || !maps) throw notFound(); return maps; } };
}

const sign = (files, bytes) => new TextEncoder().encode(JSON.stringify({ files, bytes }));

/** A copy as the importer leaves it: three maps, a picture and the sign. */
function completeCopy() {
	const files = { 'ui.map': mapBytes(3000), 'a10.map': mapBytes(5000), 'b30.map': mapBytes(4000), 'loading.tga': new Uint8Array(100).fill(7) };
	files['.complete'] = sign(['ui.map', 'a10.map', 'b30.map', 'loading.tga'], 3000 + 5000 + 4000 + 100);
	return files;
}

test('a copy that is as the sign says is good', async () => {
	assert.deepEqual(await checkData(fakeRoot(fakeDirectory(completeCopy()))), { state: 'good' });
});

test('no maps folder, no sign, or a sign that cannot be read: there is none to look at', async () => {
	assert.deepEqual(await checkData(fakeRoot(null)), { state: 'none' });
	const without = completeCopy();
	delete without['.complete'];
	assert.deepEqual(await checkData(fakeRoot(fakeDirectory(without))), { state: 'none' });
	for (const text of ['{', '{"files":"ui.map","bytes":1}', '{"files":["ui.map"]}', 'null']) {
		const broken = completeCopy();
		broken['.complete'] = new TextEncoder().encode(text);
		assert.deepEqual(await checkData(fakeRoot(fakeDirectory(broken))), { state: 'none' }, text);
	}
});

test('a map that a cut copy left short is found (the files hold less than the copy wrote)', async () => {
	const files = completeCopy();
	files['a10.map'] = mapBytes(2500);
	const found = await checkData(fakeRoot(fakeDirectory(files)));
	assert.equal(found.state, 'damaged');
	assert.match(found.reason, /hold 9600 bytes and the copy wrote 12100/);
});

test('a file that is gone is found, and named', async () => {
	const files = completeCopy();
	delete files['b30.map'];
	assert.deepEqual(await checkData(fakeRoot(fakeDirectory(files))), { state: 'damaged', reason: 'b30.map is missing' });
});

test('a map that was made and not yet written (empty, or a header of zeros) is found', async () => {
	const empty = completeCopy();
	empty['a10.map'] = new Uint8Array(0);
	assert.deepEqual(await checkData(fakeRoot(fakeDirectory(empty))), { state: 'damaged', reason: 'a10.map is empty' });
	const zeros = completeCopy();
	zeros['a10.map'] = new Uint8Array(5000);
	assert.deepEqual(await checkData(fakeRoot(fakeDirectory(zeros))), { state: 'damaged', reason: 'a10.map does not begin like a map' });
	const tiny = completeCopy();
	tiny['a10.map'] = mapBytes(5000).slice(0, 100);
	assert.equal((await checkData(fakeRoot(fakeDirectory(tiny)))).state, 'damaged');
});

test('a sign with no ui.map is found', async () => {
	const files = completeCopy();
	files['.complete'] = sign(['a10.map', 'b30.map'], 9000);
	assert.equal((await checkData(fakeRoot(fakeDirectory(files)))).state, 'damaged');
});

test('a file that cannot be looked at now (in use) is not taken for a damaged one', async () => {
	const files = completeCopy();
	files['a10.map'] = Object.assign(new Error('in use'), { name: 'NoModificationAllowedError' });
	assert.deepEqual(await checkData(fakeRoot(fakeDirectory(files))), { state: 'unknown' });
});

test('a map of another cache version is not an Xbox map', () => {
	assert.equal(isMapHeader(mapBytes(3000)), true);
	assert.equal(isMapHeader(mapBytes(3000, { version: 7 })), false);
	assert.equal(isMapHeader(mapBytes(3000).slice(0, 2047)), false);
});

/** The launcher's line, the storage under it, and the launcher's refresh (which says what OpenCE's app.js does: ready when the sign is there, else that there is none). */
function setup(files, text, options = {}) {
	const maps = fakeDirectory(files);
	const status = { textContent: text };
	const watchers = [];
	const log = [];
	let refreshes = 0;
	const guard = dataGuard({
		status, log: (line) => log.push(line), getRoot: async () => fakeRoot(maps), ...options,
		refresh: async () => { refreshes++; status.textContent = '.complete' in files ? 'ready.' : 'No game data yet: choose your disc image of Halo: Combat Evolved for the Xbox.'; },
		observe: (node, fn) => { watchers.push(fn); return () => watchers.splice(watchers.indexOf(fn), 1); },
	});
	return { maps, status, watchers, log, guard, refreshes: () => refreshes };
}

test('a damaged copy that the launcher calls ready loses its sign, the launcher is asked again, and the line says what was wrong', async () => {
	const files = completeCopy();
	files['a10.map'] = mapBytes(2500);
	const page = setup(files, '3 files of maps (0.01 GB), ready.');
	await page.guard.check();
	assert.deepEqual(page.maps.removed, ['.complete']);
	assert.equal(page.refreshes(), 1);
	assert.match(page.status.textContent, /^The game data in this browser is damaged \(the files hold 9600 bytes and the copy wrote 12100\): choose your disc image of Halo: Combat Evolved for the Xbox again\.$/);
	assert.equal(page.log.length, 1);
});

test('a page that offers the maps for download says to download them again, not to choose a disc image', async () => {
	const files = completeCopy();
	files['a10.map'] = mapBytes(2500);
	const offered = setup(files, '3 files of maps (0.01 GB), ready.', { remedy: () => 'download the maps again' });
	await offered.guard.check();
	assert.match(offered.status.textContent, /^The game data in this browser is damaged \(the files hold 9600 bytes and the copy wrote 12100\): download the maps again\.$/);
	// (without that option, the words are as they were)
	const worn = completeCopy();
	worn['a10.map'] = mapBytes(2500);
	const plain = setup(worn, '3 files of maps (0.01 GB), ready.');
	await plain.guard.check();
	assert.match(plain.status.textContent, /choose your disc image of Halo: Combat Evolved for the Xbox again\.$/);
});

test('a good copy is left as it is', async () => {
	const page = setup(completeCopy(), '4 files of maps (0.01 GB), ready.');
	await page.guard.check();
	assert.deepEqual(page.maps.removed, []);
	assert.equal(page.refreshes(), 0);
	assert.equal(page.status.textContent, '4 files of maps (0.01 GB), ready.');
});

test('nothing is looked at while the launcher says it has no data, or is looking', async () => {
	const files = completeCopy();
	files['a10.map'] = mapBytes(2500);
	const page = setup(files, 'Looking…');
	await page.guard.check();
	assert.deepEqual(page.maps.removed, []);
	page.status.textContent = 'No game data yet: choose your disc image of Halo: Combat Evolved for the Xbox.';
	await page.guard.check();
	assert.deepEqual(page.maps.removed, []);
});

test('a copy that finishes later is looked at when the launcher says ready', async () => {
	const files = completeCopy();
	files['a10.map'] = mapBytes(2500);
	const page = setup(files, 'Looking…');
	await page.guard.check();
	assert.equal(page.refreshes(), 0);
	page.status.textContent = '3 files of maps (0.01 GB), ready.';
	for (const watcher of page.watchers) watcher();
	await page.guard.check();
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(page.maps.removed, ['.complete']);
});

test('what could not be looked at is left as it is, and a storage that fails is logged and does not throw', async () => {
	const files = completeCopy();
	files['a10.map'] = Object.assign(new Error('in use'), { name: 'NoModificationAllowedError' });
	const page = setup(files, '4 files of maps (0.01 GB), ready.');
	await page.guard.check();
	assert.deepEqual(page.maps.removed, []);
	assert.equal(page.status.textContent, '4 files of maps (0.01 GB), ready.');

	const log = [];
	const failing = dataGuard({ status: { textContent: 'x, ready.' }, log: (line) => log.push(line), getRoot: async () => { throw new Error('no storage'); }, refresh: async () => {}, observe: () => () => {} });
	await failing.check();
	assert.match(log.join('\n'), /could not be looked at: no storage/);
});

test('boot.js starts it on OpenCE\'s own line and refresh function, which app.js still has', () => {
	const app = fs.readFileSync(new URL('../../port/web/site/app.js', import.meta.url), 'utf8');
	assert.match(app, /^async function refreshData\(\) \{/m);
	assert.match(app, /\$\('data-status'\)\.textContent = text;/);
	assert.match(app, /, ready\.`;/);
	const boot = fs.readFileSync(new URL('../web/boot.js', import.meta.url), 'utf8');
	assert.match(boot, /import \{ dataGuard \} from '\.\/data-guard\.js';/);
	assert.match(boot, /globalThis\.refreshData\(\)/);
});
