// What ends the shell when the game ends.  OpenCE's app.js gives the game an options object (halo.js's createHalo) whose members say that the game quit or failed: it reloads the page, or shows
// its fatal sheet.  The shell must not stand in the way of either: while the game "runs" its Ask before closing question would come up on that reload, and a sheet that is outside the shell's
// frame cannot be seen while the frame is fullscreen.

/**
 * Changes options.haloMessage (a message of kind 3, the game's fatal error, or 4, the player quit), options.onAbort and options.onExit so that onEnd() is called first, and then the
 * original runs with the same arguments and gives its result (a missing original is none: the member is made all the same, so that the end is told).  Every other member stays as it is.
 * Answers options.
 */
export function wrapGameOptions(options, onEnd) {
	const message = options.haloMessage;
	options.haloMessage = (kind, text) => {
		if (kind === 3 || kind === 4) onEnd();
		return typeof message === 'function' ? message.call(options, kind, text) : undefined;
	};
	for (const name of ['onAbort', 'onExit']) {
		const original = options[name];
		options[name] = (...args) => {
			onEnd();
			return typeof original === 'function' ? original.apply(options, args) : undefined;
		};
	}
	return options;
}

/**
 * The game is over: the shell stops (its question before the page is left, its frame counter), what the page started for the game stops (stops: the functions that do, such as the watch of the rows
 * and the pause when the page is hidden; one that throws does not keep the others), and the page leaves fullscreen, where the fatal sheet and the questions of app.js could not be seen.
 */
export function endGame({ shell, doc = document, stops = [] }) {
	for (const stop of stops) {
		try {
			stop();
		} catch {
			// (already stopped)
		}
	}
	shell.stop();
	if (!doc.fullscreenElement) return;
	try {
		Promise.resolve(doc.exitFullscreen()).catch(() => {});
	} catch {
		// (the browser refused at once: the sheet is as visible as it can be)
	}
}
