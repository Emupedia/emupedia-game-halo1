// The map manifest (maps.json, a file of the page): what each Xbox map is, where it is kept, and the SHA-256 of every chunk of it.  The page reads it before it
// downloads anything, and trusts the manifest and not the host: the host only serves bytes by name.  See wasm/docs/superpowers/specs/2026-12-19-halo-map-download-design.md.
//
//   { "build": ["01.10.12.2276"], "chunk": 4194304,
//     "maps": { "<name>.map": { "bytes": n, "base": "<the address that the map's files are under, absolute or relative to maps.json>", "parts": [n, ...], "sha256": ["<hex of each chunk>"] } } }
//
// `parts` is there when the map is stored in parts (<name>.map.000, .001, ...): the length of each, a whole number of chunks except the last, so that a chunk is never in two parts.

const HEX = /^[0-9a-f]{64}$/;
const MAP_NAME = /^[A-Za-z0-9_]+\.map$/;
const LEVEL_NAME = /^[A-Za-z0-9_\\]+$/;       // what the launcher takes of ?map= (app.js's prepareInit)

/**
 * Checks a manifest that was read from JSON and answers it as { build, chunk, maps }, with maps a Map from the file name to { name, bytes, base, parts (or null), sha256 }.  Throws an Error that
 * starts "maps.json:" and says what is wrong, so that a manifest the page cannot use is not half used.
 */
export function parseManifest(value) {
	const fail = (what) => { throw new Error(`maps.json: ${what}`); };
	if (!value || typeof value !== 'object' || Array.isArray(value)) fail('is not an object');
	const { build, chunk, maps } = value;
	if (!Array.isArray(build) || !build.every((name) => typeof name === 'string' && name)) fail('build is not a list of build names');
	if (!Number.isSafeInteger(chunk) || chunk <= 0) fail(`the chunk, ${JSON.stringify(chunk)}, is not a positive whole number`);
	if (!maps || typeof maps !== 'object' || Array.isArray(maps)) fail('maps is not an object');
	const result = new Map();
	for (const [name, entry] of Object.entries(maps)) {
		if (!MAP_NAME.test(name)) fail(`${JSON.stringify(name)} is not the file name of a map`);
		if (!entry || typeof entry !== 'object') fail(`${name} is not an object`);
		const { bytes, base, parts, sha256 } = entry;
		if (!Number.isSafeInteger(bytes) || bytes <= 0) fail(`${name}: bytes, ${JSON.stringify(bytes)}, is not a positive whole number`);
		if (typeof base !== 'string' || !base) fail(`${name} has no base address`);
		if (parts !== undefined) {
			if (!Array.isArray(parts) || !parts.length || !parts.every((part) => Number.isSafeInteger(part) && part > 0)) fail(`${name}: parts is not a list of lengths`);
			if (parts.slice(0, -1).some((part) => part % chunk !== 0)) fail(`${name}: a part that is not the last is not a multiple of the chunk`);
			if (parts.reduce((sum, part) => sum + part, 0) !== bytes) fail(`${name}: the parts do not add up to ${bytes} bytes`);
		}
		const chunks = Math.ceil(bytes / chunk);
		if (!Array.isArray(sha256) || sha256.length !== chunks || !sha256.every((hash) => typeof hash === 'string' && HEX.test(hash))) fail(`${name}: it has ${chunks} chunks and the hash list is not ${chunks} SHA-256 values`);
		result.set(name, { name, bytes, base, parts: parts ?? null, sha256 });
	}
	return { build, chunk, maps: result };
}

/** The files that hold a map, in order: { file, bytes, offset } with offset the place of the file in the whole map. */
export function filesOf(entry) {
	if (!entry.parts) return [{ file: entry.name, bytes: entry.bytes, offset: 0 }];
	let offset = 0;
	return entry.parts.map((bytes, index) => {
		const part = { file: `${entry.name}.${String(index).padStart(3, '0')}`, bytes, offset };
		offset += bytes;
		return part;
	});
}

/** The address of one stored file of a map: its base (relative to the manifest's own address, when it is not absolute) and the file name. */
export function addressOf(manifestUrl, entry, file) {
	const base = entry.base.endsWith('/') ? entry.base : `${entry.base}/`;
	return new URL(file, new URL(base, manifestUrl)).href;
}

/** The file of the manifest that the launcher's ?map= names (`bloodgulch`, or a level name such as `levels\a10\a10`), or null when it is none of the manifest's maps. */
export function mapForQuery(manifest, query) {
	if (!query) return null;
	const level = query.includes('\\') ? query : `levels\\${query}\\${query}`;
	if (!LEVEL_NAME.test(level)) return null;
	const file = `${level.split('\\').at(-1)}.map`;
	return manifest.maps.has(file) ? file : null;
}

/** What Play needs and the page may be without: ui.map (the menus) and the map of ?map=, when there is one. */
export function neededFor(manifest, query) {
	const file = mapForQuery(manifest, query);
	return file && file !== 'ui.map' ? ['ui.map', file] : ['ui.map'];
}
