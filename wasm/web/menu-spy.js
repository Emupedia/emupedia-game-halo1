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
const OPENING = ['--gap-top', '--gap-bottom', '--clear-top', '--clear-bottom'];       // what the current screen is told about its item (style.css)
const ROUNDING = 1;     // pixels: the places that the browser reports are rounded to a fraction of a pixel, and an item that is that much outside its screen is still beside it

/**
 * The id of the current screen, from `screens` ({ id, top, bottom?, itemTop?, itemBottom? } in the order of the page: `top` and `bottom` the places of the screen in the viewport, `itemTop` and
 * `itemBottom` those of its item in the menu).  It is the last screen that holds the whole of its own item (`top` at or above `itemTop` and `bottom` at or below `itemBottom`, with a pixel to
 * spare), so that the item that is chosen joins a screen: with the item in a gap between two screens, or below the end of its screen, the screen that holds its item is the next one.  With no
 * such screen (or with no places given) it is the last screen when the page is scrolled to its end, and otherwise the last screen whose top is at the line or above it, the first when none is.
 * null when there are no screens.
 */
export function currentScreen(screens, { line = LINE, atBottom = false } = {}) {
	if (!screens.length) return null;
	const beside = screens.filter((screen) => screen.itemTop !== undefined && screen.itemBottom !== undefined && screen.bottom !== undefined
		&& screen.top <= screen.itemTop + ROUNDING && screen.bottom >= screen.itemBottom - ROUNDING);
	if (beside.length) return beside[beside.length - 1].id;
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
	// The last screen has to be tall enough to hold its own item at the end of the page, in a window taller than the page needs, or its item is never the current one (style.css: the last screen's
	// minimum height): the page tells how far the last item is below the top of the menu, which does not change as the menu sticks.
	const last = items[items.length - 1].link;
	const reach = () => {
		if (typeof menu.getBoundingClientRect !== 'function' || typeof last.getBoundingClientRect !== 'function') return;
		launcher?.style?.setProperty('--menu-last-top', `${Math.floor(last.getBoundingClientRect().top - menu.getBoundingClientRect().top)}px`);
	};
	// The chosen item opens the left edge of its screen, as the game's menu opens into its panel: the screen is told where the item is in the window (--gap-top and --gap-bottom), and its edge
	// (style.css, .screen::before, a gradient fixed to the window) is drawn except between them.  The item keeps its place in the window while the page scrolls and the screen moves under it, so the
	// opening is in the window's own places and does not have to be moved with the scroll; it is said again whenever the item may have moved (a scroll, a resize), and the other screens have the whole edge.
	const connect = (id) => {
		for (const { link, section } of items) {
			if (!section.style) continue;
			if (section.id !== id || typeof link.getBoundingClientRect !== 'function') {
				for (const name of OPENING) section.style.removeProperty(name);
				continue;
			}
			const item = link.getBoundingClientRect(), box = section.getBoundingClientRect();
			const line = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(link) : null;
			// (the edge runs through the corners where the lines of the item meet it: it is open from the bottom of the item's top line to the top of its bottom line, whole pixels outward)
			section.style.setProperty('--gap-top', `${Math.ceil(item.top + (parseFloat(line?.borderTopWidth) || 0))}px`);
			section.style.setProperty('--gap-bottom', `${Math.floor(item.bottom - (parseFloat(line?.borderBottomWidth) || 0))}px`);
			// (how far the item is from the ends of the screen: its left corners are no rounder than the edge above or below the item is long, so that a corner ends where the opening begins)
			section.style.setProperty('--clear-top', `${Math.round(item.top - box.top)}px`);
			section.style.setProperty('--clear-bottom', `${Math.round(box.bottom - item.bottom)}px`);
		}
	};
	const show = (id) => {
		for (const { link, section } of items) link.classList.toggle('menu-current', section.id === id);
		connect(id);
	};
	const update = () => {
		// (the launcher is hidden while the game is on, and every screen has no place then)
		if (launcher?.hidden) return;
		const line = measure();
		reach();
		if (pinned) {
			show(pinned);
			return;
		}
		const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
		show(currentScreen(items.map(({ link, section }) => {
			const box = section.getBoundingClientRect(), item = typeof link.getBoundingClientRect === 'function' ? link.getBoundingClientRect() : null;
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
	for (const { link, section } of items) {
		link.addEventListener('click', () => {
			pinned = section.id;
			show(pinned);
			window.setTimeout(() => {
				pinned = null;
				request();
			}, PIN_MS);
		});
	}
	window.addEventListener('scroll', request, { passive: true });
	window.addEventListener('resize', request);
	// (the masthead is taller or shorter when its font has loaded, or its words wrap: nothing else says so)
	if (measurable && typeof window.ResizeObserver === 'function') new window.ResizeObserver(() => { measure(); request(); }).observe(masthead);
	update();
	return { update };
}
