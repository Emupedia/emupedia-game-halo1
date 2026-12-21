// Two lines of OpenCE's launcher that the page has made untrue are said right.  OpenCE's app.js writes them, and it is kept as OpenCE wrote it, so this follows it:
//
//   - while the site offers the maps for download (map-download.js shows the block of downloads), the line about the game data does not say to choose a disc image: that is no longer the only way
//     to have the maps (and the controls for it are hidden then);
//   - the note under the rows says to see This browser "below", and the row of This browser is above it now.
//
// A line that is about maps that are there ("... ready.") is the launcher's own, and so is every other word it writes.

const NO_DATA = 'No game data yet: choose your disc image of Halo: Combat Evolved for the Xbox.';
const NO_MAPS = 'No maps in this browser yet.';
const BELOW = 'see This browser, below.';
const ABOVE = 'see This browser, above.';

/**
 * Starts it on the page: answers { stop }, or null when the page lacks the launcher's lines.  `Observer` is the MutationObserver of the page.
 */
export function launcherWords(document, Observer = globalThis.MutationObserver) {
	const status = document.getElementById('data-status');
	const note = document.getElementById('play-note');
	const block = document.getElementById('download-block');
	if (!status || !note || !block) return null;
	const say = () => {
		if (!block.hidden && status.textContent === NO_DATA) status.textContent = NO_MAPS;
		if (note.textContent.includes(BELOW)) note.textContent = note.textContent.replace(BELOW, ABOVE);
	};
	const watching = new Observer(say);
	const text = { childList: true, characterData: true, subtree: true };
	watching.observe(status, text);
	watching.observe(note, text);
	watching.observe(block, { attributes: true, attributeFilter: ['hidden'] });
	say();
	return { stop: () => watching.disconnect() };
}
