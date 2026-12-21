// The row "This browser" of Ready to play opens the checks under it; a browser that cannot run the game has them open (wasm/web/browser-fold.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserFold } from '../web/browser-fold.js';

/** The row and the fold of the page, and an observer that the test calls: the launcher's app.js moves the row's class, and the observer says so. */
function fakePage({ classes = [], open = false, withRow = true, withFold = true } = {}) {
	const set = new Set(classes);
	const row = { classList: { contains: (name) => set.has(name) } };
	const fold = { open };
	const watchers = [];
	class FakeObserver {
		constructor(fn) { this.fn = fn; this.disconnected = false; watchers.push(this); }
		observe(element, options) { this.element = element; this.options = options; }
		disconnect() { this.disconnected = true; }
	}
	const document = { getElementById: (id) => (id === 'summary-browser' && withRow ? row : id === 'browser-fold' && withFold ? fold : null) };
	return { document, row, fold, set, watchers, Observer: FakeObserver };
}

test('a browser that runs the game leaves the checks shut, and one that cannot has them open', () => {
	const good = fakePage({ classes: ['good'] });
	browserFold(good.document, good.Observer);
	assert.equal(good.fold.open, false);
	const bad = fakePage({ classes: ['bad'] });
	browserFold(bad.document, bad.Observer);
	assert.equal(bad.fold.open, true);
});

test('the checks open when the launcher says the browser cannot run the game, and are not shut again by the page', () => {
	const page = fakePage({ classes: ['good'] });
	browserFold(page.document, page.Observer);
	assert.equal(page.watchers.length, 1);
	assert.deepEqual(page.watchers[0].options, { attributes: true, attributeFilter: ['class'] });
	assert.equal(page.watchers[0].element, page.row);
	page.set.delete('good');
	page.set.add('bad');
	page.watchers[0].fn();
	assert.equal(page.fold.open, true);
	page.fold.open = false;                           // (the player shut them: the page leaves them as they are until the state changes again)
	page.watchers[0].fn();
	assert.equal(page.fold.open, true, 'it looks again at each change of the class, as the launcher writes it');
});

test('the checks the player opened are not shut when the browser turns out to run the game', () => {
	const page = fakePage({ classes: ['bad'], open: true });
	browserFold(page.document, page.Observer);
	page.set.delete('bad');
	page.set.add('good');
	page.watchers[0].fn();
	assert.equal(page.fold.open, true);
});

test('stop ends the watching, and a page without the row or the fold is left as it is', () => {
	const page = fakePage();
	const fold = browserFold(page.document, page.Observer);
	fold.stop();
	assert.equal(page.watchers[0].disconnected, true);
	assert.equal(browserFold(fakePage({ withRow: false }).document), null);
	assert.equal(browserFold(fakePage({ withFold: false }).document), null);
});
