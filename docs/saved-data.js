// The game's saved data for the game bar's Saved Data page: what the browser keeps for the game, to be exported, imported and forgotten.  It is the saved games and profiles in `save/` of the browser's private
// storage and the game's settings, `config.toml`, which are the files that OpenCE's own Export saves takes (port/web/site/app.js); the copies of the maps that the game keeps (`save/z/cache*.map` and
// `save/z/maps`, hundreds of MB that the game makes again) are not saved data, and the maps that the page downloaded (`maps/`) are not the game's.  The directory is a handle of the storage (`getRoot`), which
// the tests fake.  The game has files of it open while it runs (save/z/savegame.bin is the one that it writes its saved game in): a file that cannot be read is told of, and one that cannot be written or
// removed is done when the page next loads, before the game starts (finishPending): the page's memory says which, and an import's file waits in a folder of its own.

const MAP_COPY = /^cache\d+\.map$/i;
const SAVES = 'save';
const SETTINGS = 'config.toml';
const PENDING = 'halo.saved-data.pending';       // what the page's memory says is to be finished when the page next loads: { forget: [paths], import: [paths] }
const STAGE = 'import-pending';                // where the copy of an imported file that the game has open waits, in the storage's root, under its own path
// what an import takes, whatever a file says it is: a saved game is a few hundred KB, the game's own files are smaller than this
export const LIMITS = Object.freeze({ maxSize: 32 * 1024 * 1024, maxTotal: 256 * 1024 * 1024, maxFiles: 2000 });

/** Whether `path` (with slashes, from the root of the storage) is one that saved data can be: `config.toml`, or a file in `save/` that is not a copy of a map, with no way out of it. */
export function isSavedPath(path) {
	if (typeof path !== 'string' || !path || path.length > 240 || path.includes('\\') || path.startsWith('/') || path.includes('\0')) return false;
	if (path === SETTINGS) return true;
	const parts = path.split('/');
	if (parts[0] !== SAVES || parts.length < 2 || parts.some((part) => part === '' || part === '.' || part === '..')) return false;
	if (MAP_COPY.test(parts[parts.length - 1])) return false;
	if (parts[1] === 'z' && parts[2] === 'maps') return false;
	return true;
}

// the size of a file or of a folder of them, as the Saved Data page says it
export const sizeText = (size) => (size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`);
const plural = (count) => `${count} ${count === 1 ? 'file' : 'files'}`;
// the folder that a saved file is listed under: its first two folders below save/, and below save/z/saved/ (where the game keeps its profiles and playlists) or save/z/; a file in none is Other files
const OTHER = 'Other files';
function folderOf(path) {
	const parts = path.slice(SAVES.length + 1).replace(/^z\/saved\//, '').replace(/^z\//, '').split('/');
	return parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join('/') : OTHER;
}

const failure = (error) => (error && error.name ? error.name : 'an error');

/**
 * The page's view of the saved data.  getRoot() answers the storage's root directory handle (a promise).  Answers:
 *   refresh()      reads what is there and keeps it for list() and summary(); answers a promise of the list
 *   list()         [{ path, size }] of the last refresh, in the order of the paths
 *   groups()       [{ label, files, size, text }] of the last refresh: the folders that the saved files are in, in order, and Other files last; text says how many and how large
 *   summary()      'None yet' or how many saved files, and how large, for the Game page's row
 *   available()    whether the browser has the storage at all
 *   files()        what Export data puts in its ZIP file: [{ name, bytes }], the settings last; `notes` on the array says what it could not read
 *   importable(name, path, size), read(entries), apply(parts), accept, limits   what the shell's Import data asks (bar.data)
 *   clear()        forgets the saved games and the settings: not the maps; what the game has open is forgotten when the page next loads
 *   finishPending() at the load: finishes what the game had open (a forget, an import); answers { forgotten, imported, left }
 */
export function savedData({ getRoot = () => globalThis.navigator?.storage?.getDirectory?.(), supported = () => typeof globalThis.navigator?.storage?.getDirectory === 'function', memory = globalThis.localStorage } = {}) {
	let latest = [];
	const root = async () => {
		const handle = await getRoot();
		if (!handle) throw new Error('this browser keeps no private storage');
		return handle;
	};

	// what is to be finished at the next load: read from the page's memory with every path checked as an import's is, and written back
	const pending = () => {
		try {
			const kept = JSON.parse(memory?.getItem(PENDING) ?? 'null');
			const clean = (list) => (Array.isArray(list) ? list.filter(isSavedPath) : []);
			return { forget: clean(kept?.forget), import: clean(kept?.import) };
		} catch { return { forget: [], import: [] }; }
	};
	const remember = (waiting) => {
		try {
			if (!waiting.forget.length && !waiting.import.length) memory?.removeItem(PENDING);
			else memory?.setItem(PENDING, JSON.stringify(waiting));
		} catch { /* the page keeps nothing: what is open stays as it is */ }
	};
	// the directory that holds `path` (made on the way when `create`), and the file's name
	const place = async (top, path, create) => {
		const names = path.split('/');
		let directory = top;
		for (const name of names.slice(0, -1)) directory = await directory.getDirectoryHandle(name, { create });
		return [directory, names[names.length - 1]];
	};
	const write = async (top, path, bytes) => {
		const [directory, name] = await place(top, path, true);
		const writer = await (await directory.getFileHandle(name, { create: true })).createWritable();
		await writer.write(bytes);
		await writer.close();
	};
	const remove = async (top, path) => {
		try {
			const [directory, name] = await place(top, path, false);
			await directory.removeEntry(name);
		} catch (error) { if (!error || error.name !== 'NotFoundError') throw error; }
	};

	// the files below a directory, in order of their paths: `visit(path, handle)` for each that is saved data
	const walk = async (directory, prefix, visit) => {
		const names = [];
		for await (const [name, handle] of directory.entries()) names.push([name, handle]);
		names.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		for (const [name, handle] of names) {
			const path = prefix + name;
			if (handle.kind === 'directory') {
				if (path === `${SAVES}/z/maps`) continue;
				await walk(handle, `${path}/`, visit);
			} else if (isSavedPath(path)) {
				await visit(path, handle);
			}
		}
	};
	const saveDirectory = async (create = false) => {
		try { return await (await root()).getDirectoryHandle(SAVES, { create }); } catch { return null; }
	};
	const settingsHandle = async () => {
		try { return await (await root()).getFileHandle(SETTINGS); } catch { return null; }
	};

	const refresh = async () => {
		const found = [];
		const saves = await saveDirectory();
		if (saves) {
			await walk(saves, `${SAVES}/`, async (path, handle) => {
				try { found.push({ path, size: (await handle.getFile()).size }); } catch { found.push({ path, size: null }); }
			});
		}
		latest = found;
		return latest;
	};

	const files = async () => {
		const out = [], notes = [], unread = [];
		const saves = await saveDirectory();
		if (saves) {
			await walk(saves, `${SAVES}/`, async (path, handle) => {
				try { out.push({ name: path, bytes: new Uint8Array(await (await handle.getFile()).arrayBuffer()) }); } catch (error) { unread.push(`${path} (${failure(error)})`); }
			});
		}
		const settings = await settingsHandle();
		if (settings) {
			try { out.push({ name: SETTINGS, bytes: new Uint8Array(await (await settings.getFile()).arrayBuffer()) }); } catch (error) { unread.push(`${SETTINGS} (${failure(error)})`); }
		}
		if (unread.length) {
			const many = unread.length > 1;
			notes.push(`${many ? `${unread.length} files` : 'A file'} could not be read because the game has ${many ? 'them' : 'it'} open: ${unread.join(', ')}. Leave the game and export again to have ${many ? 'them' : 'it'}.`);
		}
		out.notes = notes;
		return out;
	};

	const importable = (name, path, size) => isSavedPath(path ?? name) && (size === undefined || size <= LIMITS.maxSize);

	const read = async (entries) => {
		const parts = [], unusable = [];
		let total = 0;
		for (const entry of entries) {
			const path = entry.path ?? entry.name;
			if (!isSavedPath(path) || entry.bytes.length > LIMITS.maxSize || parts.length >= LIMITS.maxFiles || total + entry.bytes.length > LIMITS.maxTotal) { unusable.push(entry.name); continue; }
			total += entry.bytes.length;
			parts.push({ path, bytes: entry.bytes });
		}
		const saves = parts.filter((part) => part.path !== SETTINGS).length, settings = parts.some((part) => part.path === SETTINGS);
		const lines = [];
		if (saves) lines.push(`• ${saves} saved game ${saves === 1 ? 'file' : 'files'} (the ones that have the same names here are replaced)`);
		if (settings) lines.push('• the game\'s settings (replacing the ones here)');
		return { lines, later: [], parts, unusable };
	};

	const apply = async (parts) => {
		const top = await root();
		const waiting = pending(), failed = [];
		for (const { path, bytes } of parts) {
			try {
				await write(top, path, bytes);
			} catch (error) {
				// (a file that the game has open cannot be replaced: its copy waits, and the page puts it in place when it next loads; a copy that cannot wait is a failure)
				try {
					await write(top, `${STAGE}/${path}`, bytes);
					if (!waiting.import.includes(path)) waiting.import.push(path);
				} catch { failed.push(`${path} (${failure(error)})`); }
			}
		}
		remember(waiting);
		if (failed.length) throw new Error(`${failed.length === 1 ? 'a file' : `${failed.length} files`} could not be written: ${failed.join(', ')}`);
	};

	const clear = async () => {
		const top = await root();
		const waiting = pending();
		const saves = await saveDirectory();
		const doomed = [];
		// (the game's own copies of the maps stay: they are not saved data, and the game makes them again only slowly)
		if (saves) await walk(saves, `${SAVES}/`, async (path) => { doomed.push(path); });
		for (const path of doomed) {
			try { await remove(top, path); } catch { waiting.forget.push(path); }
		}
		try { await remove(top, SETTINGS); } catch { waiting.forget.push(SETTINGS); }
		waiting.forget = [...new Set(waiting.forget)];
		remember(waiting);
		latest = [];
	};

	// at the next load, before the game starts: what the game had open is forgotten, and the copies that waited are put in place (a file that is still open stays to be finished)
	const finishPending = async () => {
		const waiting = pending();
		const done = { forgotten: 0, imported: 0, left: 0 }, left = { forget: [], import: [] };
		if (!waiting.forget.length && !waiting.import.length) return done;
		const top = await root();
		for (const path of waiting.forget) {
			try { await remove(top, path); done.forgotten++; } catch { left.forget.push(path); }
		}
		for (const path of waiting.import) {
			try {
				const [directory, name] = await place(top, `${STAGE}/${path}`, false);
				const bytes = new Uint8Array(await (await (await directory.getFileHandle(name)).getFile()).arrayBuffer());
				await write(top, path, bytes);
				await remove(top, `${STAGE}/${path}`);
				done.imported++;
			} catch (error) {
				// (its copy is gone: nothing is left to finish; any other refusal is the game's, and it stays)
				if (error && error.name === 'NotFoundError') continue;
				left.import.push(path);
			}
		}
		done.left = left.forget.length + left.import.length;
		remember(left);
		return done;
	};

	return {
		refresh, files, importable, read, apply, clear, finishPending,
		list: () => latest,
		groups() {
			const by = new Map();
			for (const { path, size } of latest) {
				const label = folderOf(path), group = by.get(label) ?? { label, files: 0, size: 0 };
				group.files++;
				group.size += size ?? 0;
				by.set(label, group);
			}
			return [...by.values()].sort((a, b) => (a.label === OTHER) - (b.label === OTHER) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)).map((group) => ({ ...group, text: `${plural(group.files)}, ${sizeText(group.size)}` }));
		},
		summary: () => (latest.length ? `${plural(latest.length)}, ${sizeText(latest.reduce((sum, entry) => sum + (entry.size ?? 0), 0))}` : 'None yet'),
		available: supported,
		accept: '.zip,.toml',
		limits: { maxSize: LIMITS.maxSize, maxTotal: LIMITS.maxTotal },
	};
}
