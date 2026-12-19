// Downloads Xbox maps into the browser's private storage, where the game reads them (maps/<name>.map).  It runs in a worker (map-download-worker.js), which can write with the synchronous
// access handles that every browser has (Safari has no OPFS writable streams).  See wasm/docs/superpowers/specs/2026-12-19-halo-map-download-design.md.
//
// A map is fetched one stored file after another (a map may be stored in parts, wasm/web/map-manifest.js), in chunks that the manifest has a SHA-256 for.  What is checked is written
// to maps/<name>.map.partial, so that nothing half written can be taken for a map and a stopped download resumes from the last chunk that is good; when the file is whole and begins as the game
// loads a map it becomes maps/<name>.map.  Nothing here trusts the host: a byte that the manifest does not vouch for is never kept.

import { isMapHeader } from './data-guard.js';
import { addressOf, filesOf } from './map-manifest.js';

const HEADER = 0x800;       // a map begins with this many bytes of header
const TRIES = 3;            // a chunk that is not the manifest's is fetched this many times in all

/**
 * Why a download stopped.  kind: 'network' (the server or the connection), 'bytes' (what came is not what the manifest says), 'room' (the storage is full), 'small' (it would be, even with the other
 * maps removed: downloadMaps' makeRoom), 'header' (not a map the game loads), 'storage' (the storage refused), 'stopped' (asked to).  A refusal for room has `quota` and `usage`, what the browser said of
 * the site's storage (navigator.storage.estimate()), when it said it.
 */
export class DownloadError extends Error {
	constructor(kind, message, { quota, usage } = {}) {
		super(message);
		this.name = 'DownloadError';
		this.kind = kind;
		if (Number.isFinite(quota)) this.quota = quota;
		if (Number.isFinite(usage)) this.usage = usage;
	}
}

/** The SHA-256 of `bytes`, as hex. */
export async function sha256Hex(bytes) {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The build name in a map's header: at 0x40, up to 32 bytes, ended by a 0 (docs/xiso-worker.js reads it the same way). */
function mapBuild(header) {
	const field = header.subarray(0x40, 0x60);
	const end = field.indexOf(0);
	return String.fromCharCode(...field.subarray(0, end >= 0 ? end : field.length));
}

const chunkLength = (entry, chunk, at) => Math.min(chunk, entry.bytes - at);

/** How much of the partial file is the map's: the whole chunks from its start that are as the manifest says.  The file is cut to that. */
async function verifiedPrefix(access, entry, chunk, sha256) {
	const size = access.getSize();
	const buffer = new Uint8Array(chunk);
	let done = 0;
	while (done < entry.bytes) {
		const length = chunkLength(entry, chunk, done);
		if (done + length > size) break;
		const view = buffer.subarray(0, length);
		if (access.read(view, { at: done }) !== length || await sha256(view) !== entry.sha256[done / chunk]) break;
		done += length;
	}
	access.truncate(done);
	return done;
}

/** Makes `from` the file `to` in `directory`: FileSystemFileHandle.move() where the browser has it and it works, else a copy of the bytes, and the partial removed. */
async function finish(directory, handle, from, to, block) {
	await directory.removeEntry(to).catch((error) => { if (error.name !== 'NotFoundError') throw error; });
	if (typeof handle.move === 'function') {
		try {
			await handle.move(to);
			return;
		} catch {
			// (this browser cannot move a file here: the bytes are copied)
		}
	}
	const source = await (await directory.getFileHandle(from)).createSyncAccessHandle();
	let target = null, copied = false;
	try {
		target = await (await directory.getFileHandle(to, { create: true })).createSyncAccessHandle();
		target.truncate(0);
		const buffer = new Uint8Array(block);
		for (let at = 0, size = source.getSize(); at < size; at += block) {
			const view = buffer.subarray(0, Math.min(block, size - at));
			source.read(view, { at });
			target.write(view, { at });
		}
		target.flush();
		copied = true;
	} finally {
		source.close();
		target?.close();
		// (a copy that did not end, a full disk say, leaves no half file: the partial file is whole and checked, and stays for the next try)
		if (!copied) await directory.removeEntry(to).catch(() => {});
	}
	await directory.removeEntry(from);
}

/**
 * Fetches one map into `directory` (the maps folder): maps/<name>.map.partial, then maps/<name>.map.  `entry` is the manifest's entry, `manifestUrl` the address that its base is relative to, `chunk`
 * the manifest's chunk, `builds` the build names the game loads.  A partial file that an earlier try left is checked against the manifest, cut back to what is good, and continued with a range
 * request; a server that answers a range with the whole file is taken from the start of that file.  onBytes(done) says how many bytes of the map are in the file, after each chunk;
 * shouldStop() is asked after each.  Throws a DownloadError; what was verified stays in the partial file, except after a 'header' error, which removes it.
 */
export async function downloadMap({ directory, entry, manifestUrl, chunk, builds, fetch = globalThis.fetch, sha256 = sha256Hex, onBytes = () => {}, onReceived = () => {}, clock = () => performance.now(), receivedEveryMs = 250, shouldStop = () => false, stallMs = 30000 }) {
	const partialName = `${entry.name}.partial`;
	const files = filesOf(entry);
	let handle, access;
	try {
		handle = await directory.getFileHandle(partialName, { create: true });
		access = await handle.createSyncAccessHandle();
	} catch (error) {
		throw new DownloadError('storage', `${entry.name}: its file cannot be opened (${error.message}); another tab may be downloading it`);
	}
	const close = () => { if (access) { access.close(); access = null; } };
	const storageError = (error) => (error instanceof DownloadError ? error
		: new DownloadError(error?.name === 'QuotaExceededError' ? 'room' : 'storage', `${entry.name}: ${error?.name === 'QuotaExceededError' ? 'the browser has no room for it' : `the storage failed (${error?.message ?? error})`}`));

	try {
		let done = await verifiedPrefix(access, entry, chunk, sha256);
		let tries = 0;
		// what onReceived has been told so far (it only goes up: a chunk that is fetched again starts below it), and when
		let high = done, receivedAt = -Infinity;
		onBytes(done);
		if (shouldStop()) throw new DownloadError('stopped', `${entry.name}: stopped after ${done} bytes`);

		// one stored file of the map, from `done` on; answers 'part' when it is whole, or 'bad' when a chunk of it is not the manifest's
		const readPart = async (part) => {
			let start = done - part.offset;
			// a request that gives nothing for stallMs is ended (a Stop cannot reach a worker that waits for a connection that has gone quiet); the time starts again at every piece that comes
			const request = new AbortController();
			let timer = null;
			const arm = () => {
				clearTimeout(timer);
				timer = setTimeout(() => request.abort(), stallMs);
			};
			const quiet = () => new DownloadError('network', `${part.file}: no data for ${Math.round(stallMs / 1000)} s`);
			try {
				arm();
				let response;
				try {
					response = await fetch(addressOf(manifestUrl, entry, part.file), { headers: start > 0 ? { Range: `bytes=${start}-` } : {}, cache: 'no-store', signal: request.signal });
				} catch (error) {
					throw request.signal.aborted ? quiet() : new DownloadError('network', `${part.file}: ${error?.message ?? error}`);
				}
				if (!response.ok) throw new DownloadError('network', `${part.file}: the server answered ${response.status}`);
				if (start > 0 && response.status !== 206) {
					// (the whole file came for a range: it is read from its start, and what was in the partial file of it is written again)
					done = part.offset;
					access.truncate(done);
					start = 0;
				} else if (start > 0) {
					const range = response.headers.get('Content-Range');
					if (range && !range.startsWith(`bytes ${start}-`)) throw new DownloadError('network', `${part.file}: the server answered another range than ${start} on`);
				}
				const end = part.offset + part.bytes;
				const buffer = new Uint8Array(chunk);
				let want = chunkLength(entry, chunk, done), filled = 0;
				const reader = response.body.getReader();
				try {
					for (;;) {
						let step;
						try {
							step = await reader.read();
						} catch (error) {
							throw request.signal.aborted ? quiet() : new DownloadError('network', `${part.file}: the connection failed (${error?.message ?? error})`);
						}
						if (step.done) break;
						arm();
						for (let at = 0; at < step.value.length;) {
							if (done >= end) throw new DownloadError('bytes', `${part.file} is longer than the manifest says`);
							const take = Math.min(step.value.length - at, want - filled);
							buffer.set(step.value.subarray(at, at + take), filled);
							filled += take;
							at += take;
							if (filled < want) continue;
							const view = buffer.subarray(0, want);
							if (await sha256(view) !== entry.sha256[done / chunk]) return 'bad';
							try {
								if (access.write(view, { at: done }) !== want) throw new Error('the write was short');
								access.flush();
							} catch (error) {
								throw storageError(error);
							}
							done += want;
							filled = 0;
							tries = 0;
							want = chunkLength(entry, chunk, done);
							high = Math.max(high, done);
							onBytes(done);
							if (shouldStop()) throw new DownloadError('stopped', `${entry.name}: stopped after ${done} bytes`);
						}
						// (the bytes that came and are not yet a checked chunk: a bar that waits for the chunk would move in steps of a chunk)
						if (done + filled > high) {
							const time = clock();
							if (time - receivedAt >= receivedEveryMs) {
								receivedAt = time;
								high = done + filled;
								onReceived(high);
							}
						}
					}
				} finally {
					reader.cancel().catch(() => {});
				}
				if (done < end) throw new DownloadError('network', `${part.file}: the connection ended after ${done - part.offset} of ${part.bytes} bytes`);
				return 'part';
			} finally {
				clearTimeout(timer);
			}
		};

		while (done < entry.bytes) {
			const part = files.find((file) => done >= file.offset && done < file.offset + file.bytes);
			if (await readPart(part) === 'bad' && ++tries >= TRIES) {
				throw new DownloadError('bytes', `${entry.name}: chunk ${done / chunk} is not the one the manifest has (${TRIES} tries)`);
			}
		}

		const header = new Uint8Array(HEADER);
		if (access.read(header, { at: 0 }) < HEADER || !isMapHeader(header) || !builds.includes(mapBuild(header))) {
			close();
			await directory.removeEntry(partialName);
			throw new DownloadError('header', `${entry.name} does not begin as a map that the game loads (build ${JSON.stringify(mapBuild(header))})`);
		}
		close();
		try {
			await finish(directory, handle, partialName, entry.name, chunk);
		} catch (error) {
			// (every byte of the partial file is checked: whoever asked for the map keeps it, and only has the move to do again)
			const wrapped = storageError(error);
			wrapped.verified = true;
			throw wrapped;
		}
	} catch (error) {
		close();
		throw storageError(error);
	}
}

// ---- several maps, and the sign that tells the launcher what is there

/** Room that is left over when the maps are in: the browser's own use of the storage grows while they come. */
export const ROOM_MARGIN = 64 * 1024 * 1024;

/** A size for a sentence: whole megabytes (up, so that what is needed is never understated), and gigabytes from a billion bytes, as the launcher writes its own. */
const megabytes = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(0, Math.ceil(bytes / 1e6))} MB`);

/**
 * Whether the map `entry` is in `maps`: 'whole' (the length the manifest gives), 'other' (a map of a build that the manifest does not have: the importer takes a disc of either build, and a disc copy
 * of the other one is the player's, not to be replaced, so it counts as there) or 'missing' (not there, or cut short, or too short to have a header: fetched again).
 */
async function stateOf(maps, entry, builds) {
	let file;
	try {
		file = await (await maps.getFileHandle(entry.name)).getFile();
	} catch {
		return 'missing';
	}
	if (file.size === entry.bytes) return 'whole';
	if (file.size >= HEADER) {
		const header = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
		if (isMapHeader(header) && !builds.includes(mapBuild(header))) return 'other';
	}
	return 'missing';
}

/** The size of a file of `maps`, or 0 when it is not there. */
async function sizeOf(maps, name) {
	try {
		return (await (await maps.getFileHandle(name)).getFile()).size;
	} catch {
		return 0;
	}
}

/** The files that the launcher's sign (maps/.complete) names, or null when there is none or it cannot be read. */
export async function readSign(maps) {
	try {
		const sign = JSON.parse(await (await (await maps.getFileHandle('.complete')).getFile()).text());
		return sign && Array.isArray(sign.files) && sign.files.every((name) => typeof name === 'string') ? { files: sign.files } : null;
	} catch {
		return null;
	}
}

/** The maps of the manifest that are in the maps folder, whole or of another build (see stateOf), as a Set of file names. */
export async function haveMaps({ root, manifest }) {
	let maps;
	try {
		maps = await root.getDirectoryHandle('maps');
	} catch {
		return new Set();
	}
	const have = new Set();
	for (const [name, entry] of manifest.maps) if (await stateOf(maps, entry, manifest.build) !== 'missing') have.add(name);
	return have;
}

/** Writes maps/.complete as the importer does ({"files":[...],"bytes":n}), through a sync access handle, last of everything that a map's arrival changes. */
export async function writeSign(maps, files, bytes) {
	const access = await (await maps.getFileHandle('.complete', { create: true })).createSyncAccessHandle();
	try {
		const text = new TextEncoder().encode(JSON.stringify({ files, bytes }));
		// (written over the old one and then cut, not cut and then written: a write that does not fit leaves the old sign as it was, not an empty file)
		access.write(text, { at: 0 });
		if (access.getSize() > text.length) access.truncate(text.length);
		access.flush();
	} catch (error) {
		throw new DownloadError(error?.name === 'QuotaExceededError' ? 'room' : 'storage', `the list of the maps could not be written (${error?.message ?? error})`);
	} finally {
		access.close();
	}
}

/**
 * Makes the sign true: it names the manifest's maps that are whole, and the other files the old sign named that are still there (a disc copy's loading.tga), and `bytes` is their total length.
 * It is written when a map came, when there was none that could be read, or when it differs from what is there.  Answers { files, bytes }.
 */
async function settleSign(maps, manifest, changed) {
	const old = await readSign(maps);
	const files = [];
	for (const [name, entry] of manifest.maps) if (await stateOf(maps, entry, manifest.build) !== 'missing') files.push(name);
	for (const name of old?.files ?? []) if (!files.includes(name) && await sizeOf(maps, name) > 0) files.push(name);
	let bytes = 0;
	for (const name of files) bytes += await sizeOf(maps, name);
	if (!files.length) {
		// (no map is there: no sign says so, not a sign that names nothing, which the launcher would call ready)
		await maps.removeEntry('.complete').catch(() => {});
		return { files, bytes };
	}
	const same = old && old.files.length === files.length && files.every((name) => old.files.includes(name));
	if (changed || !same) await writeSign(maps, files, bytes);
	return { files, bytes };
}

/**
 * Deletes the map `name` (a file of the manifest) from the maps folder: the whole file, and the partial file that an earlier try left; then the sign is made true again, so that it does not name a file
 * that is gone (the files that a disc copy's sign names besides the maps stay, and no sign is left when no map is).  A map that is not there is not an error.  A file that the game or another tab has open
 * cannot be removed: a 'storage' DownloadError, and the file stays.  Answers { removed: the names of the files that were removed }.
 */
export async function deleteMap({ root, manifest, name }) {
	if (!manifest.maps.has(name)) throw new Error(`${name} is not one of the maps in maps.json`);
	let maps;
	try {
		maps = await root.getDirectoryHandle('maps');
	} catch {
		return { removed: [] };
	}
	const removed = [];
	let failure = null;
	for (const file of [name, `${name}.partial`]) {
		try {
			await maps.removeEntry(file);
			removed.push(file);
		} catch (error) {
			if (error?.name === 'NotFoundError') continue;
			failure ??= new DownloadError('storage', `${name}: it cannot be removed (${error?.message ?? error}); the game or another tab may have it open`);
		}
	}
	// (whatever was removed, the sign is made as true as the files are, and a sign that cannot be written is told, not kept quiet: it would name a file that is gone)
	try {
		await settleSign(maps, manifest, true);
	} catch (error) {
		failure ??= error instanceof DownloadError ? error : new DownloadError('storage', `${name}: the list of the maps could not be updated (${error?.message ?? error})`);
	}
	if (failure) throw failure;
	return { removed };
}

/**
 * The maps of the manifest that may be removed to make room: whole ones that are not in `keep` and that nothing has open (the game has the map of its level open, another tab may have one), the one
 * written longest ago first.  A map of another build is the player's own copy, and is never one of them.  Each is { name, bytes }.
 */
async function removableMaps({ maps, manifest, keep }) {
	const found = [];
	for (const [name, entry] of manifest.maps) {
		if (keep.has(name) || await stateOf(maps, entry, manifest.build) !== 'whole') continue;
		try {
			const handle = await maps.getFileHandle(name);
			// (a file that is open cannot be opened again, and cannot be removed: it stays)
			(await handle.createSyncAccessHandle()).close();
			found.push({ name, bytes: entry.bytes, modified: (await handle.getFile()).lastModified ?? 0 });
		} catch {
			continue;
		}
	}
	return found.sort((a, b) => a.modified - b.modified || (a.name < b.name ? -1 : 1));
}

/**
 * Downloads the maps in `names` that are not whole yet, ui.map first and the others in their order, and keeps maps/.complete true after each one, so that the launcher never takes a map for the
 * game's data before it is whole.  `estimate()` is navigator.storage.estimate(): when it says the browser has less room than the maps need (and ROOM_MARGIN over), nothing is written and a 'room'
 * DownloadError says how much.  A map that fails leaves the ones before it whole and named; a 'room' error also removes the partial file, which would only hold the space.
 * `makeRoom` is for a map that the game asks for, when the player cannot press Delete: the maps that were written longest ago are removed (removableMaps; never ui.map) until there is room, but only when
 * that makes enough: when it would not, nothing is removed and a 'small' DownloadError says the storage is too small.  onRemoved(names) is told as soon as they are gone.
 * onProgress({ file, done, total, index, count, doneAll, totalAll }): `index` counts from 1 among the maps that are fetched.  Answers { fetched, files, bytes, removed }.
 */
export async function downloadMaps({ root, manifest, manifestUrl, names, fetch, sha256, clock, estimate = () => globalThis.navigator?.storage?.estimate?.(), onProgress = () => {}, shouldStop, makeRoom = false, onRemoved = () => {} }) {
	for (const name of names) if (!manifest.maps.has(name)) throw new Error(`${name} is not one of the maps in maps.json`);
	const ordered = [...new Set(names)].sort((a, b) => (b === 'ui.map') - (a === 'ui.map'));
	const maps = await root.getDirectoryHandle('maps', { create: true });
	const have = await haveMaps({ root, manifest });
	const todo = ordered.filter((name) => !have.has(name));

	let totalAll = 0, held = 0;
	for (const name of todo) {
		totalAll += manifest.maps.get(name).bytes;
		held += Math.min(await sizeOf(maps, `${name}.partial`), manifest.maps.get(name).bytes);
	}
	const removed = [];
	if (todo.length) {
		const { usage = 0, quota = Infinity } = (await estimate()) ?? {};
		const free = quota - usage;
		const needed = totalAll - held + ROOM_MARGIN;
		// (the margin is in the sentence: with 211 MB free, "needs 177 MB more" alone would be a refusal that does not add up)
		// (and what the browser allows the site in all, which is what decides: the quota is the same for the maps, the game's own files and the saved games)
		const allowed = Number.isFinite(quota) ? ` (it allows this site ${megabytes(quota)} in all, and ${megabytes(usage)} are in use)` : '';
		const refusal = `The maps need ${megabytes(totalAll - held)} more and ${megabytes(ROOM_MARGIN)} must stay free for the game, but the browser has ${megabytes(free)} free${allowed}`;
		const figures = { quota, usage };
		if (free < needed && !makeRoom) throw new DownloadError('room', `${refusal}.`, figures);
		if (free < needed) {
			const candidates = await removableMaps({ maps, manifest, keep: new Set(['ui.map', ...ordered]) });
			const hold = candidates.reduce((sum, candidate) => sum + candidate.bytes, 0);
			// (the player's maps are not removed for a download that would still not have room)
			if (free + hold < needed) throw new DownloadError('small', `${refusal}, and the other maps that could be removed hold ${megabytes(hold)}.`, figures);
			let room = free;
			for (const { name, bytes } of candidates) {
				if (room >= needed) break;
				try {
					await maps.removeEntry(name);
				} catch {
					continue;                   // (opened since it was looked at: the next one)
				}
				room += bytes;
				removed.push(name);
			}
			if (removed.length) {
				await settleSign(maps, manifest, true).catch(() => {});
				onRemoved([...removed]);
			}
			if (room < needed) throw new DownloadError('small', `${refusal}, and the other maps that could be removed hold ${megabytes(hold)}.`, figures);
		}
	}

	const fetched = [];
	let before = 0;
	for (const [at, name] of todo.entries()) {
		const entry = manifest.maps.get(name);
		if (shouldStop?.()) throw new DownloadError('stopped', `Stopped before ${name}.`);
		// (the checked bytes and the bytes that came, which are more, are told the same way: the page draws a bar from them)
		const report = (done) => onProgress({ file: name, done, total: entry.bytes, index: at + 1, count: todo.length, doneAll: before + done, totalAll });
		try {
			await downloadMap({
				directory: maps, entry, manifestUrl, chunk: manifest.chunk, builds: manifest.build, fetch, sha256, clock, shouldStop,
				onBytes: report, onReceived: report,
			});
		} catch (error) {
			// (a partial file that was not whole would only hold the space that is short; one that is whole and checked stays for the next try)
			if (error.kind === 'room' && !error.verified) await maps.removeEntry(`${name}.partial`).catch(() => {});
			// (and the sign names what is there: a map that was cut short and could not be repaired is gone)
			await settleSign(maps, manifest, false).catch(() => {});
			throw error;
		}
		before += entry.bytes;
		fetched.push(name);
		await settleSign(maps, manifest, true);
	}
	const { files, bytes } = await settleSign(maps, manifest, false);
	return { fetched, files, bytes, removed };
}
