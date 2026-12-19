// A fake of the browser's private storage (the origin private file system) for the tests of the map download: directories, files, the sync access handles that a worker writes with, and
// FileSystemFileHandle.move().  It is as strict as the real one where a download can go wrong: a file has one sync access handle open at a time (a second one, or a move while it is open,
// throws NoModificationAllowedError), a missing entry throws NotFoundError, and a write that takes the storage over its quota throws QuotaExceededError.
//
//   const root = fakeRoot({ quota: 1e6, move: true });  const maps = await root.getDirectoryHandle('maps', { create: true });

const named = (name, message) => Object.assign(new Error(message), { name });
const notFound = (what) => named('NotFoundError', `${what} was not found`);

/** The root of a storage.  quota: the most bytes all the files may hold together (default none); move: false takes FileSystemFileHandle.move() away, 'throws' makes it fail as a browser without it does. */
export function fakeRoot({ quota = Infinity, move = true } = {}) {
	const shared = { quota, move, directories: [], tick: 0 };
	const root = makeDirectory('', shared);
	root.setQuota = (bytes) => { shared.quota = bytes; };
	root.used = () => shared.directories.reduce((sum, directory) => sum + [...directory.files.values()].reduce((inner, file) => inner + file.data.length, 0), 0);
	return root;
}

function makeDirectory(name, shared) {
	const files = new Map();
	const directories = new Map();
	const directory = {
		kind: 'directory', name, files, directories,
		async getFileHandle(fileName, { create = false } = {}) {
			if (!files.has(fileName)) {
				if (!create) throw notFound(fileName);
				files.set(fileName, { data: new Uint8Array(0), open: false, modified: ++shared.tick });
			}
			return makeFile(fileName, directory, shared);
		},
		async getDirectoryHandle(directoryName, { create = false } = {}) {
			if (!directories.has(directoryName)) {
				if (!create) throw notFound(directoryName);
				directories.set(directoryName, makeDirectory(directoryName, shared));
			}
			return directories.get(directoryName);
		},
		async removeEntry(entryName) {
			if (files.has(entryName)) {
				if (files.get(entryName).open) throw named('NoModificationAllowedError', `${entryName} is open`);
				files.delete(entryName);
			} else if (!directories.delete(entryName)) {
				throw notFound(entryName);
			}
		},
	};
	shared.directories.push(directory);
	return directory;
}

function makeFile(name, parent, shared) {
	const record = () => {
		const found = parent.files.get(name);
		if (!found) throw notFound(name);
		return found;
	};
	const handle = {
		kind: 'file', name,
		async getFile() {
			const { data, modified } = record();
			const bytes = data.slice();
			return {
				size: bytes.length,
				// (a count of writes, not a time: the file that was written least recently has the smallest)
				lastModified: modified,
				async text() { return new TextDecoder().decode(bytes); },
				async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); },
				slice: (from, to) => ({ arrayBuffer: async () => bytes.slice(from, to).buffer }),
			};
		},
		async createSyncAccessHandle() {
			const file = record();
			if (file.open) throw named('NoModificationAllowedError', `${name} is open already`);
			file.open = true;
			let closed = false;
			const live = () => { if (closed) throw named('InvalidStateError', `${name} is closed`); return file; };
			return {
				getSize: () => live().data.length,
				read(buffer, { at = 0 } = {}) {
					const count = Math.max(0, Math.min(buffer.byteLength, live().data.length - at));
					new Uint8Array(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, count).set(live().data.subarray(at, at + count));
					return count;
				},
				write(buffer, { at = 0 } = {}) {
					const target = live();
					target.modified = ++shared.tick;
					const bytes = new Uint8Array(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, buffer.byteLength);
					const end = at + bytes.length;
					const grown = Math.max(0, end - target.data.length);
					const used = shared.directories.reduce((sum, directory) => sum + [...directory.files.values()].reduce((inner, other) => inner + other.data.length, 0), 0);
					if (used + grown > shared.quota) throw named('QuotaExceededError', 'the storage is full');
					if (end > target.data.length) {
						const bigger = new Uint8Array(end);
						bigger.set(target.data);
						target.data = bigger;
					}
					target.data.set(bytes, at);
					return bytes.length;
				},
				truncate(size) { const target = live(); target.data = target.data.slice(0, size); if (size > target.data.length) { const bigger = new Uint8Array(size); bigger.set(target.data); target.data = bigger; } },
				flush() { live(); },
				close() { live(); closed = true; file.open = false; },
			};
		},
	};
	if (shared.move !== false) {
		handle.move = async (newName) => {
			if (shared.move === 'throws') throw named('NotSupportedError', 'move is not supported here');
			const file = record();
			if (file.open) throw named('NoModificationAllowedError', `${name} is open`);
			parent.files.delete(name);
			parent.files.set(newName, file);
			handle.name = newName;
		};
	}
	return handle;
}

/** The bytes of a file of a fake directory, or undefined when it is not there. */
export const fileBytes = (directory, name) => directory.files.get(name)?.data;
