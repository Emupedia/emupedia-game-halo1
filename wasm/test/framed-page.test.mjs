// A launcher that another page holds in a frame says why the game cannot start there, and offers a tab of its own (wasm/web/framed-page.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { framedPage } from '../web/framed-page.js';

const THREADS = 'Threads (cross-origin isolation)';
const MEMORY = 'Memory for the game (2.1 GB)';
const RELOAD = 'reload the page; a private window may not allow it';
const MEMORY_WORDS = 'this browser could not give the game that much: a 64-bit browser on a computer has it';
const LOCKS_WORDS = 'use a current desktop Chrome, Edge or Firefox';
const NOTE = 'This browser cannot run the game: see This browser, above.';
const ADDRESS = 'https://emupedia.net/emupedia-game-halo1/?map=bloodgulch';

/** A row of the checks as OpenCE's app.js writes it: the label, then a span with the detail (none for a row that has nothing to add). */
function row(state, label, detail) {
	const span = detail === undefined ? null : { textContent: ` ${detail}` };
	return { className: state, firstChild: { nodeValue: label }, querySelector: (selector) => (selector === '.detail' ? span : null), span };
}

/**
 * The page as the module reads it: the checks, the line of This browser, the note under the rows, and the note and link that are for a frame.  `framed` and `isolated` are what the window says.
 * app.js writes the rows again by taking them out and putting new ones in: `redraw`.
 */
function fakePage({ framed = true, isolated = false, rows = [], summary = 'Cannot run the game', note = NOTE } = {}) {
	const elements = {
		checks: { rows, querySelectorAll: (selector) => (selector === 'li' ? elements.checks.rows : []) },
		'summary-browser-value': { textContent: summary },
		'play-note': { textContent: note },
		'frame-note': { hidden: true },
		'frame-link': { href: '', target: '', rel: '' },
	};
	const watchers = [];
	class FakeObserver {
		constructor(fn) { this.fn = fn; this.disconnected = false; watchers.push(this); }
		observe(element, options) { (this.seen ??= []).push([element, options]); }
		disconnect() { this.disconnected = true; }
	}
	const window = { crossOriginIsolated: isolated, location: { href: ADDRESS } };
	window.top = framed ? {} : window;
	const document = { getElementById: (id) => elements[id] ?? null, defaultView: window };
	const changed = () => { for (const watcher of watchers) watcher.fn(); };
	return { document, window, elements, watchers, Observer: FakeObserver, changed, redraw(next) { elements.checks.rows = next; changed(); } };
}

const start = (page) => framedPage(page.document, page.Observer, page.window);

test('a page that is not in a frame is left as it is', () => {
	const page = fakePage({ framed: false, rows: [row('bad', THREADS, RELOAD)] });
	assert.equal(start(page), null);
	assert.equal(page.elements['frame-note'].hidden, true);
	assert.equal(page.elements.checks.rows[0].span.textContent, ` ${RELOAD}`, 'reload is the right advice for a page that nothing frames');
	assert.equal(page.elements['summary-browser-value'].textContent, 'Cannot run the game');
});

test('a page in a frame of an isolated page is left as it is: it has its threads', () => {
	const page = fakePage({ framed: true, isolated: true });
	assert.equal(start(page), null);
	assert.equal(page.elements['frame-note'].hidden, true);
});

test('a page in a frame of one that is not isolated says so and offers a tab of its own, at its own address', () => {
	const page = fakePage();
	assert.notEqual(start(page), null);
	assert.equal(page.elements['frame-note'].hidden, false);
	const link = page.elements['frame-link'];
	assert.equal(link.href, ADDRESS, 'the same address, with what the address asks for');
	assert.equal(link.target, '_blank');
	assert.equal(link.rel, 'noopener', 'a tab of its own, so that the page that frames it cannot reach it');
});

test('the rows that blame the browser say what is wrong: the frame', () => {
	const page = fakePage({ rows: [row('good', 'A secure page (https)'), row('bad', THREADS, RELOAD), row('good', 'WebGL 2 from a worker'), row('bad', 'Safe storage between tabs (Web Locks)', LOCKS_WORDS), row('bad', MEMORY, MEMORY_WORDS)] });
	start(page);
	const [secure, threads, webgl, locks, memory] = page.elements.checks.rows;
	assert.match(threads.span.textContent, /inside another page/);
	assert.match(threads.span.textContent, /tab of its own/);
	assert.doesNotMatch(threads.span.textContent, /reload/, 'a reload cannot give a frame its threads');
	assert.match(memory.span.textContent, /threads/, 'the memory is shared memory, which the threads bring');
	assert.doesNotMatch(memory.span.textContent, /64-bit/);
	assert.equal(locks.span.textContent, ` ${LOCKS_WORDS}`, 'a row that is not about the frame keeps the launcher\'s words');
	assert.equal(secure.span, null);
	assert.equal(webgl.span, null);
	assert.equal(page.elements['summary-browser-value'].textContent, 'Needs a tab of its own');
});

test('what app.js writes again is put right again, and what is put right is not touched twice', () => {
	const page = fakePage({ rows: [row('bad', THREADS, RELOAD)] });
	start(page);
	const first = page.elements.checks.rows[0].span.textContent;
	page.changed();
	assert.equal(page.elements.checks.rows[0].span.textContent, first);
	page.redraw([row('bad', THREADS, RELOAD), row('bad', MEMORY, MEMORY_WORDS)]);
	assert.match(page.elements.checks.rows[0].span.textContent, /inside another page/);
	assert.match(page.elements.checks.rows[1].span.textContent, /threads/);
	page.elements['summary-browser-value'].textContent = 'Runs the game';
	page.changed();
	assert.equal(page.elements['summary-browser-value'].textContent, 'Runs the game', 'the launcher\'s other line is its own');
});

test('the note under the rows no longer blames the browser, and what is added to it stays', () => {
	const page = fakePage();
	start(page);
	assert.equal(page.elements['play-note'].textContent, '');
	page.elements['play-note'].textContent = `${NOTE} Play then joins the server you chose.`;
	page.changed();
	assert.equal(page.elements['play-note'].textContent, 'Play then joins the server you chose.');
	page.elements['play-note'].textContent = `This browser cannot run the game: see This browser, below.`;
	page.changed();
	assert.equal(page.elements['play-note'].textContent, '', 'below, as the launcher writes it, is the same line');
	page.elements['play-note'].textContent = 'The game data is needed first.';
	page.changed();
	assert.equal(page.elements['play-note'].textContent, 'The game data is needed first.');
});

test('what it watches, and stop', () => {
	const page = fakePage();
	const frame = start(page);
	const watched = page.watchers.flatMap((watcher) => watcher.seen.map(([element]) => element));
	for (const id of ['checks', 'summary-browser-value', 'play-note']) assert.ok(watched.includes(page.elements[id]), `${id} is watched`);
	frame.stop();
	assert.ok(page.watchers.every((watcher) => watcher.disconnected));
});

test('a page without the elements of the launcher is left as it is', () => {
	const page = fakePage();
	assert.equal(framedPage({ getElementById: () => null, defaultView: page.window }, page.Observer, page.window), null);
});

// ---------- a page that runs the game without threads (coi-zero.js)

/** A row as app.js writes a check that passed: a label and no detail; the page may append one. */
function goodRow(label) {
	const item = { className: 'good', firstChild: { nodeValue: label }, span: null };
	item.querySelector = (selector) => (selector === '.detail' ? item.span : null);
	item.append = (span) => { item.span = span; };
	return item;
}

function noThreadsPage({ reason, framed = true, rows = [goodRow('A secure page (https)'), goodRow(THREADS), goodRow(MEMORY)] } = {}) {
	const page = fakePage({ framed, isolated: true, rows });
	page.window.haloNoThreads = true;
	page.window.haloNoThreadsReason = reason;
	page.document.createElement = () => ({ className: '', textContent: '' });
	return page;
}

test('a page that runs the game without threads says so in the row of the threads, and offers no tab: the game starts there', () => {
	const page = noThreadsPage({ reason: 'unavailable' });
	assert.notEqual(start(page), null);
	const [secure, threads, memory] = page.elements.checks.rows;
	assert.equal(threads.span.className, 'detail');
	assert.match(threads.span.textContent, /cannot have threads, so the game runs without them, which is slower/);
	assert.match(threads.span.textContent, /a tab of its own has them/, 'in a frame, where a tab is a way to have them');
	assert.equal(secure.span, null);
	assert.equal(memory.span, null);
	assert.equal(page.elements['frame-note'].hidden, true);
	assert.equal(page.elements['summary-browser-value'].textContent, 'Cannot run the game', 'the launcher\'s own line is left');
});

test('the words of a page that asked for no threads say that it asked, and offer no tab', () => {
	const page = noThreadsPage({ reason: 'asked' });
	start(page);
	assert.match(page.elements.checks.rows[1].span.textContent, /as the address asks \(\?coi=0\)/);
	assert.doesNotMatch(page.elements.checks.rows[1].span.textContent, /tab of its own/);
	const alone = noThreadsPage({ reason: 'unavailable', framed: false });
	start(alone);
	assert.doesNotMatch(alone.elements.checks.rows[1].span.textContent, /tab of its own/, 'a page that nothing frames is a tab of its own');
});

test('the row that app.js writes again is said again, once', () => {
	const page = noThreadsPage({ reason: 'asked' });
	start(page);
	page.changed();
	assert.equal(page.elements.checks.rows[1].span.textContent.match(/without threads/g).length, 1);
	page.redraw([goodRow(THREADS)]);
	assert.match(page.elements.checks.rows[0].span.textContent, /without threads/);
});
