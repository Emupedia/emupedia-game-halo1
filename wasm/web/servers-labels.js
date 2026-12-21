// The buttons of the Servers list say Join server, and say why one cannot join a server of another network version.  OpenCE's servers.js writes Play here on each button it makes, and for a server of
// another version the title "Server network version N. Check in the game's server browser.", every time it draws the list (replaceChildren), and its scripts are kept as OpenCE wrote them: this says
// the page's own words when the list has been drawn.

const OPENCE = 'Play here';
const OURS = 'Join server';
const MISMATCH = /^Server network version (\d+)\./;

/**
 * What the title of a button that cannot join says when the server runs `server` and this site supports `current` (and the versions down to `minimum`): that the versions differ, which are
 * supported, and that this is why the button does not work.
 */
export function mismatchReason(server, { current, minimum = current }) {
	const supported = minimum < current ? `versions ${minimum} to ${current}` : `version ${current} only`;
	return `Network version mismatch: this server runs version ${server}, and this site supports ${supported}. They cannot connect, which is why ${OURS} is unavailable.`;
}

/**
 * Starts it on the page: answers { stop, update }, or null when the page has no list.  `Observer` is the MutationObserver of the page.  `versions` answers { current, minimum }, the network
 * versions of this build, or null while they are not known: update says the words again when they are.  A button with any other words, or any other reason, is left as it is.
 */
export function serverLabels(document, Observer = globalThis.MutationObserver, { versions = () => null } = {}) {
	const list = document.getElementById('servers-list');
	if (!list) return null;
	const say = () => {
		const known = versions();
		for (const button of list.querySelectorAll('button')) {
			if (button.textContent === OPENCE) button.textContent = OURS;
			const found = known && MISMATCH.exec(button.title ?? '');
			if (found) button.title = mismatchReason(Number(found[1]), known);
		}
	};
	const watching = new Observer(say);
	watching.observe(list, { childList: true });
	say();
	return { stop: () => watching.disconnect(), update: say };
}
