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

// ---- the reason that a server cannot be joined: OpenCE's servers.js puts "Server network version N. Check in the game's server browser." on the button, which does not say that the versions differ

/** A button as servers.js makes it: its words, its title (what it says when it cannot join) and whether it is disabled. */
const disabled = (title) => ({ textContent: 'Play here', title, disabled: true });

test('a server of another network version says so in the title of its button: that this site supports only its own version, that the server runs another, and that this is why the button does not work', () => {
	const page = fakePage([]);
	page.list.buttons = [disabled('Server network version 41. Check in the game\'s server browser.')];
	serverLabels(page.document, page.Observer, { versions: () => ({ current: 46, minimum: 46 }) });
	assert.equal(page.list.buttons[0].title, 'Network version mismatch: this server runs version 41, and this site supports version 46 only. They cannot connect, which is why Join server is unavailable.');
});

test('a site that supports a span of versions names the span, and a server above it is a mismatch too', () => {
	const page = fakePage([]);
	page.list.buttons = [disabled('Server network version 41. Check in the game\'s server browser.'), disabled('Server network version 51. Check in the game\'s server browser.')];
	serverLabels(page.document, page.Observer, { versions: () => ({ current: 46, minimum: 44 }) });
	assert.match(page.list.buttons[0].title, /this server runs version 41, and this site supports versions 44 to 46\./);
	assert.match(page.list.buttons[1].title, /this server runs version 51, and this site supports versions 44 to 46\./);
});

test('the other reasons are left as OpenCE writes them, and so is a mismatch while the page does not know its own version', () => {
	const page = fakePage([]);
	page.list.buttons = [disabled('Full'), disabled('A password: join it from the game\'s server browser'), disabled('Unknown network version. Check in the game\'s server browser.'),
		{ textContent: 'Play here', title: 'Start the game and join this server', disabled: false }];
	const labels = serverLabels(page.document, page.Observer, { versions: () => null });
	assert.deepEqual(page.list.buttons.map((button) => button.title), ['Full', 'A password: join it from the game\'s server browser', 'Unknown network version. Check in the game\'s server browser.', 'Start the game and join this server']);
	page.list.buttons = [disabled('Server network version 41. Check in the game\'s server browser.')];
	labels.update();
	assert.match(page.list.buttons[0].title, /^Server network version 41\./, 'not known yet: left as it is');
});

test('a list that is drawn again, or a version that becomes known afterwards, is said in the same words', () => {
	let versions = null;
	const page = fakePage([]);
	page.list.buttons = [disabled('Server network version 41. Check in the game\'s server browser.')];
	const labels = serverLabels(page.document, page.Observer, { versions: () => versions });
	versions = { current: 46, minimum: 46 };
	labels.update();
	assert.match(page.list.buttons[0].title, /^Network version mismatch: /);
	page.list.buttons = [disabled('Server network version 40. Check in the game\'s server browser.')];
	page.watchers[0].fn();
	assert.match(page.list.buttons[0].title, /^Network version mismatch: this server runs version 40,/);
});
