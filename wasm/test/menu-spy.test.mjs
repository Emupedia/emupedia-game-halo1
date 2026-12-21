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

// a screen with the places of the window that it and its item have: { id, top, bottom, itemTop, itemBottom }, the item being 56 tall as the items of the menu are
const beside = (id, top, bottom, itemTop) => ({ id, top, bottom, itemTop, itemBottom: itemTop + 56 });

test('the current screen is one that is beside the whole of its own item, so that the item joins it: an item is never chosen while it is between two screens', () => {
	// (Custom maps ends at 237 and its item is at 261 to 317, in the gap before Mods, which begins at 275 and has its item at 323 to 379: the item of Mods is the one that joins a screen)
	assert.equal(currentScreen([beside('play', -900, 100, 181), beside('maps', -300, 237, 261), beside('mods', 275, 600, 323)]), 'mods');
	// (while Custom maps still holds the whole of its item it is the current one, though Mods is on its way)
	assert.equal(currentScreen([beside('play', -900, 100, 181), beside('maps', -300, 330, 261), beside('mods', 336, 700, 323)]), 'maps');
	// (both hold their items: the one that is leaving keeps the item until it does not reach it, as when a link has taken a screen to the top of the menu: it ends at the top of the next screen's item less the gap, and the next screen's own item is at its top too)
	assert.equal(currentScreen([beside('maps', -300, 330, 261), beside('mods', 310, 700, 323)]), 'maps');
	// (the first screen at the top of the page, with the others far below)
	assert.equal(currentScreen([beside('play', 181, 700, 181), beside('multi', 736, 1500, 243)]), 'play');
});

test('an item that is half in a screen is not beside it: the screen must hold the whole of the item, with a pixel to spare for rounding', () => {
	// (an item of 432 to 488 whose screen begins at 459, with the screen before it ending at 420: the item is half in the gap between them, as it was when the screens were 36 apart)
	const maps = beside('maps', -300, 420, 370), mods = beside('mods', 459, 900, 432);
	assert.equal(currentScreen([maps, mods], { line: 160 }), 'maps', 'by the line, not by an item that is half in the screen: neither screen holds its item');
	// (a pixel over: the rounding of the browser)
	assert.equal(currentScreen([beside('maps', -300, 420, 370), beside('mods', 432.6, 900, 432)]), 'mods');
	assert.equal(currentScreen([beside('maps', -300, 420, 370), beside('mods', 434, 900, 432)], { line: 160 }), 'maps', 'two pixels over is a screen that does not hold its item');
});

// The screens of the launcher as the page lays them out, for a window of `height`: the menu's items (56 tall, 8 apart) stand at 184 and the screens begin there, `gap` apart; `scroll` is how far the page has
// been scrolled.  Heights are those that the real page has (Play, Multiplayer, Game data, Custom maps, Mods, About), the last of them as short as About is.
const HEIGHTS = [398, 4533, 1153, 626, 310, 352];
const ITEM = 56, ITEM_GAP = 8, MENU_TOP = 184;
function laid({ gap, heights = HEIGHTS, scroll }) {
	let top = MENU_TOP - scroll;
	return heights.map((height, at) => {
		const screen = { id: `s${at + 1}`, top, bottom: top + height, itemTop: MENU_TOP + at * (ITEM + ITEM_GAP), itemBottom: MENU_TOP + at * (ITEM + ITEM_GAP) + ITEM };
		top += height + gap;
		return screen;
	});
}
const holds = (screen, slack = 1) => screen.top <= screen.itemTop + slack && screen.bottom >= screen.itemBottom - slack;
/** Walks the page a pixel at a time: the scroll positions at which the screen that is current does not hold its own item, and the screens that are current at some place of the page. */
function walk({ gap, heights, window = 851, bottom = 64, after = 0 }) {
	const total = MENU_TOP + heights.reduce((sum, height) => sum + height, 0) + gap * (heights.length - 1) + after + bottom;
	const max = total - window, bad = [], reached = new Set();
	for (let scroll = 0; scroll <= max; scroll += 1) {
		const screens = laid({ gap, heights, scroll });
		const chosen = screens.find((screen) => screen.id === currentScreen(screens, { atBottom: scroll >= max - 2 }));
		reached.add(chosen.id);
		if (!holds(chosen)) bad.push(scroll);
	}
	return { bad, reached: [...reached] };
}

test('with the gap between the screens as wide as the gap between the items, the screen that is current holds its own item at every place of the page, and every screen is current somewhere', () => {
	const { bad, reached } = walk({ gap: ITEM_GAP, heights: HEIGHTS });
	assert.deepEqual(bad, []);
	assert.deepEqual(reached, ['s1', 's2', 's3', 's4', 's5', 's6']);
});

test('with the screens further apart than the items there are places of the page where no screen holds its item, which is why the gaps are the same (style.css: --menu-gap)', () => {
	const { bad } = walk({ gap: 36, heights: HEIGHTS });
	assert.ok(bad.length >= 100, `${bad.length} places`);
});

test('in a window taller than the page needs, the last screen is never reached unless there is room below it for it to reach its item at the end of the page (style.css: the box of the last screen)', () => {
	// (About is 352 tall: with a window of 1100 the end of the page has it beginning at 684, under its item at 495: no place of the page has it beside its item)
	assert.ok(!walk({ gap: ITEM_GAP, heights: HEIGHTS, window: 1100 }).reached.includes('s6'));
	// (the box is the window less the masthead, the top of the layout, the distance from the menu's top to its last item and the layout's bottom, and 4 more, and the screen is as tall as its words, so
	// the room is the rest, below it, outside it: the top of the screen is then 4 above its item at the end of the page, where the screen before it, which ends 8 above it, does not reach its own item)
	const { bad, reached } = walk({ gap: ITEM_GAP, heights: HEIGHTS, window: 1100, after: 1100 - 144 - 40 - 320 - 64 - 352 + 4 });
	assert.deepEqual(bad, []);
	assert.ok(reached.includes('s6'));
});

test('with no screen beside its item the line decides, as it did, and the end of the page still has the last screen', () => {
	assert.equal(currentScreen([beside('a', -900, -100, 181), beside('b', 500, 900, 243)], { line: 160 }), 'a');
	assert.equal(currentScreen([beside('a', -900, -100, 181), beside('b', 500, 900, 243)], { line: 160, atBottom: true }), 'b');
});

test('a screen that holds its item wins over the end of the page: the last screen is not the current one just because the page is at its end, when another holds its item', () => {
	assert.equal(currentScreen([beside('a', -900, 300, 181), beside('b', 500, 900, 400)], { line: 160, atBottom: true }), 'a');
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

function fakePage({ screenTops, scrollY = 0, innerHeight = 800, scrollHeight = 5000, masthead = null, itemTops = screenTops.map((top, at) => 200 + 62 * at), menuTop = itemTops[0], border = null, dpr = undefined, rowLinks = [], menuHeight = 400 }) {
	const classes = new Map();
	const gaps = {}, reaches = {};
	const links = screenTops.map((top, at) => {
		const id = `s${at + 1}-panel`;
		const set = new Set(at === 0 ? ['menu-current'] : []);
		classes.set(id, set);
		return { id, getAttribute: () => `#${id}`, classList: { toggle: (name, on) => (on ? set.add(name) : set.delete(name)), contains: (name) => set.has(name) }, getBoundingClientRect: () => ({ top: itemTops[at], bottom: itemTops[at] + 56 }), listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
	});
	// (a screen, with the style that the page puts the item's place on)
	const sections = Object.fromEntries(links.map((link, at) => [link.id, {
		id: link.id, getBoundingClientRect: () => ({ top: screenTops[at], bottom: screenTops[at] + 1000 }),
		style: { setProperty: (name, value) => { if (name === '--item-reach') reaches[link.id] = value; else (gaps[link.id] ??= {})[name] = value; }, removeProperty: (name) => { if (gaps[link.id]) delete gaps[link.id][name]; } },
	}]));
	const listeners = {};
	const frames = [], timers = [];
	const window = {
		scrollY, innerHeight, devicePixelRatio: dpr, addEventListener: (type, fn) => { listeners[type] = fn; }, requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
		setTimeout: (fn) => { timers.push(fn); return timers.length; },
		// (the items' own lines: their widths, when the page is given them)
		getComputedStyle: border === null ? undefined : () => ({ borderTopWidth: `${border}px`, borderBottomWidth: `${border}px` }),
	};
	const properties = {};
	const launcher = { hidden: false, style: { setProperty: (name, value) => { properties[name] = value; } } };
	// (the masthead, when the page has one: a box of the height it is given, at the top of the window)
	const header = masthead === null ? null : { getBoundingClientRect: () => ({ top: 0, bottom: masthead.height, height: masthead.height }) };
	const rows = rowLinks.map((id) => ({ getAttribute: () => `#${id}`, listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } }));
	const scrolls = [];
	// (a menu that is a strip scrolls along: its width, and where each item is in it)
	links.forEach((link, at) => { link.offsetLeft = 16 + at * 120; link.offsetWidth = 100; });
	const menu = { querySelectorAll: () => links, getBoundingClientRect: () => ({ top: menuTop, bottom: menuTop + menuHeight }), clientWidth: 300, scrollTo: (options) => { scrolls.push(options); } };
	const document = {
		querySelector: (selector) => (/masthead/.test(selector) ? header : menu),
		getElementById: (id) => (id === 'launcher' ? launcher : sections[id] ?? null),
		documentElement: { scrollHeight },
		// (the links in the screens that go to another screen, which are rows: `rowLinks` is the ids that they go to)
		querySelectorAll: () => rows,
	};
	const current = () => [...classes].filter(([, set]) => set.has('menu-current')).map(([id]) => id);
	const frame = () => { while (frames.length) frames.shift()(); };
	const runTimers = () => { while (timers.length) timers.shift()(); frame(); };
	return { document, window, links, rows, scrolls, listeners, launcher, properties, gaps, reaches, current, frame, runTimers, setTops(tops) { tops.forEach((top, at) => { screenTops[at] = top; }); } };
}

test('the menu is set once the page is up, and follows the scroll, a frame after each scroll event', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops });
	menuSpy(page.document, page.window);
	assert.deepEqual(page.current(), ['s2-panel']);
	page.setTops([-2000, -1200, -1000, 100]);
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
	page.setTops([-1500, -700, -100, 600]);       // (a short screen at the end of the page that is still below its own item)
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.current(), ['s4-panel'], 'pinned while the browser scrolls there');
	page.runTimers();
	assert.deepEqual(page.current(), ['s3-panel'], 'the scroll rules again once the browser has scrolled');
});

test('a link in a screen to another screen (the Game data and Mods rows of Ready to play) makes that screen current at once, as an item of the menu does, and the scroll that it makes does not take that away; later the scroll rules again', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops, rowLinks: ['s3-panel', 'nowhere'] });
	menuSpy(page.document, page.window);
	assert.equal(page.rows.length, 2);
	page.rows[0].listeners.click();
	assert.deepEqual(page.current(), ['s3-panel'], 'at once');
	page.setTops([-1500, -700, -100, 600]);
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.current(), ['s3-panel'], 'pinned while the browser scrolls there');
	page.runTimers();
	assert.deepEqual(page.current(), ['s3-panel'], 'and the scroll then rules, with that screen holding its item');
	// (a link to something that is not a screen does nothing here)
	assert.equal(page.rows[1].listeners.click, undefined);
});

// ---- a menu that is a strip (a narrow window: the items are chips in a row under the masthead), not a column beside the screens

test('with the items in a row the current screen is the last whose top has passed under the strip: no item is beside any screen, and the end of the page has the last one', () => {
	// (the strip is from 56 to 112; the line is 24 under it)
	const at = (tops, options = {}) => { const page = fakePage({ screenTops: tops, itemTops: [70, 70, 70, 70], menuTop: 56, menuHeight: 56, ...options }); menuSpy(page.document, page.window); return page; };
	assert.deepEqual(at([-900, -100, 600, 1500]).current(), ['s2-panel'], 's2 has passed under the strip and s3 has not');
	assert.deepEqual(at([-900, -100, 130, 1500]).current(), ['s3-panel'], 'a screen whose top is 24 under the strip counts');
	assert.deepEqual(at([-900, -100, 137, 1500]).current(), ['s2-panel'], 'and one a pixel lower does not');
	assert.deepEqual(at([200, 800, 1500, 2200]).current(), ['s1-panel'], 'at the top of the page the first');
	assert.deepEqual(at([-5000, -3000, -2000, -300], { scrollY: 4300, scrollHeight: 5000, innerHeight: 800 }).current(), ['s4-panel'], 'at the end of the page the last');
});

test('with the items in a row no screen is told how far its item is: the item is not beside it, and the screen has its own corners', () => {
	const page = fakePage({ screenTops: [-900, -100, 600], itemTops: [70, 70, 70], menuTop: 56, menuHeight: 56 });
	menuSpy(page.document, page.window);
	assert.deepEqual(page.gaps['s2-panel'] ?? {}, {});
	assert.deepEqual(page.gaps['s1-panel'] ?? {}, {});
	// (and a column of items beside the screens is told, as it was)
	const column = fakePage({ screenTops: [-900, -100, 600], itemTops: [200, 262, 324] });
	menuSpy(column.document, column.window);
	assert.ok(column.gaps['s2-panel']['--clear-top']);
});

test('the strip scrolls along to the current item, to its middle, once for each change of the current item and never past its start', () => {
	const page = fakePage({ screenTops: [-900, -100, 600, 1500], itemTops: [70, 70, 70, 70], menuTop: 56, menuHeight: 56 });
	menuSpy(page.document, page.window);
	// (the second of four: 136 from the start of the strip, 100 wide, in a strip 300 wide: its middle is 150 in, so the strip goes to 136 - 100 = 36)
	assert.deepEqual(page.scrolls, [{ left: 36, behavior: 'smooth' }]);
	page.listeners.scroll(); page.frame();
	assert.equal(page.scrolls.length, 1, 'not again while the item is the same');
	page.setTops([-2000, -1200, -500, 100]);
	page.listeners.scroll(); page.frame();
	assert.deepEqual(page.scrolls.at(-1), { left: 276, behavior: 'smooth' });
	page.setTops([100, 800, 1500, 2200]);
	page.listeners.scroll(); page.frame();
	assert.deepEqual(page.scrolls.at(-1), { left: 0, behavior: 'smooth' }, 'the first item is at the start of the strip: not before it');
	// (a column does not scroll along)
	const column = fakePage({ screenTops: [-900, -100, 600], itemTops: [200, 262, 324] });
	menuSpy(column.document, column.window);
	assert.deepEqual(column.scrolls, []);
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
	const tall = fakePage({ screenTops: [-300, 240, 900], masthead: { height: 250 }, itemTops: [-5000, -4940, -4880] });      // (no item is beside its screen: the line decides)
	menuSpy(tall.document, tall.window);
	assert.deepEqual(tall.current(), ['s2-panel'], 'a screen at 240 is just under a masthead of 250 and 24 below its line');
	assert.equal(tall.properties['--masthead-h'], '250px');
	const short = fakePage({ screenTops: [-300, 240, 900], masthead: { height: 142 }, itemTops: [-5000, -4940, -4880] });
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

test('the current screen is told how far its item is from its ends, and the other screens are not told anything: the item draws its own connection to the edge (style.css), and the screen only rounds its corners to fit it', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops, itemTops: [200, 262, 324, 386] });
	menuSpy(page.document, page.window);
	// (the current screen is the second: -100 to 900, its item at 262 to 318)
	assert.deepEqual(page.gaps['s2-panel'], { '--clear-top': '362px', '--clear-bottom': '582px' });
	assert.deepEqual(page.gaps['s1-panel'] ?? {}, {});
	assert.deepEqual(page.gaps['s3-panel'] ?? {}, {});
	// (the page scrolls: the screen moves and the item stays, so how far the item is from the ends changes; and when another screen is the current one the first is told nothing)
	page.setTops([-2000, -1200, -1000, 100]);
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.gaps['s2-panel'], {}, 'the screen that is not the current one');
	assert.deepEqual(page.gaps['s4-panel'], { '--clear-top': '286px', '--clear-bottom': '658px' });
	page.setTops([-2000, -1200, -1000, 150]);
	page.listeners.scroll();
	page.frame();
	assert.deepEqual(page.gaps['s4-panel'], { '--clear-top': '236px', '--clear-bottom': '708px' });
});

test('a click on an item tells its screen at once, as the item makes itself the current one', () => {
	const tops = [-900, -100, 600, 1500];
	const page = fakePage({ screenTops: tops, itemTops: [200, 262, 324, 386] });
	menuSpy(page.document, page.window);
	page.links[3].listeners.click();
	// (the screen is far below its item, which a click is about to scroll to: the item is not beside it, so it has its corners as any screen has, and is told nothing of the distances)
	assert.deepEqual(page.gaps['s4-panel'] ?? {}, {});
	assert.deepEqual(page.gaps['s2-panel'], {}, 'and the one that was current is told nothing');
});

test('the distances are told only while the item is beside the screen: with the item above the screen (a menu that is above the screens, in a narrow window) or below it, the screen has the corners that any screen has', () => {
	// (the item at 200 to 256, the screen from 300: the item is 100 above its top)
	const above = fakePage({ screenTops: [300, 1500], itemTops: [200, 262] });
	menuSpy(above.document, above.window);
	assert.deepEqual(above.gaps['s1-panel'] ?? {}, {}, 'above the screen');
	// (the screen from -1100 to -100: the item at 200 is under the end of it)
	const below = fakePage({ screenTops: [-1100, 1500], itemTops: [200, 262] });
	menuSpy(below.document, below.window);
	assert.deepEqual(below.gaps['s1-panel'] ?? {}, {}, 'below the screen');
	// (a pixel outside either end, which the browser's rounding makes of an item that is flush with the screen, is still beside it)
	const flush = fakePage({ screenTops: [200.6, 1500], itemTops: [200, 262] });
	menuSpy(flush.document, flush.window);
	assert.deepEqual(flush.gaps['s1-panel'], { '--clear-top': '-1px', '--clear-bottom': '945px' }, 'flush, to a pixel');
});

test('every screen is told how far the bottom of its own item is below the top of the menu, which it must be tall enough for: the screen that a link has taken to the top of the menu holds its item only if it is that tall', () => {
	// (the menu at 200, its items 62 apart and 56 tall: the item of the second screen ends at 262 + 56 = 318, which is 118 below the menu; the others as far as theirs)
	const page = fakePage({ screenTops: [0, 700, 1500], itemTops: [200, 262, 324], menuTop: 200 });
	menuSpy(page.document, page.window);
	assert.deepEqual(page.reaches, { 's1-panel': '56px', 's2-panel': '118px', 's3-panel': '180px' });
	// (and again when the items move against the menu, say at another window size)
	const again = fakePage({ screenTops: [0, 700], itemTops: [10, 80.4], menuTop: 10 });
	menuSpy(again.document, again.window);
	assert.deepEqual(again.reaches, { 's1-panel': '56px', 's2-panel': '127px' }, 'rounded up, so that the screen is a little taller than it needs, not shorter');
});

test('the page says how far the last item is below the top of the menu, which the height of the last screen needs (style.css), whatever the places of the menu', () => {
	const page = fakePage({ screenTops: [0, 700, 1500], itemTops: [200, 262.6, 325.2] });
	menuSpy(page.document, page.window);
	assert.equal(page.properties['--menu-last-top'], '125px', 'rounded down, so that the screen is a little taller, not shorter, than it needs to be');
	const again = fakePage({ screenTops: [0, 700, 1500], itemTops: [40, 92, 144], menuTop: 40 });
	menuSpy(again.document, again.window);
	assert.equal(again.properties['--menu-last-top'], '104px');
});

test('the page says how far the item is from the top and the bottom of its screen, which the rounded left corners of the screen use: a corner is no rounder than the edge above (or below) the item is long', () => {
	const page = fakePage({ screenTops: [-100, 600], itemTops: [200, 262] });
	menuSpy(page.document, page.window);
	// (the first screen is current: -100 to 900, its item at 200 to 256)
	assert.equal(page.gaps['s1-panel']['--clear-top'], '300px');
	assert.equal(page.gaps['s1-panel']['--clear-bottom'], '644px');
	assert.equal(page.gaps['s2-panel']?.['--clear-top'], undefined, 'not on a screen that is not the current one');
});

test('the line is as far under the masthead as the screens stop when a link takes the reader to one: under the top of the menu, which is 40 px lower', () => {
	assert.ok(BELOW_MASTHEAD >= 40, 'a screen that a link has taken to the top of the menu counts as reached');
});

test('a page with no menu is left as it is', () => {
	const page = fakePage({ screenTops: [0] });
	page.document.querySelector = () => null;
	assert.equal(menuSpy(page.document, page.window), null);
});
