// The row "This browser" of Ready to play opens the browser's checks under it (a <details>: index.html), instead of a screen of their own in the menu.  A browser that cannot run the game has them open, so
// that what the launcher says about it ("see This browser") is in sight: the launcher (OpenCE's app.js) moves the row's class, good or bad, and this follows it.  The player may shut the checks again.

/**
 * Starts it on the page: answers { stop }, or null when the page has no such row or fold.  `Observer` is the MutationObserver of the page.
 */
export function browserFold(document, Observer = globalThis.MutationObserver) {
	const row = document.getElementById('summary-browser');
	const fold = document.getElementById('browser-fold');
	if (!row || !fold) return null;
	const look = () => {
		if (row.classList.contains('bad')) fold.open = true;
	};
	const watching = new Observer(look);
	watching.observe(row, { attributes: true, attributeFilter: ['class'] });
	look();
	return { stop: () => watching.disconnect() };
}
