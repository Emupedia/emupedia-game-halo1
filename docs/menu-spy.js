// The launcher's menu follows the scroll: the item of the screen that is beside it is the current one, so that the menu, which stays in sight beside the screens, says where the reader is and its chosen
// item joins the screen it names (style.css).  A screen is beside its own item when it spans the whole height of that item in the window; the screens are as far apart as the items are (style.css:
// --menu-gap), so that at every place of the page there is one, and the item is never half in a screen and half in the gap before it.  With none (the menu is not beside the screens, as in a narrow
// window), the page at its end has the last screen and otherwise the one whose title has been scrolled up to the top of the page (or past it) is the current one.  OpenCE's launcher keeps Play
// current whatever is on the screen.  A click on an item makes it current at once, and the scroll that the browser makes to the screen does not take that away (a short screen at the end of the page
// never reaches the top); the scroll rules again a moment after.

/** How far down from the top of the viewport a screen's top is when its title counts as reached, in pixels, for a page with no masthead.  With one it is that far below the masthead's bottom
 * (BELOW_MASTHEAD), because the masthead stays at the top of the window and the screens stop under it when a link takes the reader to one. */
export const LINE = 160;
export const BELOW_MASTHEAD = 48;       // more than the 40 that the top of the menu is under it, where a screen that a link took to the top stops (style.css: --layout-top)
const PIN_MS = 900;
const ENDS = ['--clear-top', '--clear-bottom'];       // what the current screen is told about its item (style.css)
const STRIP_GAP = 24;    // pixels under a menu that is a strip, where a screen counts as reached: the strip stays under the masthead, and the screens go under it
const ROUNDING = 1;     // pixels: the places that the browser reports are rounded to a fraction of a pixel, and an item that is that much outside its screen is still beside it

/**
 * The id of the current screen, from `screens` ({ id, top, bottom?, itemTop?, itemBottom? } in the order of the page: `top` and `bottom` the places of the screen in the viewport, `itemTop` and
 * `itemBottom` those of its item in the menu).  It is the first screen that holds the whole of its own item (`top` at or above `itemTop` and `bottom` at or below `itemBottom`, with a pixel to
 * spare), so that the item that is chosen joins a screen: with the item in a gap between two screens, or below the end of its screen, the screen that holds its item is the next one.  Two screens at once hold their
 * items at the place where one ends (less the gap) at the top of the next one's item, as a screen that a link has taken to the top of the menu does: the first keeps it until it no longer reaches its own.  With no
 * such screen (or with no places given) it is the last screen when the page is scrolled to its end, and otherwise the last screen whose top is at the line or above it, the first when none is.
 * null when there are no screens.
 */
export function currentScreen(screens, { line = LINE, atBottom = false } = {}) {
	if (!screens.length) return null;
	const beside = screens.filter((screen) => screen.itemTop !== undefined && screen.itemBottom !== undefined && screen.bottom !== undefined
		&& screen.top <= screen.itemTop + ROUNDING && screen.bottom >= screen.itemBottom - ROUNDING);
	if (beside.length) return beside[0].id;
	if (atBottom) return screens[screens.length - 1].id;
	let current = screens[0].id;
	for (const { id, top } of screens) if (top <= line) current = id;
	return current;
}

/** Starts it on the page: answers { update }, or null when the page has no menu of links to screens. */
export function menuSpy(document, window = document.defaultView) {
	const menu = document.querySelector('#launcher .menu');
	if (!menu) return null;
	const items = [...menu.querySelectorAll('a[href^="#"]')]
		.map((link) => ({ link, section: document.getElementById(link.getAttribute('href').slice(1)) }))
		.filter((item) => item.section);
	if (!items.length) return null;
	let pinned = null, queued = false;
	// the masthead stays at the top of the window (style.css): the page tells its height to the style, which keeps the menu and the screens clear of it, and the line of the screens is under it
	const launcher = document.getElementById('launcher');
	const masthead = document.querySelector('#launcher .masthead');
	const measurable = !!masthead && typeof masthead.getBoundingClientRect === 'function';
	const measure = () => {
		if (!measurable) return LINE;
		const box = masthead.getBoundingClientRect();
		launcher?.style?.setProperty('--masthead-h', `${Math.ceil(box.height)}px`);
		return box.bottom + BELOW_MASTHEAD;
	};
	// A screen has to be tall enough for its own item: one that a link has taken to the top of the menu holds the item only if it reaches the bottom of it, or the item that is chosen is the next one's
	// (style.css: --item-reach).  The page says how far the bottom of each item is below the top of the menu, which does not change as the menu sticks; and for the last screen, how far the last
	// item is below the top of the menu, with which it has the room to reach its item at the end of the page, in a window taller than the page needs, or its item is never the current one (style.css:
	// the box of the last screen).
	const last = items[items.length - 1].link;
	const reach = () => {
		if (typeof menu.getBoundingClientRect !== 'function' || typeof last.getBoundingClientRect !== 'function') return;
		const top = menu.getBoundingClientRect().top;
		for (const { link, section } of items) section.style?.setProperty('--item-reach', `${Math.ceil(link.getBoundingClientRect().bottom - top)}px`);
		launcher?.style?.setProperty('--menu-last-top', `${Math.floor(last.getBoundingClientRect().top - top)}px`);
	};
	// The chosen item draws its own connection to the edge of its screen (style.css, a.menu-current::after, in the item's own box, so that it is where the item's lines are at every pixel ratio), and the
	// screen is told how far the item is from its ends: a left corner of the screen is no rounder than the edge above (or below) the item is long, so that the corner ends where the item begins.  The
	// other screens are told nothing and have the corners of their own size.  It is said again whenever the item may have moved against the screen (a scroll, a resize).
	const connect = (id) => {
		for (const { link, section } of items) {
			if (!section.style) continue;
			if (section.id !== id || typeof link.getBoundingClientRect !== 'function') {
				for (const name of ENDS) section.style.removeProperty(name);
				continue;
			}
			const item = link.getBoundingClientRect(), box = section.getBoundingClientRect();
			const top = item.top - box.top, bottom = box.bottom - item.bottom;
			// (only while the item is beside the screen, with a pixel for rounding: an item above the screen, as the menu is in a narrow window, or below its end, is not joined to it, and the screen has its own corners)
			if (top < -ROUNDING || bottom < -ROUNDING) {
				for (const name of ENDS) section.style.removeProperty(name);
				continue;
			}
			section.style.setProperty('--clear-top', `${Math.round(top)}px`);
			section.style.setProperty('--clear-bottom', `${Math.round(bottom)}px`);
		}
	};
	// The items are a column beside the screens (a wide window), or chips in a row under the masthead (a narrow one: style.css): in a row no item is beside any screen
	const onStrip = () => {
		const first = items[0].link;
		return items.length > 1 && typeof first.getBoundingClientRect === 'function' && items.every(({ link }) => typeof link.getBoundingClientRect === 'function' && Math.abs(link.getBoundingClientRect().top - first.getBoundingClientRect().top) < 2);
	};
	let shownId = null;
	const show = (id) => {
		for (const { link, section } of items) link.classList.toggle('menu-current', section.id === id);
		const strip = onStrip();
		connect(strip ? null : id);
		// a strip goes along to the current chip, to the middle of the strip, when the current chip changes (never to the left of its start)
		if (strip && id !== shownId && typeof menu.scrollTo === 'function') {
			const link = items.find(({ section }) => section.id === id)?.link;
			if (link && link.offsetWidth !== undefined) menu.scrollTo({ left: Math.max(0, Math.round(link.offsetLeft - (menu.clientWidth - link.offsetWidth) / 2)), behavior: 'smooth' });
		}
		shownId = id;
	};
	const update = () => {
		// (the launcher is hidden while the game is on, and every screen has no place then)
		if (launcher?.hidden) return;
		let line = measure();
		reach();
		const strip = onStrip();
		// (a strip is stuck under the masthead: a screen is reached when its top is a little under the strip)
		if (strip && typeof menu.getBoundingClientRect === 'function') line = menu.getBoundingClientRect().bottom + STRIP_GAP;
		if (pinned) {
			show(pinned);
			return;
		}
		const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
		show(currentScreen(items.map(({ link, section }) => {
			const box = section.getBoundingClientRect(), item = !strip && typeof link.getBoundingClientRect === 'function' ? link.getBoundingClientRect() : null;
			return { id: section.id, top: box.top, bottom: box.bottom, itemTop: item?.top, itemBottom: item?.bottom };
		}), { line, atBottom }));
	};
	const request = () => {
		if (queued) return;
		queued = true;
		window.requestAnimationFrame(() => {
			queued = false;
			update();
		});
	};
	// A click makes the screen current at once, and the scroll that the browser makes there does not take it away for a moment: a screen that is short never reaches the top.  The links of the menu do this, and
	// so do the links in the screens that go to another screen (the Game data and Mods rows of Ready to play).
	const pin = (id) => {
		pinned = id;
		show(pinned);
		window.setTimeout(() => {
			pinned = null;
			request();
		}, PIN_MS);
	};
	for (const { link, section } of items) link.addEventListener('click', () => pin(section.id));
	const known = new Set(items.map(({ section }) => section.id));
	for (const row of typeof document.querySelectorAll === 'function' ? document.querySelectorAll('#launcher .screens a[href^="#"]') : []) {
		const id = row.getAttribute('href').slice(1);
		if (known.has(id)) row.addEventListener('click', () => pin(id));
	}
	window.addEventListener('scroll', request, { passive: true });
	window.addEventListener('resize', request);
	// (the masthead is taller or shorter when its font has loaded, or its words wrap: nothing else says so)
	if (measurable && typeof window.ResizeObserver === 'function') new window.ResizeObserver(() => { measure(); request(); }).observe(masthead);
	update();
	return { update };
}
