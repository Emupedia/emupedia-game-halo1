// Maps for the browser check's own server (wasm/shell-check.mjs): some of a folder's Xbox maps written into another folder, each whole or, when it is long, in parts (<name>.map.000, .001, ...),
// and the manifest that names them (wasm/web/map-manifest.js reads it).  A part is a whole number of chunks, so a chunk is never in two parts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CHUNK = 4 * 1024 * 1024;
export const PART_SIZE = 32 * 1024 * 1024;
export const SPLIT_OVER = 100 * 1024 * 1024;
const HEADER = 0x800;       // a map begins with its header; the build's name is at 0x40, up to 32 bytes, ended by a 0

/** Reads exactly `length` bytes of `fd` at `position` into `buffer`; answers how many (fewer only at the end of the file). */
function readFully(fd, buffer, length, position) {
	let done = 0;
	while (done < length) {
		const count = fs.readSync(fd, buffer, done, length - done, position + done);
		if (count === 0) break;
		done += count;
	}
	return done;
}

/** Writes one map into `folder` and answers its manifest entry without the address. */
function writeMap({ source, size, folder, file, chunk, partSize, split }) {
	const input = fs.openSync(source, 'r');
	const buffer = Buffer.allocUnsafe(chunk);
	const sha256 = [], parts = [];
	let at = 0, index = 0;
	try {
		while (at < size) {
			const target = path.join(folder, split ? `${file}.${String(index).padStart(3, '0')}` : file);
			const limit = split ? Math.min(partSize, size - at) : size;
			const output = fs.openSync(target, 'w');
			let written = 0;
			try {
				while (written < limit) {
					const length = Math.min(chunk, limit - written);
					if (readFully(input, buffer, length, at + written) !== length) throw new Error(`${file} is shorter than the ${size} bytes it was found to have`);
					sha256.push(crypto.createHash('sha256').update(buffer.subarray(0, length)).digest('hex'));
					fs.writeSync(output, buffer, 0, length);
					written += length;
				}
			} finally {
				fs.closeSync(output);
			}
			parts.push(written);
			at += written;
			index++;
		}
	} finally {
		fs.closeSync(input);
	}
	return split ? { bytes: size, parts, sha256 } : { bytes: size, sha256 };
}

/**
 * Writes the maps `names` (file names, with .map) of the folder `from` into `folder`, and answers their manifest: each map's length, `base` (the address that its files are under, which may be
 * relative to the manifest), `parts` for a map over `splitOver` bytes, and the SHA-256 of every chunk.
 */
export function splitMaps({ from, names, folder, base, chunk = CHUNK, partSize = PART_SIZE, splitOver = SPLIT_OVER }) {
	if (!(chunk > 0) || !(partSize >= chunk) || partSize % chunk !== 0) throw new Error(`the part size, ${partSize}, is not a multiple of the chunk, ${chunk}`);
	fs.mkdirSync(folder, { recursive: true });
	const builds = new Set();
	const maps = {};
	for (const file of [...names].sort()) {
		const source = path.join(from, file);
		const header = Buffer.alloc(HEADER);
		const fd = fs.openSync(source, 'r');
		try {
			if (readFully(fd, header, HEADER, 0) !== HEADER) throw new Error(`${file} is too short to be a map`);
		} finally {
			fs.closeSync(fd);
		}
		builds.add(header.subarray(0x40, 0x60).toString('latin1').replace(/\0.*$/s, ''));
		const size = fs.statSync(source).size;
		const split = size > splitOver;
		const entry = writeMap({ source, size, folder, file, chunk, partSize, split });
		maps[file] = { bytes: entry.bytes, base, ...(entry.parts ? { parts: entry.parts } : {}), sha256: entry.sha256 };
	}
	return { build: [...builds].sort(), chunk, maps };
}

/** The manifest as text: its keys on lines of their own and one line for each map. */
export function formatManifest(manifest) {
	const lines = Object.entries(manifest.maps).map(([file, entry]) => `  ${JSON.stringify(file)}: ${JSON.stringify(entry)}`);
	return `{\n "build": ${JSON.stringify(manifest.build)},\n "chunk": ${manifest.chunk},\n "maps": {\n${lines.join(',\n')}\n }\n}\n`;
}
