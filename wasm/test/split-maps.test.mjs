// split-maps.mjs: the maps that the browser check serves, whole or in parts, and their manifest.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatManifest, splitMaps } from './split-maps.mjs';
import { parseManifest } from '../web/map-manifest.js';

const CHUNK = 1024, PART = 4096, OVER = 5000;

// a map of `size` bytes with a header that carries a build's name, and a body that is not the same from one byte to the next
function fakeMap(size, seed) {
	const bytes = Buffer.alloc(size);
	for (let index = 0; index < size; index++) bytes[index] = (index * 7 + seed) & 255;
	bytes.fill(0, 0x40, 0x60);
	bytes.write('01.10.12.2276', 0x40, 'latin1');
	return bytes;
}

const chunkHashes = (bytes) => {
	const hashes = [];
	for (let at = 0; at < bytes.length; at += CHUNK) hashes.push(crypto.createHash('sha256').update(bytes.subarray(at, at + CHUNK)).digest('hex'));
	return hashes;
};

function folders(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-split-maps-'));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const from = path.join(root, 'from');
	fs.mkdirSync(from);
	const contents = { 'ui.map': fakeMap(3000, 1), 'big.map': fakeMap(10000, 2), 'unused.map': fakeMap(2000, 3) };
	for (const [name, bytes] of Object.entries(contents)) fs.writeFileSync(path.join(from, name), bytes);
	return { from, folder: path.join(root, 'served', 'maps'), contents };
}

test('a map over the limit is written in parts, the others whole, and only the maps asked for', (t) => {
	const { from, folder, contents } = folders(t);
	splitMaps({ from, names: ['ui.map', 'big.map'], folder, base: 'maps/', chunk: CHUNK, partSize: PART, splitOver: OVER });
	assert.deepEqual(fs.readdirSync(folder).sort(), ['big.map.000', 'big.map.001', 'big.map.002', 'ui.map']);
	assert.equal(fs.statSync(path.join(folder, 'big.map.000')).size, PART);
	assert.deepEqual(Buffer.concat(['000', '001', '002'].map((index) => fs.readFileSync(path.join(folder, `big.map.${index}`)))), contents['big.map']);
	assert.deepEqual(fs.readFileSync(path.join(folder, 'ui.map')), contents['ui.map']);
});

test('the manifest has each map\'s length, address, parts and the SHA-256 of every chunk, and the build of the headers', (t) => {
	const { from, folder, contents } = folders(t);
	const manifest = splitMaps({ from, names: ['ui.map', 'big.map'], folder, base: 'maps/', chunk: CHUNK, partSize: PART, splitOver: OVER });
	assert.equal(manifest.chunk, CHUNK);
	assert.deepEqual(manifest.build, ['01.10.12.2276']);
	assert.deepEqual(Object.keys(manifest.maps), ['big.map', 'ui.map']);
	assert.deepEqual(manifest.maps['big.map'], { bytes: 10000, base: 'maps/', parts: [4096, 4096, 1808], sha256: chunkHashes(contents['big.map']) });
	assert.deepEqual(manifest.maps['ui.map'], { bytes: 3000, base: 'maps/', sha256: chunkHashes(contents['ui.map']) });
});

test('the manifest, as text, is one that the page reads', (t) => {
	const { from, folder } = folders(t);
	const manifest = splitMaps({ from, names: ['ui.map', 'big.map'], folder, base: 'maps/', chunk: CHUNK, partSize: PART, splitOver: OVER });
	const text = formatManifest(manifest);
	assert.equal(text.split('\n').filter((line) => line.startsWith('  "')).length, 2);
	const read = parseManifest(JSON.parse(text));
	assert.deepEqual([...read.maps.keys()].sort(), ['big.map', 'ui.map']);
});

test('a part that is not a whole number of chunks, and a file too short to be a map, are refused', (t) => {
	const { from, folder } = folders(t);
	assert.throws(() => splitMaps({ from, names: ['ui.map'], folder, base: 'maps/', chunk: CHUNK, partSize: PART + 1 }), /multiple of the chunk/);
	fs.writeFileSync(path.join(from, 'short.map'), Buffer.alloc(100));
	assert.throws(() => splitMaps({ from, names: ['short.map'], folder, base: 'maps/', chunk: CHUNK, partSize: PART }), /too short/);
});
