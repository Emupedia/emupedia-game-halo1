// The launcher's menu follows the scroll: the item of the screen whose title has been scrolled up to the top of the page (or past it) is the current one, so that the menu, which stays in sight beside the
// screens, says where the reader is.  OpenCE's launcher keeps Play current whatever is on the screen.  A click on an item makes it current at once, and the scroll that the browser makes to the screen
// does not take that away (a short screen at the end of the page never reaches the top); the scroll rules again a moment after.

/** How far down from the top of the viewport a screen's top is when its title counts as reached, in pixels (the menu itself begins 20 below the top). */
export const LINE = 160;
const PIN_MS = 900;

/**
 * The id of the current screen, from `screens` ({ id, top } in the order of the page, `top` the distance of the screen's top from the top of the viewport): the last screen whose top is at the line or
 * above it, the first when none is; the last when the page is scrolled to its end.  null when there are no screens.
 */
export function currentScreen(screens, { line = LINE, atBottom = false } = {}) {
	if (!screens.length) return null;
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
	const show = (id) => {
		for (const { link, section } of items) link.classList.toggle('menu-current', section.id === id);
	};
	const update = () => {
		// (the launcher is hidden while the game is on, and every screen has no place then)
		if (document.getElementById('launcher')?.hidden) return;
		if (pinned) {
			show(pinned);
			return;
		}
		const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
		show(currentScreen(items.map(({ section }) => ({ id: section.id, top: section.getBoundingClientRect().top })), { atBottom }));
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
	update();
	return { update };
}
