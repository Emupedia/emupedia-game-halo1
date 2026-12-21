// The lines of OpenCE's launcher that the page has made untrue are put right (wasm/web/launcher-words.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { launcherWords } from '../web/launcher-words.js';

const NO_DATA = 'No game data yet: choose your disc image of Halo: Combat Evolved for the Xbox.';
const CANNOT = 'This browser cannot run the game: see This browser, below.';

/** The three elements of the launcher that it reads, and an observer that the test calls: OpenCE's app.js writes the lines, and map-download.js shows the block of downloads when the site has maps. */
function fakePage({ status = NO_DATA, note = '', downloads = false } = {}) {
	const elements = { 'data-status': { textContent: status }, 'play-note': { textContent: note }, 'download-block': { hidden: !downloads } };
	const watchers = [];
	class FakeObserver {
		constructor(fn) { this.fn = fn; this.disconnected = false; watchers.push(this); }
		observe(element, options) { (this.seen ??= []).push([element, options]); }
		disconnect() { this.disconnected = true; }
	}
	const document = { getElementById: (id) => elements[id] ?? null };
	const changed = () => { for (const watcher of watchers) watcher.fn(); };
	return { document, elements, watchers, Observer: FakeObserver, changed };
}

test('with the maps offered for download, the launcher no longer says that a disc image is the way to get them', () => {
	const page = fakePage({ downloads: true });
	launcherWords(page.document, page.Observer);
	assert.equal(page.elements['data-status'].textContent, 'No maps in this browser yet.');
});

test('with no maps offered, the launcher\'s own line stays: the disc image is the way', () => {
	const page = fakePage({ downloads: false });
	launcherWords(page.document, page.Observer);
	assert.equal(page.elements['data-status'].textContent, NO_DATA);
});

test('the line is put right when the launcher writes it again, and when the block of downloads is shown after the page has begun', () => {
	const page = fakePage({ downloads: false });
	launcherWords(page.document, page.Observer);
	page.elements['download-block'].hidden = false;
	page.changed();
	assert.equal(page.elements['data-status'].textContent, 'No maps in this browser yet.');
	page.elements['data-status'].textContent = '3 files of maps (0.01 GB), ready.';
	page.changed();
	assert.equal(page.elements['data-status'].textContent, '3 files of maps (0.01 GB), ready.', 'a line about maps that are there is the launcher\'s');
	page.elements['data-status'].textContent = NO_DATA;
	page.changed();
	assert.equal(page.elements['data-status'].textContent, 'No maps in this browser yet.', 'and the no-data line again, after a Delete');
});

test('the note under the rows points up at This browser, which is the row above it', () => {
	const page = fakePage({ note: CANNOT });
	launcherWords(page.document, page.Observer);
	assert.equal(page.elements['play-note'].textContent, 'This browser cannot run the game: see This browser, above.');
	page.elements['play-note'].textContent = `${CANNOT} A joined server adds a sentence.`;
	page.changed();
	assert.equal(page.elements['play-note'].textContent, 'This browser cannot run the game: see This browser, above. A joined server adds a sentence.');
	page.elements['play-note'].textContent = 'The game data is needed first.';
	page.changed();
	assert.equal(page.elements['play-note'].textContent, 'The game data is needed first.');
});

test('what it watches, and stop', () => {
	const page = fakePage({ downloads: true });
	const words = launcherWords(page.document, page.Observer);
	const watched = page.watchers.flatMap((watcher) => watcher.seen.map(([element]) => element));
	for (const id of ['data-status', 'play-note', 'download-block']) assert.ok(watched.includes(page.elements[id]), `${id} is watched`);
	words.stop();
	assert.ok(page.watchers.every((watcher) => watcher.disconnected));
	assert.equal(launcherWords({ getElementById: () => null }), null, 'a page without the launcher\'s lines is left as it is');
});
