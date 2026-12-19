// The map manifest (wasm/web/maps.json) and its reader (wasm/web/map-manifest.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, filesOf, mapForQuery, neededFor, parseManifest } from '../web/map-manifest.js';

// (a manifest of made-up addresses and hashes with the real lengths of the maps)
import { fixtureManifest } from './fixture-manifest.mjs';
const real = fixtureManifest();
const copy = () => JSON.parse(JSON.stringify(real));
const manifest = parseManifest(real);

test('a manifest of the 24 maps, nine of them in parts, with an address for each, is read', () => {
	assert.equal(manifest.maps.size, 24);
	assert.equal(manifest.chunk, 4194304);
	assert.deepEqual(manifest.build, ['01.10.12.2276']);
	assert.equal([...manifest.maps.values()].filter((entry) => entry.parts).length, 9);
	for (const entry of manifest.maps.values()) {
		assert.equal(entry.sha256.length, Math.ceil(entry.bytes / manifest.chunk), entry.name);
		assert.ok(/^https:[/][/][a-z.]+[/][a-z]+[/]$/.test(entry.base), entry.name);
		if (entry.parts) assert.equal(entry.parts.reduce((sum, part) => sum + part, 0), entry.bytes, entry.name);
	}
	assert.equal(manifest.maps.get('ui.map').base, 'https://maps.example.test/site/');
});

test('a manifest that is not as the page reads it is refused, and says what is wrong', () => {
	const refused = [
		[(value) => { value.chunk = 0; }, /chunk/],
		[(value) => { value.maps['a/b.map'] = value.maps['ui.map']; }, /a\/b\.map/],
		[(value) => { value.maps['a10.map'].parts[0] -= value.chunk; }, /a10\.map.*parts/],
		[(value) => { value.maps['a10.map'].parts[0] += 1; value.maps['a10.map'].parts[1] -= 1; }, /a10\.map.*multiple of the chunk/],
		[(value) => { value.maps['ui.map'].sha256.pop(); }, /ui\.map.*hash/],
		[(value) => { value.maps['ui.map'].sha256[0] = 'zz'; }, /ui\.map.*hash/],
		[(value) => { delete value.maps['ui.map'].base; }, /ui\.map.*base/],
		[(value) => { value.build = 'x'; }, /build/],
		[(value) => { value.maps['ui.map'].bytes = 0; }, /ui\.map.*bytes/],
	];
	for (const [change, pattern] of refused) {
		const value = copy();
		change(value);
		assert.throws(() => parseManifest(value), pattern);
	}
	for (const value of [null, 3, 'text', []]) assert.throws(() => parseManifest(value), /maps\.json/);
});

test('the stored files of a map, in order, with where each one begins', () => {
	const parts = filesOf(manifest.maps.get('a10.map'));
	assert.deepEqual(parts.map((part) => part.file), ['a10.map.000', 'a10.map.001', 'a10.map.002', 'a10.map.003', 'a10.map.004', 'a10.map.005']);
	assert.deepEqual(parts.map((part) => part.offset), [0, 33554432, 67108864, 100663296, 134217728, 167772160]);
	assert.equal(parts.at(-1).bytes, 6131712);
	assert.deepEqual(filesOf(manifest.maps.get('ui.map')), [{ file: 'ui.map', bytes: manifest.maps.get('ui.map').bytes, offset: 0 }]);
});

test('an address is the map\'s base, which may be relative to the manifest, and the file', () => {
	const entry = (base) => ({ name: 'x.map', bytes: 1, base, parts: null, sha256: [] });
	assert.equal(addressOf('https://h.test/p/maps.json', entry('maps/site/'), 'x.map.001'), 'https://h.test/p/maps/site/x.map.001');
	assert.equal(addressOf('https://h.test/p/maps.json', entry('maps/site'), 'x.map'), 'https://h.test/p/maps/site/x.map');
	assert.equal(addressOf('https://h.test/p/maps.json', entry('https://other.test/site/'), 'x.map'), 'https://other.test/site/x.map');
});

test('?map= names a map of the manifest, as the launcher makes the level name of it', () => {
	assert.equal(mapForQuery(manifest, 'bloodgulch'), 'bloodgulch.map');
	assert.equal(mapForQuery(manifest, 'a10'), 'a10.map');
	assert.equal(mapForQuery(manifest, 'levels\\a10\\a10'), 'a10.map');
	assert.equal(mapForQuery(manifest, 'levels\\test\\carousel\\carousel'), 'carousel.map');
	for (const query of ['custom_maps\\x', 'nosuchmap', '../x', 'a b', '', null]) assert.equal(mapForQuery(manifest, query), null, String(query));
});

test('the files that Play lacks are ui.map and the map of the address', () => {
	assert.deepEqual(neededFor(manifest, null), ['ui.map']);
	assert.deepEqual(neededFor(manifest, 'bloodgulch'), ['ui.map', 'bloodgulch.map']);
	assert.deepEqual(neededFor(manifest, 'ui'), ['ui.map']);
	assert.deepEqual(neededFor(manifest, 'nosuchmap'), ['ui.map']);
});
