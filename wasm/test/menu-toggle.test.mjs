// The button in the masthead that opens the launcher's menu in a narrow window (wasm/web/menu-toggle.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { WIDE, menuToggle } from '../web/menu-toggle.js';

/** A page of fakes: the launcher, the button, the backdrop and the menu with three links (two of the screens and the link to Discord), and the document and window that listen. */
function fakePage({ width = 390 } = {}) {
	const element = (name) => {
		const classes = new Set(), attributes = {};
		return { name, listeners: {}, focused: 0, attributes, addEventListener(type, fn) { this.listeners[type] = fn; }, setAttribute(key, value) { attributes[key] = String(value); }, getAttribute(key) { return attributes[key] ?? null; }, focus() { this.focused += 1; },
			classList: { toggle: (token, on) => (on ? classes.add(token) : classes.delete(token)), contains: (token) => classes.has(token) } };
	};
	const launcher = element('launcher'), button = element('button'), backdrop = element('backdrop'), menu = element('menu');
	const links = [element('play'), element('multiplayer'), element('discord')];
	menu.querySelectorAll = () => links;
	const document = {
		listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; },
		getElementById: (id) => ({ launcher, 'menu-toggle': button, 'menu-backdrop': backdrop })[id] ?? null,
		querySelector: (selector) => (selector === '#launcher .menu' ? menu : null),
	};
	const window = { innerWidth: width, listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
	return { document, window, launcher, button, backdrop, menu, links, open: () => launcher.classList.contains('menu-open') };
}

const started = (options) => { const page = fakePage(options); const toggle = menuToggle(page.document, page.window); return { page, toggle }; };

test('the menu is shut at the start, and the button says what it does: Open the menu', () => {
	const { page } = started();
	assert.equal(page.open(), false);
	assert.equal(page.button.getAttribute('aria-expanded'), 'false');
	assert.equal(page.button.getAttribute('aria-label'), 'Open the menu');
});

test('the button opens the menu and shuts it again: the launcher says which, and so does the button', () => {
	const { page } = started();
	page.button.listeners.click();
	assert.equal(page.open(), true);
	assert.equal(page.button.getAttribute('aria-expanded'), 'true');
	assert.equal(page.button.getAttribute('aria-label'), 'Close the menu');
	page.button.listeners.click();
	assert.equal(page.open(), false);
	assert.equal(page.button.getAttribute('aria-expanded'), 'false');
	assert.equal(page.button.getAttribute('aria-label'), 'Open the menu');
});

test('a click on any link of the menu shuts it (the browser goes to the screen that it names)', () => {
	const { page } = started();
	assert.equal(page.links.length, 3);
	for (const link of page.links) {
		page.button.listeners.click();
		assert.equal(page.open(), true);
		link.listeners.click();
		assert.equal(page.open(), false, link.name);
	}
});

test('a click on the dimmed page shuts it', () => {
	const { page } = started();
	page.button.listeners.click();
	page.backdrop.listeners.click();
	assert.equal(page.open(), false);
});

test('Escape shuts it and gives the keyboard back to the button; with the menu shut it does nothing', () => {
	const { page } = started();
	page.document.listeners.keydown({ key: 'Escape' });
	assert.equal(page.button.focused, 0, 'a shut menu does not take the keyboard');
	page.button.listeners.click();
	page.document.listeners.keydown({ key: 'a' });
	assert.equal(page.open(), true, 'another key does not');
	page.document.listeners.keydown({ key: 'Escape' });
	assert.equal(page.open(), false);
	assert.equal(page.button.focused, 1);
	assert.equal(page.button.getAttribute('aria-expanded'), 'false');
});

test('a window that is made wide shuts it: the menu is a column beside the screens there, and the button is gone, so it would be open again when the window is narrow', () => {
	assert.equal(WIDE, 939, 'the width at which the menu is a column (style.css)');
	const { page } = started();
	page.button.listeners.click();
	page.window.innerWidth = 700;
	page.window.listeners.resize();
	assert.equal(page.open(), true, 'a window that is still narrow keeps it');
	page.window.innerWidth = WIDE;
	page.window.listeners.resize();
	assert.equal(page.open(), false);
	assert.equal(page.button.getAttribute('aria-expanded'), 'false');
});

test('a page without the button or the menu is left as it is', () => {
	const page = fakePage();
	page.document.getElementById = () => null;
	assert.equal(menuToggle(page.document, page.window), null);
	const bare = fakePage();
	bare.document.querySelector = () => null;
	assert.equal(menuToggle(bare.document, bare.window), null);
});

test('close shuts it from outside: what starts the game does, with the launcher hidden', () => {
	const { page, toggle } = started();
	page.button.listeners.click();
	toggle.close();
	assert.equal(page.open(), false);
});
