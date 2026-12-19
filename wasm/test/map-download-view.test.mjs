// The words of the launcher's map list and download (wasm/web/map-download-view.js): what it says, and for which maps.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenText, deleteFailedText, deleteQuestion, deletedText, detailsText, filesToFetch, formatDuration, formatSize, formatSpeed, listRows, messageFor, needsText, playFirstText, progressLine, progressText, statusText } from '../web/map-download-view.js';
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

test('Play with no menus in the browser says what it will fetch first, and says nothing when the menus are there or the manifest has none', () => {
	const sized = (...files) => formatSize(bytesOf(...files));
	const rest = 'The other maps are downloaded when the game needs them.';
	assert.deepEqual(playFirstText(manifest, have(), null), { files: ['ui.map'], value: 'Downloads on Play', note: `Press Play to download the menus (${sized('ui.map')}) and start the game. ${rest}` });
	assert.deepEqual(playFirstText(manifest, have(), 'bloodgulch'), { files: ['ui.map', 'bloodgulch.map'], value: 'Downloads on Play', note: `Press Play to download the menus and bloodgulch.map (${sized('ui.map', 'bloodgulch.map')}) and start the game. ${rest}` });
	// (maps without the menus, as after the menus were deleted: the game has nothing to show its menus with)
	assert.deepEqual(playFirstText(manifest, have('bloodgulch.map'), 'bloodgulch').files, ['ui.map']);
	assert.equal(playFirstText(manifest, have('ui.map'), 'bloodgulch'), null);
	assert.equal(playFirstText(manifest, have('ui.map'), null), null);
	const real = fixtureManifest();
	delete real.maps['ui.map'];
	assert.equal(playFirstText(parseManifest(real), have(), null), null);
});

test('the progress line names the map, which of how many, and how much of it has come', () => {
	assert.equal(progressText({ file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 1, count: 1 }), 'Downloading bloodgulch.map: 12 of 23 MB');
	assert.equal(progressText({ file: 'bloodgulch.map', done: 12000000, total: 22571008, index: 2, count: 2 }), 'Downloading bloodgulch.map (2 of 2): 12 of 23 MB');
});

test('a speed is in KB a second below a megabyte and in MB a second, with a tenth, from there', () => {
	assert.equal(formatSpeed(0), '0 B/s');
	assert.equal(formatSpeed(999), '999 B/s');
	assert.equal(formatSpeed(850000), '850 KB/s');
	assert.equal(formatSpeed(999999), '1.0 MB/s');
	assert.equal(formatSpeed(1000000), '1.0 MB/s');
	assert.equal(formatSpeed(4200000), '4.2 MB/s');
	assert.equal(formatSpeed(43100000), '43.1 MB/s');
});

test('a time is in seconds below a minute, then minutes and seconds, then hours and minutes', () => {
	assert.equal(formatDuration(0), '0 s');
	assert.equal(formatDuration(25.6), '26 s');
	assert.equal(formatDuration(59), '59 s');
	assert.equal(formatDuration(60), '1 min');
	assert.equal(formatDuration(130), '2 min 10 s');
	assert.equal(formatDuration(3599), '59 min 59 s');
	assert.equal(formatDuration(3599.6), '1 h');
	assert.equal(formatDuration(3600), '1 h');
	assert.equal(formatDuration(3900), '1 h 5 min');
});

test('the details line has the percent, how much of how much, the speed and the time left, and says when it cannot', () => {
	const running = { done: 66000000, total: 174000000, percent: 38, speed: 4200000, eta: 26, state: 'running' };
	assert.equal(detailsText(running, { file: 'a10.map', index: 1, count: 1 }), 'Downloading a10.map   38%   66 of 174 MB   4.2 MB/s   26 s left');
	assert.equal(detailsText(running, { file: 'a10.map', index: 2, count: 3 }), 'Downloading a10.map (2 of 3)   38%   66 of 174 MB   4.2 MB/s   26 s left');
	assert.equal(detailsText(running, { file: 'a30.map', index: 1, count: 1, ahead: true }), 'Next level: a30.map   38%   66 of 174 MB   4.2 MB/s   26 s left');
	assert.equal(detailsText({ ...running, speed: 0, eta: null }, { file: 'a10.map', index: 1, count: 1 }), 'Downloading a10.map   38%   66 of 174 MB   0 B/s');
	assert.equal(detailsText({ ...running, percent: 0, done: 0, speed: 0, eta: null, state: 'calculating' }, { file: 'a10.map', index: 1, count: 1 }), 'Downloading a10.map   0%   0 of 174 MB   calculating...');
	assert.equal(detailsText({ ...running, speed: 0, eta: null, state: 'stalled' }, { file: 'a10.map', index: 1, count: 1 }), 'Downloading a10.map   38%   66 of 174 MB   waiting for data...');
	assert.equal(detailsText({ ...running, done: 174000000, percent: 100, speed: 0, eta: null, state: 'done' }, { file: 'a10.map', index: 1, count: 1 }), 'Downloading a10.map   100%   174 of 174 MB');
	assert.equal(detailsText({ ...running, total: 1860000000 }, { file: 'a10.map', index: 1, count: 1 }), 'Downloading a10.map   38%   66 of 1.86 GB   4.2 MB/s   26 s left');
});

test('the line of a download follows the worker\'s progress messages, begins again for the next map, and says when nothing comes', () => {
	const clock = { time: 0 };
	const line = progressLine({ now: () => clock.time });
	assert.equal(line.text(), '');
	assert.equal(line.fraction(), null);
	line.feed({ file: 'a10.map', done: 0, total: 174000000, index: 1, count: 2, doneAll: 0, totalAll: 300000000 });
	assert.equal(line.text(), 'Downloading a10.map (1 of 2)   0%   0 of 174 MB   calculating...');
	clock.time = 2000;
	line.feed({ file: 'a10.map', done: 8000000, total: 174000000, index: 1, count: 2, doneAll: 8000000, totalAll: 300000000 });
	assert.equal(line.text(), 'Downloading a10.map (1 of 2)   4%   8 of 174 MB   4.0 MB/s   42 s left');
	assert.equal(line.text(true), 'Next level: a10.map (1 of 2)   4%   8 of 174 MB   4.0 MB/s   42 s left');
	assert.equal(line.fraction(), 8000000 / 174000000);
	assert.equal(line.fraction(true), 8000000 / 300000000);
	line.feed({ file: 'b.map', done: 0, total: 100000000, index: 2, count: 2, doneAll: 174000000, totalAll: 300000000 });
	assert.equal(line.text(), 'Downloading b.map (2 of 2)   0%   0 of 100 MB   calculating...');
	clock.time = 6000;
	assert.equal(line.text(), 'Downloading b.map (2 of 2)   0%   0 of 100 MB   waiting for data...');
	line.clear();
	assert.equal(line.text(), '');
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
	assert.match(said('network', 'a10.map.001: the server answered 404'), /connection.*Pick it again/s);
	assert.match(said('room', 'The maps need 150 MB more and the browser has 30 MB free.'), /No room.*Delete maps/s);
	assert.match(said('storage', 'x.map: its file cannot be opened'), /Close\s+other tabs.*pick it again/s);
	assert.match(said('busy', 'x'), /Another tab.*Close it, pick again/s);
	assert.match(said('stopped', 'x.map: stopped after 1024 bytes'), /^Stopped\. Pick the map again/);
	assert.match(said('bytes', 'x.map: chunk 3 is not the one the manifest has (3 tries)'), /wrong bytes.*Try again later/s);
	assert.match(said('header', 'x does not begin as a map that the game loads'), /not a map of this.*removed/s);
	assert.match(said('whatever', 'it broke'), /^The download failed\./);
	for (const kind of ['network', 'bytes', 'room', 'header', 'storage', 'stopped', 'busy', 'whatever']) assert.doesNotMatch(said(kind, 'x'), /press Download|Download again|Download to/i, kind);
	// (the launcher's own sentences are as they were)
	assert.match(messageFor({ kind: 'network', message: 'x' }), /press Download again/);
});

test('the sentences for the game fit its dialog: two lines of 28 characters at most, whatever the error said', () => {
	// (the game shows the sentence in its ATTENTION dialog, after its own two lines and a blank one; a longer one runs out of the frame and over "Press START to Continue")
	const long = 'bloodgulch.map: a message that goes on and on about what the server answered and what the page found in what came';
	for (const kind of ['network', 'bytes', 'room', 'small', 'header', 'storage', 'stopped', 'busy', 'whatever', undefined]) {
		const lines = messageFor({ kind, message: long }, true).split('\r\n');
		assert.ok(lines.length <= 2, `${kind}: ${lines.length} lines`);
		for (const line of lines) assert.ok(line.length > 0 && line.length <= 28, `${kind}: "${line}" is ${line.length} characters`);
		assert.doesNotMatch(messageFor({ kind, message: long }, true), /bloodgulch|server answered/, `${kind}: what the error said is for the log`);
	}
	const said = (kind) => messageFor({ kind, message: 'x' }, true);
	assert.equal(said('room'), 'No room in the browser.\r\nDelete maps you do not play.');
	// (without figures, as for an error that the worker did not give any)
	assert.equal(said('small'), 'The browser keeps too little\r\nfor this map.');
	// (with them, the room that the browser allows the site, which decides whether a map fits: the game says it in its two lines)
	const figures = (kind, quota, usage) => messageFor({ kind, message: 'x', quota, usage }, true);
	assert.equal(figures('small', 845e6, 793e6), 'This site may keep 845 MB.\r\nThe map needs more room.');
	assert.equal(figures('small', 1.86e9, 756e6), 'This site may keep 1.86 GB.\r\nThe map needs more room.');
	assert.equal(figures('room', 845e6, 793e6), '52 MB of 845 MB free.\r\nDelete maps you do not play.');
	assert.equal(figures('room', 1.86e9, 756e6), '1.10 GB of 1.86 GB free.\r\nDelete maps you do not play.');
	assert.equal(figures('room', 800e6, 900e6), '0 MB of 800 MB free.\r\nDelete maps you do not play.');
	assert.equal(figures('room', Infinity, 1), 'No room in the browser.\r\nDelete maps you do not play.');
	for (const [kind, quota, usage] of [['small', 999e6, 0], ['small', 9.99e9, 0], ['room', 9.99e9, 8.99e9], ['room', 999e6, 1]]) for (const line of figures(kind, quota, usage).split('\r\n')) assert.ok(line.length <= 28, `${kind} ${quota}: "${line}"`);
	assert.equal(said('network'), 'The connection failed.\r\nPick it again to go on.');
	assert.equal(said('busy'), 'Another tab is downloading\r\nmaps. Close it, pick again.');
	assert.equal(said('stopped'), 'Stopped. Pick the map again\r\nto go on.');
	assert.equal(said('whatever'), 'The download failed.\r\nPick the map again.');
});

test('a storage that is too small even without the other maps says so, and does not tell the player to delete what is not there', () => {
	const said = 'The maps need 177 MB more and 64 MB must stay free for the game, but the browser has 52 MB free, and the other maps that could be removed hold 0 MB.';
	for (const where of [false, 'play']) {
		const text = messageFor({ kind: 'small', message: said }, where);
		assert.match(text, /could be removed hold 0 MB\. This browser lets the site keep too little for it/);
		assert.match(text, /another browser/);
		assert.doesNotMatch(text, /Free some space/);
	}
});

test('the sentences for a download that Play started say to press Play again, where there is no Download button to press', () => {
	const said = (kind, message) => messageFor({ kind, message }, 'play');
	assert.match(said('network', 'ui.map.001: the server answered 404'), /ui\.map\.001: the server answered 404\. Check the connection and press Play again: it continues where it stopped\./);
	assert.match(said('room', 'The maps need 150 MB more and the browser has 30 MB free.'), /150 MB more.*30 MB free\. Free some space.*press Play again/);
	assert.match(said('storage', 'x.map: its file cannot be opened'), /Close other tabs.*press Play again/);
	assert.equal(said('busy', 'x'), 'Another tab of this page has the game or a copy of the maps open. Close it, then press Play again.');
	assert.equal(said('stopped', 'x.map: stopped after 1024 bytes'), 'Stopped. Press Play to continue where it stopped.');
	assert.match(said('bytes', 'x.map: chunk 3 is not the one the manifest has (3 tries)'), /chunk 3.*not kept/);
	assert.match(said('header', 'x does not begin as a map that the game loads'), /removed/);
	assert.match(said('whatever', 'it broke'), /^The download failed: it broke/);
	for (const kind of ['network', 'bytes', 'room', 'header', 'storage', 'stopped', 'busy', 'whatever']) assert.doesNotMatch(said(kind, 'x'), /press Download|Download again|Download to|pick the map/i, kind);
});

test('the question before a map is deleted names it and its size and says it can come again, and the words after say what became of it', () => {
	assert.equal(deleteQuestion(manifest, 'bloodgulch.map'), `Delete bloodgulch.map (${formatSize(bytesOf('bloodgulch.map'))})? It can be downloaded again.`);
	assert.equal(deletedText(manifest, 'bloodgulch.map'), `Deleted bloodgulch.map (${formatSize(bytesOf('bloodgulch.map'))}). It can be downloaded again.`);
});

test('a delete that fails says why and what to do', () => {
	assert.match(deleteFailedText({ kind: 'busy', message: 'x' }, 'a10.map'), /^Another tab of this page has the game or a copy of the maps open\. Close it, then try deleting again\.$/);
	assert.match(deleteFailedText({ kind: 'storage', message: 'a10.map: it cannot be removed (it is open); the game or another tab may have it open.' }, 'a10.map'), /^a10\.map: it cannot be removed.*open\. Close other tabs of this page and try again\.$/);
	assert.match(deleteFailedText(new Error('plain'), 'a10.map'), /^a10\.map could not be deleted: plain$/);
});
