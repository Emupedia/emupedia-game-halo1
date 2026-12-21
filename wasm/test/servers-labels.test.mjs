// The buttons of the Servers list say Join server, not what OpenCE's servers.js writes on them (wasm/web/servers-labels.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { serverLabels } from '../web/servers-labels.js';

/** The list and its buttons, and an observer that the test calls: OpenCE's servers.js draws the list again with replaceChildren, and the observer says so. */
function fakePage(texts = ['Play here', 'Play here']) {
	const buttons = texts.map((text) => ({ textContent: text }));
	const list = { buttons, querySelectorAll: (selector) => (selector === 'button' ? list.buttons : []) };
	const watchers = [];
	class FakeObserver {
		constructor(fn) { this.fn = fn; this.disconnected = false; watchers.push(this); }
		observe(element, options) { this.element = element; this.options = options; }
		disconnect() { this.disconnected = true; }
	}
	const document = { getElementById: (id) => (id === 'servers-list' ? list : null) };
	return { document, list, watchers, Observer: FakeObserver };
}

test('the buttons that are in the list when the page starts say Join server', () => {
	const page = fakePage();
	serverLabels(page.document, page.Observer);
	assert.deepEqual(page.list.buttons.map((button) => button.textContent), ['Join server', 'Join server']);
});

test('a list that servers.js draws again has Join server on its new buttons', () => {
	const page = fakePage([]);
	serverLabels(page.document, page.Observer);
	assert.equal(page.watchers.length, 1);
	assert.equal(page.watchers[0].element, page.list);
	assert.deepEqual(page.watchers[0].options, { childList: true });
	page.list.buttons = [{ textContent: 'Play here' }, { textContent: 'Play here' }, { textContent: 'Play here' }];
	page.watchers[0].fn();
	assert.deepEqual(page.list.buttons.map((button) => button.textContent), ['Join server', 'Join server', 'Join server']);
});

test('only the words OpenCE writes are replaced: any other button is left as it is', () => {
	const page = fakePage(['Play here', 'Refresh', 'Starting…']);
	serverLabels(page.document, page.Observer);
	assert.deepEqual(page.list.buttons.map((button) => button.textContent), ['Join server', 'Refresh', 'Starting…']);
});

test('stop ends the watching, and a page with no list is left as it is', () => {
	const page = fakePage();
	serverLabels(page.document, page.Observer).stop();
	assert.equal(page.watchers[0].disconnected, true);
	assert.equal(serverLabels({ getElementById: () => null }), null);
});
