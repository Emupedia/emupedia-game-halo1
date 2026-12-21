// The launcher in a frame of another page (EmuOS holds the game in a window that is an iframe) cannot start the game: the game runs on threads, which need the page to be cross-origin isolated, and a page
// that another page frames is isolated only when every page above it is.  A page that is not isolated is not isolated by a reload either, so OpenCE's launcher (app.js, kept as OpenCE wrote it) tells
// the player what cannot help ("reload the page") and blames the browser, which is able to run the game in a tab.  This says what is true, and offers the page in a tab of its own, where it has its
// threads:
//
//   - the note of the page (#frame-note: index.html) is shown, with a link to the page's own address in a new tab;
//   - the row of the threads, the row of the memory (which is shared memory, so it needs the threads too), the line of This browser and the note under the rows say it is the frame.
//
// A page that nothing frames is left as OpenCE wrote it, and so is one that its parent isolates.  The words that are not about the frame are the launcher's.
//
// A page that runs the build of the game with no threads (coi-zero.js: ?coi=0, or a page that cannot have threads) says that the game has none: its row of the threads, which that script made pass,
// says why, and no note offers a tab of its own (the game starts here).

const THREADS = 'Threads (cross-origin isolation)';
const MEMORY = 'Memory for the game (2.1 GB)';
const RELOAD = 'reload the page; a private window may not allow it';
const MEMORY_WORDS = 'this browser could not give the game that much: a 64-bit browser on a computer has it';
const CANNOT = 'Cannot run the game';
const BLAMES_BROWSER = /^This browser cannot run the game: see This browser, (?:above|below)\.\s*/;

const FRAME_WORDS = 'this page is inside another page, which cannot give it threads: the game needs a tab of its own';
const THREADS_WORDS = 'needs threads, which a frame cannot have';
const OWN_TAB = 'Needs a tab of its own';

const NO_THREADS_WORDS = {
	asked: 'the game runs without threads here, as the address asks (?coi=0)',
	unavailable: 'this page cannot have threads, so the game runs without them, which is slower',
};
const OWN_TAB_FASTER = '; a tab of its own has them';

/** Whether another page frames this one: a window is its own top when nothing does. */
function framed(window) {
	try {
		return window.top !== window;
	} catch {
		return true;
	}
}

/**
 * Starts it on the page: answers { stop }, or null when the page is not framed, is isolated, or lacks the launcher's elements.  `Observer` is the MutationObserver of the page.
 */
export function framedPage(document, Observer = globalThis.MutationObserver, window = document.defaultView) {
	if (window.haloNoThreads) return noThreadsPage(document, Observer, window);
	const checks = document.getElementById('checks');
	const summary = document.getElementById('summary-browser-value');
	const note = document.getElementById('play-note');
	const frameNote = document.getElementById('frame-note');
	const link = document.getElementById('frame-link');
	if (!checks || !summary || !note || !frameNote || !link) return null;
	if (window.crossOriginIsolated || !framed(window)) return null;
	link.href = window.location.href;
	link.target = '_blank';
	link.rel = 'noopener';
	frameNote.hidden = false;
	const say = () => {
		for (const item of checks.querySelectorAll('li')) {
			const label = item.firstChild?.nodeValue;
			const detail = item.querySelector('.detail');
			if (!detail) continue;
			if (label === THREADS && detail.textContent.trim() === RELOAD) detail.textContent = ` ${FRAME_WORDS}`;
			if (label === MEMORY && detail.textContent.trim() === MEMORY_WORDS) detail.textContent = ` ${THREADS_WORDS}`;
		}
		if (summary.textContent === CANNOT) summary.textContent = OWN_TAB;
		if (BLAMES_BROWSER.test(note.textContent)) note.textContent = note.textContent.replace(BLAMES_BROWSER, '');
	};
	const watching = new Observer(say);
	const text = { childList: true, characterData: true, subtree: true };
	for (const element of [checks, summary, note]) watching.observe(element, text);
	say();
	return { stop: () => watching.disconnect() };
}

/** The row of the threads of a page that runs the game without them says so: answers { stop }, or null when the page has no checks. */
function noThreadsPage(document, Observer, window) {
	const checks = document.getElementById('checks');
	if (!checks) return null;
	const words = `${NO_THREADS_WORDS[window.haloNoThreadsReason] ?? NO_THREADS_WORDS.unavailable}${window.haloNoThreadsReason === 'unavailable' && framed(window) ? OWN_TAB_FASTER : ''}`;
	const say = () => {
		for (const item of checks.querySelectorAll('li')) {
			if (item.firstChild?.nodeValue !== THREADS || item.querySelector('.detail')) continue;
			const detail = document.createElement('span');
			detail.className = 'detail';
			detail.textContent = ` ${words}`;
			item.append(detail);
		}
	};
	const watching = new Observer(say);
	watching.observe(checks, { childList: true, characterData: true, subtree: true });
	say();
	return { stop: () => watching.disconnect() };
}
