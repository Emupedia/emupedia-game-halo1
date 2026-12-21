// Which item of the launcher's menu is the current one as the page scrolls (wasm/web/menu-spy.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BELOW_MASTHEAD, currentScreen, menuSpy } from '../web/menu-spy.js';

const screens = (...tops) => tops.map((top, at) => ({ id: `s${at + 1}`, top }));

test('at the top of the page the first screen is the current one, whatever the others\' places', () => {
	assert.equal(currentScreen(screens(120, 700, 1400)), 's1');
	assert.equal(currentScreen(screens(300, 700, 1400)), 's1');
});

test('a screen whose title has been scrolled up to the line, or past it, is the current one, the last such', () => {
	assert.equal(currentScreen(screens(-500, 100, 800)), 's2');
	assert.equal(currentScreen(screens(-1500, -600, 120)), 's3');
	assert.equal(currentScreen(screens(-1500, -600, 160)), 's3');
	assert.equal(currentScreen(screens(-1500, -600, 161)), 's2');
});

test('at the very end of the page the last screen is the current one, though it is too short to reach the line', () => {
	assert.equal(currentScreen(screens(-2000, -900, 400), { atBottom: true }), 's3');
	assert.equal(currentScreen(screens(-2000, -900, 400), { atBottom: false }), 's2');
});

test('no screens: nothing is current', () => {
	assert.equal(currentScreen([]), null);
	assert.equal(currentScreen([], { atBottom: true }), null);
});

// ---- the wiring, on a page of fakes

function fakePage({ screenTops, scrollY = 0, innerHeight = 800, scrollHeight = 5000, masthead = null, itemTops = screenTops.map((top, at) => 200 + 62 * at) }) {
	const classes = new Map();
	const gaps = {};
	const links = screenTops.map((top, at) => {
		const id = `s${at + 1}-panel`;
		const set = new Set(at === 0 ? ['menu-current'] : []);
		classes.set(id, set);
		return { id, getAttribute: () => `#${id}`, classList: { toggle: (name, on) => (on ? set.add(name) : set.delete(name)), contains: (name) => set.has(name) }, getBoundingClientRect: () => ({ top: itemTops[at], bottom: itemTops[at] + 56 }), listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
	});
	// (a screen, with the style that the page puts the item's place on)
	const sections = Object.fromEntries(links.map((link, at) => [link.id, {
		id: link.id, getBoundingClientRect: () => ({ top: screenTops[at] }),
		style: { setProperty: (name, value) => { (gaps[link.id] ??= {})[name] = value; }, removeProperty: (name) => { if (gaps[link.id]) delete gaps[link.id][name]; } },
	}]));
	const listeners = {};
	const frames = [], timers = [];
	const window = {
		scrollY, innerHeight, addEventListener: (type, fn) => { listeners[type] = fn; }, requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
		setTimeout: (fn) => { timers.push(fn); return timers.length; },
	};
	const properties = {};
	const launcher = { hidden: false, style: { setProperty: (name, value) => { properties[name] = value; } } };
	// (the masthead, when the page has one: a box of the height it is given, at the top of the window)
	const header = masthead === null ? null : { getBoundingClientRect: () => ({ top: 0, bottom: masthead.height, height: masthead.height }) };
	const menu = { querySelectorAll: () => links };
	const document = {
		querySelector: (selector) => (/masthead/.test(selector) ? header : menu),
		getElementById: (id) => (id === 'launcher' ? launcher : sections[id] ?? null),
		documentElement: { scrollHeight },
	};
	const current = () => [...classes].filter(([, set]) => set.has('menu-current')).map(([id]) => id);
	const frame = () => { while (frames.length) frames.shift()(); };
	const runTimers = () => { while (timers.length) timers.shift()(); frame(); };
	return { document, window, links, listeners, launcher, properties, gaps, current, frame, runTimers, setTops(tops) { tops.forEach((top, at) => { screenTops[at] = top; }); } };
}

test('the menu is set once the page is up, and follows the scroll, a frame after each scroll event', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops });
	menuSpy(page.document, page.window);
	assert.deepEqual(page.current(), ['s2-panel']);
	page.setTops([-2000, -1200, -500, 100]);
	page.listeners.scroll();
	page.listeners.scroll();
	assert.deepEqual(page.current(), ['s2-panel'], 'not before the frame');
	page.frame();
	assert.deepEqual(page.current(), ['s4-panel']);
});

test('a click on an item makes it current at once and the scroll that follows it does not take it away; later the scroll rules again', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops });
	menuSpy(page.document, page.window);
	page.links[3].listeners.click();
	assert.deepEqual(page.current(), ['s4-panel']);
	page.setTops([-1500, -700, -100, 400]);       // (a short screen at the end of the page that does not reach the line)
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.current(), ['s4-panel'], 'pinned while the browser scrolls there');
	page.runTimers();
	assert.deepEqual(page.current(), ['s3-panel'], 'the scroll rules again once the browser has scrolled');
});

test('with the launcher hidden (the game is on) nothing is changed', () => {
	const page = fakePage({ screenTops: [-900, -100, 600] });
	menuSpy(page.document, page.window);
	page.launcher.hidden = true;
	page.setTops([100, 800, 1500]);
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.current(), ['s2-panel']);
});

test('the line is under the masthead, which stays at the top: a screen counts as reached once its title is just below it, and the page says how tall the masthead is', () => {
	// (the line is 24 px below the masthead's bottom: the same screen, at 240, is reached under a masthead of 250 and not yet under one of 142)
	const tall = fakePage({ screenTops: [-300, 240, 900], masthead: { height: 250 } });
	menuSpy(tall.document, tall.window);
	assert.deepEqual(tall.current(), ['s2-panel'], 'a screen at 240 is just under a masthead of 250 and 24 below its line');
	assert.equal(tall.properties['--masthead-h'], '250px');
	const short = fakePage({ screenTops: [-300, 240, 900], masthead: { height: 142 } });
	menuSpy(short.document, short.window);
	assert.deepEqual(short.current(), ['s1-panel'], 'the same screen is not yet reached with a masthead of 142: its line is at 166');
	assert.equal(short.properties['--masthead-h'], '142px');
});

test('the height of the masthead is measured again when the window changes size, and when the masthead itself does', () => {
	const page = fakePage({ screenTops: [0, 700], masthead: { height: 140 } });
	let observed = null;
	page.window.ResizeObserver = class { constructor(fn) { this.fn = fn; observed = this; } observe(element) { this.element = element; } };
	menuSpy(page.document, page.window);
	assert.equal(page.properties['--masthead-h'], '140px');
	assert.ok(observed && observed.element, 'the masthead is watched');
	const header = page.document.querySelector('#launcher .masthead');
	header.getBoundingClientRect = () => ({ top: 0, bottom: 96, height: 96 });
	observed.fn();
	assert.equal(page.properties['--masthead-h'], '96px');
	header.getBoundingClientRect = () => ({ top: 0, bottom: 120.2, height: 120.2 });
	page.listeners.resize();
	page.frame();
	assert.equal(page.properties['--masthead-h'], '121px', 'rounded up');
});

test('the chosen item opens the left edge of its screen: the screen is told where the item is in the window, and the other screens are not', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops, itemTops: [200, 262, 324, 386] });
	menuSpy(page.document, page.window);
	// (the current screen is the second: its top is above the line; the item is 262 down the window, where its edge is open: the opening is in the window's own places, as the item is, so that it
	// does not move against the item while the page scrolls)
	assert.deepEqual(page.gaps['s2-panel'], { '--gap-top': '262px', '--gap-bottom': '318px' });
	assert.deepEqual(page.gaps['s1-panel'] ?? {}, {});
	assert.deepEqual(page.gaps['s3-panel'] ?? {}, {});
	// (the page scrolls: the screen moves and the item stays, so the opening stays; and when another screen is the current one the first has none)
	page.setTops([-2000, -1200, -500, 100]);
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.gaps['s2-panel'], {}, 'the screen that is not the current one has no opening');
	assert.deepEqual(page.gaps['s4-panel'], { '--gap-top': '386px', '--gap-bottom': '442px' });
	page.setTops([-2000, -1200, -500, 150]);
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.gaps['s4-panel'], { '--gap-top': '386px', '--gap-bottom': '442px' }, 'the same while the screen moves');
});

test('a click on an item opens its screen at once, as the item makes itself the current one', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops, itemTops: [200, 262, 324, 386] });
	menuSpy(page.document, page.window);
	page.links[3].listeners.click();
	assert.deepEqual(page.gaps['s4-panel'], { '--gap-top': '386px', '--gap-bottom': '442px' });
	assert.deepEqual(page.gaps['s2-panel'], {}, 'and the one that was current has none');
});

test('the line is as far under the masthead as the screens stop when a link takes the reader to one: under the top of the menu, which is 40 px lower', () => {
	assert.ok(BELOW_MASTHEAD >= 40, 'a screen that a link has taken to the top of the menu counts as reached');
});

test('a page with no menu is left as it is', () => {
	const page = fakePage({ screenTops: [0] });
	page.document.querySelector = () => null;
	assert.equal(menuSpy(page.document, page.window), null);
});
