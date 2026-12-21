// The page keeps its title while the game runs (wasm/web/title-keeper.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { titleKeeper } from '../web/title-keeper.js';

/** A document with a title that changes as the game's window does (SDL sets document.title), and an observer that the test calls: a change of the title is a change of the text of its element. */
function fakePage(title = 'Halo: Combat Evolved') {
	const watchers = [];
	class FakeObserver {
		constructor(fn) { this.fn = fn; this.disconnected = false; watchers.push(this); }
		observe(element, options) { this.element = element; this.options = options; }
		disconnect() { this.disconnected = true; }
	}
	const element = { tagName: 'TITLE' };
	const document = { querySelector: (selector) => (selector === 'title' ? element : null), title };
	const retitle = (text) => { document.title = text; for (const watcher of watchers) if (!watcher.disconnected) watcher.fn(); };
	return { document, element, watchers, Observer: FakeObserver, retitle };
}

test('the title that the page has when it starts is the one that it keeps: the game\'s window is called Halo, and the page is not', () => {
	const page = fakePage();
	titleKeeper(page.document, page.Observer);
	page.retitle('Halo');
	assert.equal(page.document.title, 'Halo: Combat Evolved');
});

test('it watches the title element for what is put in it, and does nothing while the title is the one that it keeps', () => {
	const page = fakePage();
	titleKeeper(page.document, page.Observer);
	assert.equal(page.watchers.length, 1);
	assert.equal(page.watchers[0].element, page.element);
	assert.deepEqual(page.watchers[0].options, { childList: true, characterData: true, subtree: true });
	page.retitle('Halo: Combat Evolved');
	assert.equal(page.document.title, 'Halo: Combat Evolved');
});

test('the title that it keeps can be given, and stop ends the watching', () => {
	const page = fakePage('Anything');
	const keeper = titleKeeper(page.document, page.Observer, 'Halo: Combat Evolved');
	assert.equal(page.document.title, 'Halo: Combat Evolved', 'put right at once');
	keeper.stop();
	page.retitle('Halo');
	assert.equal(page.document.title, 'Halo', 'not after stop');
});

test('a page with no title element is left as it is', () => {
	assert.equal(titleKeeper({ querySelector: () => null, title: '' }), null);
});
