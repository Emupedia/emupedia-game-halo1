// The page's client of the engine's setting mailbox (port/web/src/web_settings.h, web_settings.c): the game's settings read and set while it runs, and the pause of a game played alone.
// The game runs on a thread of its own and its files are that thread's, so the page cannot call into it: it writes a request (the text, then a counter) into words of the memory they share,
// and the game answers once for each frame it shows (the status and the text, then the counter of the request).  One request is out at a time, and each has its answer or a timeout.

// the words and the statuses are the header's (the page's test reads port/web/src/web_settings.h and compares them)
export const WORDS = Object.freeze({ request: 0, reply: 1, status: 2, changes: 3, pauseRequest: 4, pauseState: 5, requestText: 8, replyText: 40, textBytes: 128, count: 72 });
export const STATUS = Object.freeze({ done: 0, noSuchSetting: 1, notAllowed: 2, badValue: 3, notKept: 5 });
export const PAUSE_ASK = Object.freeze({ none: 0, pause: 1, resume: 2 });
export const PAUSE_STATE = Object.freeze({ running: 0, byPage: 1, otherwise: 2, impossible: 3 });

const STATUS_NAMES = Object.fromEntries(Object.entries(STATUS).map(([name, number]) => [number, name]));
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * The link to the game.  getGame answers the game's module (halo.js's), or null while there is none; the link is available when that module has the mailbox (an engine that OpenCE built does not).
 *
 *   get(name), set(name, value)  answer a promise of { status, value }: status is the game's (done, noSuchSetting, notAllowed, badValue, notKept: the value is set, config.toml could not be
 *                                written) or the page's own, timeout (no answer in `timeout` ms: the game shows no frames while it loads or while the page is hidden) and unavailable (no mailbox).
 *                                value is what the game holds afterwards, as text.  Neither ever rejects.
 *   changes()                    how many times a setting has changed, which the game's own Settings screens move too: a row looks again when it does
 *   cached(name)                 the value that the last answer for the setting gave, or null: the shell asks its rows for values at once
 *   pauseState(), askPause(code) the clock (PAUSE_STATE), and the page's request to pause or to take its pause up (PAUSE_ASK)
 */
export function settingsLink(getGame, { timeout = 1500, interval = 15, schedule = (fn, ms) => setTimeout(fn, ms), now = () => performance.now() } = {}) {
	const cache = new Map();
	const queue = [];
	let busy = false;
	let unanswered = null;           // the counter of a request that timed out, which the game may still answer: until it does, the text it holds is not the page's to write over

	// the words and the memory, or null when the engine has no mailbox (the address is asked of a module once: the memory does not move, and this is looked at many times a second)
	let known = null;
	const open = () => {
		const game = getGame();
		if (!game || typeof game._web_mailbox !== 'function' || !game.HEAPU32 || !game.HEAPU8) return null;
		if (known && known.game === game) return known.box;
		const at = game._web_mailbox();
		if (!at) return null;
		const box = { bytes: game.HEAPU8, at, words: new Int32Array(game.HEAPU32.buffer, at, WORDS.count) };
		known = { game, box };
		return box;
	};

	const send = (text) => new Promise((resolve) => {
		const box = open();
		if (!box) return resolve({ status: 'unavailable', value: '' });
		const request = encoder.encode(text);
		if (request.length >= WORDS.textBytes) return resolve({ status: 'badValue', value: '' });
		const { bytes, at, words } = box;
		if (unanswered !== null) {
			if (Atomics.load(words, WORDS.reply) !== unanswered) return resolve({ status: 'timeout', value: '' });
			unanswered = null;
		}
		// (the counter goes on from the last one in the words, which the game keeps; 0 is the game's own start)
		let counter = (Atomics.load(words, WORDS.request) + 1) | 0;
		if (counter <= 0) counter = 1;
		bytes.fill(0, at + WORDS.requestText * 4, at + WORDS.requestText * 4 + WORDS.textBytes);
		bytes.set(request, at + WORDS.requestText * 4);
		Atomics.store(words, WORDS.request, counter);
		const started = now();
		const look = () => {
			if (Atomics.load(words, WORDS.reply) === counter) {
				// (a copy: a TextDecoder takes no view of shared memory)
				const reply = bytes.slice(at + WORDS.replyText * 4, at + WORDS.replyText * 4 + WORDS.textBytes);
				const end = reply.indexOf(0);
				const status = Atomics.load(words, WORDS.status);
				return resolve({ status: STATUS_NAMES[status] ?? `status${status}`, value: decoder.decode(reply.subarray(0, end < 0 ? reply.length : end)) });
			}
			if (now() - started >= timeout) {
				unanswered = counter;
				return resolve({ status: 'timeout', value: '' });
			}
			schedule(look, interval);
		};
		look();
	});

	const pump = () => {
		if (busy || !queue.length) return;
		busy = true;
		const { text, resolve } = queue.shift();
		send(text).then((answer) => {
			busy = false;
			resolve(answer);
			pump();
		});
	};
	const request = (text) => new Promise((resolve) => {
		queue.push({ text, resolve });
		pump();
	});

	return {
		available: () => open() !== null,
		get: (name) => request(`get ${name}`).then((answer) => {
			if (answer.status === 'done') cache.set(name, answer.value);
			return answer;
		}),
		set: (name, value) => request(`set ${name} ${value}`).then((answer) => {
			// (set but not kept: the value is the game's for now)
			if (answer.status === 'done' || answer.status === 'notKept') cache.set(name, answer.value);
			return answer;
		}),
		cached: (name) => cache.get(name) ?? null,
		changes: () => {
			const box = open();
			return box ? Atomics.load(box.words, WORDS.changes) : 0;
		},
		pauseState: () => {
			const box = open();
			return box ? Atomics.load(box.words, WORDS.pauseState) : PAUSE_STATE.impossible;
		},
		askPause: (code) => {
			const box = open();
			if (box) Atomics.store(box.words, WORDS.pauseRequest, code);
		},
	};
}
