// The game's saved data, for the game bar's Saved Data page (wasm/web/saved-data.js), over a fake of the browser's private storage.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, isSavedPath, savedData } from '../web/saved-data.js';

/** A fake of the storage: directories and files in memory, with the handles' own names for what they do.  `locked` is the paths of the files that the game has open: it cannot read or write or remove them. */
function fakeStorage(files = {}, locked = []) {
	const tree = { kind: 'directory', name: '', children: new Map() };
	const locks = new Set(locked);
	const unlock = (path) => { locks.delete(path); };
	const make = (parent, name, kind) => { const node = kind === 'directory' ? { kind, name, children: new Map() } : { kind, name, bytes: new Uint8Array() }; parent.children.set(name, node); return node; };
	const place = (path, bytes) => {
		const names = path.split('/');
		let directory = tree;
		for (const name of names.slice(0, -1)) directory = directory.children.get(name) ?? make(directory, name, 'directory');
		(directory.children.get(names.at(-1)) ?? make(directory, names.at(-1), 'file')).bytes = bytes;
	};
	for (const [path, content] of Object.entries(files)) place(path, typeof content === 'string' ? new TextEncoder().encode(content) : content);
	const missing = (name) => Object.assign(new Error(`${name} is not there`), { name: 'NotFoundError' });
	const busy = () => Object.assign(new Error('the file is open'), { name: 'NoModificationAllowedError' });
	const pathOf = (node, parents) => [...parents, node.name].join('/');
	const handle = (node, parents = []) => {
		const here = [...parents, ...(node.name ? [node.name] : [])];
		const path = here.join('/');
		return {
			kind: node.kind, name: node.name,
			async *entries() { for (const [name, child] of node.children) yield [name, handle(child, here)]; },
			async getDirectoryHandle(name, { create = false } = {}) {
				const child = node.children.get(name) ?? (create ? make(node, name, 'directory') : null);
				if (!child || child.kind !== 'directory') throw missing(name);
				return handle(child, here);
			},
			async getFileHandle(name, { create = false } = {}) {
				const child = node.children.get(name) ?? (create ? make(node, name, 'file') : null);
				if (!child || child.kind !== 'file') throw missing(name);
				return handle(child, here);
			},
			async removeEntry(name) {
				const child = node.children.get(name);
				if (!child) throw missing(name);
				if (locks.has([...here, name].join('/'))) throw busy();
				node.children.delete(name);
			},
			async getFile() {
				if (locks.has(path)) throw busy();
				return { size: node.bytes.length, arrayBuffer: async () => node.bytes.slice().buffer };
			},
			async createWritable() {
				if (locks.has(path)) throw busy();
				return { write: async (bytes) => { node.bytes = new Uint8Array(bytes); }, close: async () => {} };
			},
		};
	};
	const read = (path) => { let node = tree; for (const name of path.split('/')) { node = node?.children?.get(name); } return node && node.kind === 'file' ? new TextDecoder().decode(node.bytes) : null; };
	const names = () => { const out = []; const visit = (node, prefix) => { for (const [name, child] of node.children) { if (child.kind === 'directory') visit(child, `${prefix}${name}/`); else out.push(prefix + name); } }; visit(tree, ''); return out.sort(); };
	void pathOf;
	return { root: handle(tree), read, names, unlock };
}

const STORE = {
	'save/u/pilot/blam.sav': 'a saved game', 'save/u/pilot/profile.bin': 'a profile', 'save/z/cache000.map': 'a copy of a map', 'save/z/cache001.map': 'a copy', 'save/z/maps/b30.map': 'a downloaded map',
	'config.toml': '[audio]\nvolume = 1.0\n', 'maps/bloodgulch.map': 'a map of the page',
};
/** The page's small memory (localStorage), which keeps what is to be finished when the page next loads. */
const fakeMemory = () => { const kept = new Map(); return { kept, getItem: (key) => (kept.has(key) ? kept.get(key) : null), setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: (key) => { kept.delete(key); } }; };
const make = (files = STORE, locked = [], memory = fakeMemory()) => { const storage = fakeStorage(files, locked); return { storage, memory, data: savedData({ getRoot: async () => storage.root, supported: () => true, memory }) }; };

test('what is saved data: config.toml and the files of save/ that are not copies of maps, with no way out of it', () => {
	for (const path of ['config.toml', 'save/u/pilot/blam.sav', 'save/x']) assert.equal(isSavedPath(path), true, path);
	for (const path of ['save/z/cache000.map', 'save/z/CACHE12.MAP', 'save/z/maps/b30.map', 'maps/bloodgulch.map', 'save', 'save/', 'save//x', 'save/../config.toml', '../save/x', '/save/x', 'save\\x', 'save/./x', 'other/config.toml', '', 'save/u/\0', 'x'.repeat(300)]) assert.equal(isSavedPath(path), false, JSON.stringify(path));
	assert.equal(isSavedPath(undefined), false);
	assert.equal(isSavedPath(42), false);
});

test('the list is the saved files with their sizes, in order, and not the copies of maps or the maps', async () => {
	const { data } = make();
	assert.deepEqual(data.list(), [], 'nothing before a look');
	assert.equal(data.summary(), 'None yet');
	await data.refresh();
	assert.deepEqual(data.list(), [{ path: 'save/u/pilot/blam.sav', size: 12 }, { path: 'save/u/pilot/profile.bin', size: 9 }]);
	assert.equal(data.summary(), '2 files, 1 KB');
});

test('the saved files are grouped by the folder they are in, below save/ (and save/z/saved/, where the game keeps them), with how many and how large, and the files that are in no folder are Other files', async () => {
	const { data } = make({
		'save/z/saved/player_profiles/default_profile/00.sav': new Uint8Array(512), 'save/z/saved/player_profiles/default_profile/01.sav': new Uint8Array(1024),
		'save/z/saved/playlists/default_playlist/00/blam.lst': new Uint8Array(512), 'save/z/saved/playlists/default_playlist/01/blam.lst': new Uint8Array(512),
		'save/z/last_language.dat': new Uint8Array(4), 'save/z/saved/hdmu.map': new Uint8Array(19166), 'save/u/check/blam.sav': new Uint8Array(3 * 1024 * 1024), 'save/z/cache000.map': new Uint8Array(5),
	});
	assert.deepEqual(data.groups(), [], 'nothing before a look');
	await data.refresh();
	assert.deepEqual(data.groups(), [
		{ label: 'player_profiles/default_profile', files: 2, size: 1536, text: '2 files, 2 KB' },
		{ label: 'playlists/default_playlist', files: 2, size: 1024, text: '2 files, 1 KB' },
		{ label: 'u/check', files: 1, size: 3145728, text: '1 file, 3.0 MB' },
		{ label: 'Other files', files: 2, size: 19170, text: '2 files, 19 KB' },
	]);
	assert.equal(data.summary(), '7 files, 3.0 MB');
});

test('a store with no saved games says None yet, and so does one with no storage at all', async () => {
	const { data } = make({ 'maps/b30.map': 'x' });
	await data.refresh();
	assert.equal(data.summary(), 'None yet');
	const one = make({ 'save/x/y': 'z' });
	await one.data.refresh();
	assert.equal(one.data.summary(), '1 file, 1 KB');
	const none = savedData({ getRoot: async () => null, supported: () => false });
	assert.equal(none.available(), false);
	assert.equal((await none.files()).length, 0, 'nothing to export, which the shell says');
	await assert.rejects(() => none.clear(), /private storage/);
});

test('Export gives the saved files by their paths and the settings, and says what it could not read because the game has it open', async () => {
	const { data } = make();
	const files = await data.files();
	assert.deepEqual(files.map((file) => file.name), ['save/u/pilot/blam.sav', 'save/u/pilot/profile.bin', 'config.toml']);
	assert.equal(new TextDecoder().decode(files[0].bytes), 'a saved game');
	assert.deepEqual(files.notes, []);
	const busy = make(STORE, ['save/u/pilot/blam.sav']);
	const got = await busy.data.files();
	assert.deepEqual(got.map((file) => file.name), ['save/u/pilot/profile.bin', 'config.toml'], 'the others are exported');
	assert.equal(got.notes.length, 1);
	assert.match(got.notes[0], /save\/u\/pilot\/blam\.sav \(NoModificationAllowedError\)/);
	assert.equal(got.notes[0], 'A file could not be read because the game has it open: save/u/pilot/blam.sav (NoModificationAllowedError). Leave the game and export again to have it.');
});

test('Import takes only what saved data can be, with the limits, and says what it will do in a line each', async () => {
	const { data } = make();
	assert.equal(data.importable('blam.sav', 'save/u/pilot/blam.sav', 100), true);
	assert.equal(data.importable('config.toml', 'config.toml', 100), true);
	assert.equal(data.importable('cache000.map', 'save/z/cache000.map', 100), false);
	assert.equal(data.importable('x', '../x', 100), false);
	assert.equal(data.importable('blam.sav', 'save/u/pilot/blam.sav', LIMITS.maxSize + 1), false);
	const bytes = (text) => new TextEncoder().encode(text);
	const read = await data.read([{ name: 'blam.sav', path: 'save/u/pilot/blam.sav', bytes: bytes('1') }, { name: 'profile.bin', path: 'save/u/pilot/profile.bin', bytes: bytes('2') }, { name: 'config.toml', path: 'config.toml', bytes: bytes('3') },
		{ name: 'cache000.map', path: 'save/z/cache000.map', bytes: bytes('4') }, { name: 'evil', path: '../evil', bytes: bytes('5') }]);
	assert.deepEqual(read.parts.map((part) => part.path), ['save/u/pilot/blam.sav', 'save/u/pilot/profile.bin', 'config.toml']);
	assert.deepEqual(read.unusable, ['cache000.map', 'evil']);
	assert.deepEqual(read.lines, ['• 2 saved game files (the ones that have the same names here are replaced)', '• the game\'s settings (replacing the ones here)']);
	assert.deepEqual(read.later, []);
	const one = await data.read([{ name: 'blam.sav', path: 'save/blam.sav', bytes: bytes('1') }]);
	assert.deepEqual(one.lines, ['• 1 saved game file (the ones that have the same names here are replaced)']);
});

test('Import refuses a file over the limit and more files or bytes than the limits, and lists the refused', async () => {
	const { data } = make();
	const big = { name: 'big', path: 'save/big', bytes: new Uint8Array(LIMITS.maxSize + 1) };
	const read = await data.read([big, { name: 'ok', path: 'save/ok', bytes: new Uint8Array(3) }]);
	assert.deepEqual(read.unusable, ['big']);
	assert.deepEqual(read.parts.map((part) => part.path), ['save/ok']);
	const many = Array.from({ length: LIMITS.maxFiles + 5 }, (_, i) => ({ name: `f${i}`, path: `save/f${i}`, bytes: new Uint8Array(1) }));
	const got = await data.read(many);
	assert.equal(got.parts.length, LIMITS.maxFiles);
	assert.equal(got.unusable.length, 5);
});

test('Import puts the files where they were, in folders it makes, and replaces the ones that are there', async () => {
	const { data, storage } = make();
	await data.apply([{ path: 'save/u/pilot/blam.sav', bytes: new TextEncoder().encode('newer') }, { path: 'save/u/other/new.sav', bytes: new TextEncoder().encode('made') }, { path: 'config.toml', bytes: new TextEncoder().encode('[x]') }]);
	assert.equal(storage.read('save/u/pilot/blam.sav'), 'newer');
	assert.equal(storage.read('save/u/other/new.sav'), 'made');
	assert.equal(storage.read('config.toml'), '[x]');
	assert.equal(storage.read('save/u/pilot/profile.bin'), 'a profile', 'what it does not have is kept');
	assert.equal(storage.read('maps/bloodgulch.map'), 'a map of the page', 'and the maps are not touched');
});

test('Forget removes the saved games and the settings, and not the copies of the maps, the downloaded maps or the maps of the page', async () => {
	const { data, storage } = make();
	await data.refresh();
	await data.clear();
	assert.deepEqual(storage.names(), ['maps/bloodgulch.map', 'save/z/cache000.map', 'save/z/cache001.map', 'save/z/maps/b30.map']);
	assert.deepEqual(data.list(), []);
	assert.equal(data.summary(), 'None yet');
});

test('the shell\'s Import asks for ZIP files and settings, with the limits that Import takes', () => {
	const { data } = make();
	assert.equal(data.accept, '.zip,.toml');
	assert.deepEqual(data.limits, { maxSize: LIMITS.maxSize, maxTotal: LIMITS.maxTotal });
});

test('Forget removes what it can, and a file that the game has open is forgotten when the page next loads, before the game starts: forgetting what is not there is no failure', async () => {
	const { data, storage, memory } = make(STORE, ['save/u/pilot/blam.sav']);
	await data.clear();
	assert.deepEqual(storage.names().filter((name) => !name.startsWith('save/z') && !name.startsWith('maps/')), ['save/u/pilot/blam.sav'], 'the one that is open is left');
	assert.deepEqual(JSON.parse(memory.kept.get('halo.saved-data.pending')), { forget: ['save/u/pilot/blam.sav'], import: [] }, 'and written down');
	// (the page loads again: the game has closed the file)
	storage.unlock('save/u/pilot/blam.sav');
	const done = await data.finishPending();
	assert.deepEqual(storage.names().filter((name) => !name.startsWith('save/z') && !name.startsWith('maps/')), []);
	assert.deepEqual(done, { forgotten: 1, imported: 0, left: 0 });
	assert.equal(memory.kept.has('halo.saved-data.pending'), false, 'nothing is waiting any more');
	const empty = make({ 'maps/x.map': 'y' });
	await empty.data.clear();
	assert.deepEqual(empty.storage.names(), ['maps/x.map']);
	assert.equal(empty.memory.kept.size, 0, 'nothing to finish');
});

test('Import writes what it can, and a file that the game has open is written when the page next loads, from a copy that waits in a folder of its own: the others are written at once', async () => {
	const { data, storage, memory } = make(STORE, ['save/u/pilot/blam.sav']);
	const bytes = (text) => new TextEncoder().encode(text);
	await data.apply([{ path: 'save/u/pilot/blam.sav', bytes: bytes('newer') }, { path: 'save/u/new.sav', bytes: bytes('made') }, { path: 'config.toml', bytes: bytes('[x]') }]);
	assert.equal(storage.read('save/u/pilot/blam.sav'), 'a saved game', 'the one that is open is as it was');
	assert.equal(storage.read('save/u/new.sav'), 'made');
	assert.equal(storage.read('config.toml'), '[x]');
	assert.equal(storage.read('import-pending/save/u/pilot/blam.sav'), 'newer', 'its copy waits');
	assert.deepEqual(JSON.parse(memory.kept.get('halo.saved-data.pending')), { forget: [], import: ['save/u/pilot/blam.sav'] });
	storage.unlock('save/u/pilot/blam.sav');
	assert.deepEqual(await data.finishPending(), { forgotten: 0, imported: 1, left: 0 });
	assert.equal(storage.read('save/u/pilot/blam.sav'), 'newer');
	assert.equal(storage.read('import-pending/save/u/pilot/blam.sav'), null, 'and the copy is gone');
	assert.equal(memory.kept.has('halo.saved-data.pending'), false);
});

test('a file that is still open when the page loads stays to be finished, and nothing pending is a no-op', async () => {
	const { data, storage, memory } = make(STORE, ['save/u/pilot/blam.sav']);
	assert.deepEqual(await data.finishPending(), { forgotten: 0, imported: 0, left: 0 });
	await data.clear();
	assert.deepEqual(await data.finishPending(), { forgotten: 0, imported: 0, left: 1 }, 'still open');
	assert.deepEqual(JSON.parse(memory.kept.get('halo.saved-data.pending')).forget, ['save/u/pilot/blam.sav']);
	storage.unlock('save/u/pilot/blam.sav');
	assert.deepEqual(await data.finishPending(), { forgotten: 1, imported: 0, left: 0 });
});

test('what the page\'s memory says is to be finished is checked as an import is: a path that is not saved data is never touched', async () => {
	const { data, storage, memory } = make();
	memory.setItem('halo.saved-data.pending', JSON.stringify({ forget: ['maps/bloodgulch.map', '../config.toml', 'save/z/cache000.map', 'config.toml'], import: ['save/../x', 'maps/x'] }));
	const done = await data.finishPending();
	assert.deepEqual(done, { forgotten: 1, imported: 0, left: 0 }, 'only config.toml is saved data of those');
	assert.equal(storage.read('maps/bloodgulch.map'), 'a map of the page');
	assert.equal(storage.read('save/z/cache000.map'), 'a copy of a map');
	assert.equal(storage.read('config.toml'), null);
	memory.setItem('halo.saved-data.pending', 'not json');
	assert.deepEqual(await data.finishPending(), { forgotten: 0, imported: 0, left: 0 });
});

test('the shell\'s Import asks for ZIP files and settings, with the limits that Import takes', () => {
	const { data } = make();
	assert.equal(data.accept, '.zip,.toml');
	assert.deepEqual(data.limits, { maxSize: LIMITS.maxSize, maxTotal: LIMITS.maxTotal });
});
