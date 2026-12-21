// The page keeps its own title while the game runs.  The game's window is called Halo (port/linux/src/sdl_platform.c), and in the browser the SDL port makes that the title of the page when the game
// starts: the tab then says Halo, and the page says Halo: Combat Evolved.  OpenCE's scripts and the engine are kept as they are: this puts the page's title back whenever it is changed.

/**
 * Starts it on the page: answers { stop }, or null when the page has no title element.  `title` is the one to keep, the page's own when it is not given.  `Observer` is the MutationObserver of the page.
 */
export function titleKeeper(document, Observer = globalThis.MutationObserver, title = document.title) {
	const element = document.querySelector('title');
	if (!element) return null;
	const keep = () => { if (document.title !== title) document.title = title; };
	const watching = new Observer(keep);
	watching.observe(element, { childList: true, characterData: true, subtree: true });
	keep();
	return { stop: () => watching.disconnect() };
}
