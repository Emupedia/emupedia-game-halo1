// The buttons of the Servers list say Join server.  OpenCE's servers.js writes Play here on each button it makes, every time it draws the list (replaceChildren), and its scripts are kept as OpenCE wrote
// them: this says the page's own word when the list has been drawn.

const OPENCE = 'Play here';
const OURS = 'Join server';

/**
 * Starts it on the page: answers { stop }, or null when the page has no list.  `Observer` is the MutationObserver of the page.  A button with any other words is left as it is.
 */
export function serverLabels(document, Observer = globalThis.MutationObserver) {
	const list = document.getElementById('servers-list');
	if (!list) return null;
	const say = () => {
		for (const button of list.querySelectorAll('button')) if (button.textContent === OPENCE) button.textContent = OURS;
	};
	const watching = new Observer(say);
	watching.observe(list, { childList: true });
	say();
	return { stop: () => watching.disconnect() };
}
