// The words of the launcher's map list and download (wasm/web/map-download-view.js): what it says, and for which maps.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenText, filesToFetch, formatSize, listRows, messageFor, needsText, progressText, statusText } from '../web/map-download-view.js';
import { parseManifest } from '../web/map-manifest.js';

import { fixtureManifest } from './fixture-manifest.mjs';

const manifest = parseManifest(fixtureManifest());
const bytesOf = (...files) => files.reduce((sum, file) => sum + manifest.maps.get(file).bytes, 0);
const have = (...files) => new Set(files);

test('a size is in whole megabytes, or in gigabytes from a billion bytes, as the launcher writes its own', () => {
	assert.equal(formatSize(0), '0 MB');
	assert.equal(formatSize(14145536), '14 MB');
	assert.equal(formatSize(999999999), '1000 MB');
	assert.equal(formatSize(1860000000), '1.86 GB');
});

test('the list has the menus first, then the multiplayer maps, then the campaign, each as ready or not', () => {
	const rows = listRows(manifest, have('ui.map', 'bloodgulch.map'));
	assert.equal(rows.length, 24);
	assert.deepEqual(rows[0], { file: 'ui.map', label: 'ui', size: formatSize(bytesOf('ui.map')), state: 'ready', group: 'menus' });
	assert.deepEqual(rows.map((row) => row.group), ['menus', ...Array(13).fill('multiplayer'), ...Array(10).fill('campaign')]);
	assert.deepEqual(rows.filter((row) => row.group === 'multiplayer').map((row) => row.file), [...rows.filter((row) => row.group === 'multiplayer').map((row) => row.file)].sort());
	assert.deepEqual(rows.filter((row) => row.state === 'ready').map((row) => row.file), ['ui.map', 'bloodgulch.map']);
	assert.deepEqual(rows.filter((row) => row.group === 'campaign').map((row) => row.label), ['a10', 'a30', 'a50', 'b30', 'b40', 'c10', 'c20', 'c40', 'd20', 'd40']);
});

test('the maps that a choice makes the page fetch: ui.map when it is missing, the chosen maps that are not there, nothing that is unknown', () => {
	assert.deepEqual(filesToFetch(manifest, have(), ['a10.map']), ['ui.map', 'a10.map']);
	assert.deepEqual(filesToFetch(manifest, have('ui.map'), ['a10.map', 'bloodgulch.map']), ['a10.map', 'bloodgulch.map']);
	assert.deepEqual(filesToFetch(manifest, have(), ['a10.map', 'ui.map']), ['ui.map', 'a10.map']);
	assert.deepEqual(filesToFetch(manifest, have(), ['ui.map']), ['ui.map']);
	assert.deepEqual(filesToFetch(manifest, have('ui.map', 'a10.map'), ['a10.map']), []);
	assert.deepEqual(filesToFetch(manifest, have(), []), []);
	assert.deepEqual(filesToFetch(manifest, have(), ['nosuch.map']), []);
});

test('the button says how many maps and how much', () => {
	assert.equal(chosenText(manifest, have(), ['bloodgulch.map']), `Download 2 maps, ${formatSize(bytesOf('ui.map', 'bloodgulch.map'))}`);
	assert.equal(chosenText(manifest, have('ui.map'), ['bloodgulch.map']), `Download 1 map, ${formatSize(bytesOf('bloodgulch.map'))}`);
	assert.equal(chosenText(manifest, have('ui.map'), ['bloodgulch.map', 'a10.map']), `Download 2 maps, ${formatSize(bytesOf('bloodgulch.map', 'a10.map'))}`);
	assert.equal(chosenText(manifest, have('ui.map'), []), 'Nothing to download');
	assert.equal(chosenText(manifest, have('ui.map', 'a10.map'), ['a10.map']), 'Nothing to download');
});

test('the line about what is ready says which, how much, and how many more can be downloaded', () => {
	assert.equal(statusText(manifest, have(...manifest.maps.keys())), 'All 24 maps are ready.');
	assert.equal(statusText(manifest, have()), 'No maps are downloaded yet: 24 can be downloaded.');
	assert.equal(statusText(manifest, have('ui.map')), `ui.map (${formatSize(bytesOf('ui.map'))}) is ready; 23 more can be downloaded.`);
	assert.equal(statusText(manifest, have('ui.map', 'bloodgulch.map')), `ui.map and 1 map (${formatSize(bytesOf('ui.map', 'bloodgulch.map'))}) are ready; 22 more can be downloaded.`);
	assert.equal(statusText(manifest, have('ui.map', 'bloodgulch.map', 'a10.map')), `ui.map and 2 maps (${formatSize(bytesOf('ui.map', 'bloodgulch.map', 'a10.map'))}) are ready; 21 more can be downloaded.`);
	assert.equal(statusText(manifest, have('bloodgulch.map')), `1 map (${formatSize(bytesOf('bloodgulch.map'))}) is ready; 23 more can be downloaded.`);
	assert.equal(statusText(manifest, have('bloodgulch.map', 'a10.map')), `2 maps (${formatSize(bytesOf('bloodgulch.map', 'a10.map'))}) are ready; 22 more can be downloaded.`);
});

test('what Play lacks is ui.map and the map of the address, said with their size, and nothing when both are there', () => {
	assert.deepEqual(needsText(manifest, have(), 'bloodgulch'), { files: ['ui.map', 'bloodgulch.map'], text: `Download ui.map and bloodgulch.map (${formatSize(bytesOf('ui.map', 'bloodgulch.map'))})` });
	assert.deepEqual(needsText(manifest, have('ui.map'), 'bloodgulch'), { files: ['bloodgulch.map'], text: `Download bloodgulch.map (${formatSize(bytesOf('bloodgulch.map'))})` });
	assert.deepEqual(needsText(manifest, have('ui.map', 'bloodgulch.map'), 'bloodgulch'), { files: [], text: '' });
	assert.deepEqual(needsText(manifest, have(), null), { files: ['ui.map'], text: `Download ui.map (${formatSize(bytesOf('ui.map'))})` });
	assert.deepEqual(needsText(manifest, have(), 'nosuchmap').files, ['ui.map']);
});

test('the progress line names the map, which of how many, and how much of it has come', () => {
	assert.equal(progressText({ file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 1, count: 1 }), 'Downloading bloodgulch.map: 12 of 23 MB');
	assert.equal(progressText({ file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 2, count: 2 }), 'Downloading bloodgulch.map (2 of 2): 12 of 23 MB');
});

test('every kind of failure has a sentence that says what to do, and keeps what the error said', () => {
	const said = (kind, message) => messageFor({ kind, message });
	assert.match(said('network', 'a10.map.001: the server answered 404'), /a10\.map\.001: the server answered 404.*Download again.*where it stopped/);
	assert.match(said('bytes', 'a10.map: chunk 3 is not the one the manifest has (3 tries)'), /chunk 3.*not kept/);
	assert.match(said('room', 'The maps need 150 MB more and the browser has 30 MB free.'), /150 MB more.*30 MB free\. Free some space.*Download again/);
	assert.match(said('room', 'x.map: the browser has no room for it'), /no room for it\. Free some space/);
	assert.match(said('header', 'x.map does not begin as a map that the game loads'), /removed/);
	assert.match(said('storage', 'x.map: its file cannot be opened'), /Close other tabs/);
	assert.match(said('stopped', 'x.map: stopped after 1024 bytes'), /^Stopped\..*where it stopped/);
	assert.match(said('busy', 'x'), /another tab/i);
	assert.match(said('whatever', 'it broke'), /^The download failed: it broke/);
	assert.match(messageFor(new Error('plain')), /^The download failed: plain/);
});

test('the order of the list does not depend on the order of the manifest', () => {
	const real = fixtureManifest();
	const reversed = parseManifest({ ...real, maps: Object.fromEntries(Object.entries(real.maps).reverse()) });
	assert.deepEqual(listRows(reversed, have()).map((row) => row.file), listRows(manifest, have()).map((row) => row.file));
});

test('the sentences for a download that the game asked for say what to do from the game, where there is no Download button', () => {
	const said = (kind, message) => messageFor({ kind, message }, true);
	assert.match(said('network', 'a10.map.001: the server answered 404'), /a10\.map\.001: the server answered 404.*Check the connection and pick the map again/);
	assert.match(said('room', 'The maps need 150 MB more and the browser has 30 MB free.'), /150 MB more.*30 MB free\. Free some space.*pick the map again/);
	assert.match(said('storage', 'x.map: its file cannot be opened'), /Close other tabs.*pick the map again/);
	assert.match(said('busy', 'x'), /^Another tab of this page is downloading maps\. Wait for it to end, or close it, then pick the map again\.$/);
	assert.match(said('stopped', 'x.map: stopped after 1024 bytes'), /^Stopped\. Pick the map again/);
	assert.match(said('bytes', 'x.map: chunk 3 is not the one the manifest has (3 tries)'), /chunk 3.*not kept/);
	assert.match(said('header', 'x does not begin as a map that the game loads'), /removed/);
	assert.match(said('whatever', 'it broke'), /^The download failed: it broke/);
	for (const kind of ['network', 'bytes', 'room', 'header', 'storage', 'stopped', 'busy', 'whatever']) assert.doesNotMatch(said(kind, 'x'), /press Download|Download again|Download to/i, kind);
	// (the launcher's own sentences are as they were)
	assert.match(messageFor({ kind: 'network', message: 'x' }), /press Download again/);
});
