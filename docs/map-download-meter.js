// How fast a map comes and when it will be whole: the numbers behind the progress bar (map-download-view.js writes them as words).  It is given the bytes that are in the file, each time
// they change, and answers percent, speed and time left.  No page and no timer in here: the clock is an argument, so that every line of it is tested
// (wasm/test/map-download-meter.test.mjs).

/**
 * createMeter({ now, windowMs, stallMs }): add(done, total) takes a sample, read() answers { done, total, percent, speed, eta, state }, reset() forgets the samples (the next map).
 *   speed: bytes a second over the samples of the last `windowMs`, so that a slow stretch shows after a fast start, 0 when there is none to tell
 *   eta: whole seconds left at that speed, rounded up, or null when it is not known
 *   state: 'calculating' (less than a second of samples: the speed would be a guess), 'running', 'stalled' (no bytes for `stallMs`: the speed is 0 and there is no time left to say) or 'done'
 * A download that starts where an earlier try stopped is measured from there: only the change between samples counts.
 */
export function createMeter({ now = () => performance.now(), windowMs = 5000, stallMs = 3000 } = {}) {
	let samples = [];                   // [time, done], oldest first
	let total = 0;
	let changedAt = 0;                  // when the count last went up (or the first sample came)

	return {
		add(done, size) {
			const time = now();
			if (!samples.length || done > samples[samples.length - 1][1]) changedAt = time;
			samples.push([time, done]);
			total = size;
			// (what is older than the window is not needed again, but the newest sample before it is kept so that the window always has its start)
			const from = time - windowMs;
			while (samples.length > 2 && samples[1][0] <= from) samples.shift();
		},

		read() {
			if (!samples.length) return { done: 0, total: 0, percent: 0, speed: 0, eta: null, state: 'calculating' };
			const [firstTime] = samples[0];
			const [lastTime, done] = samples[samples.length - 1];
			const time = now();
			const percent = total > 0 ? Math.min(100, Math.floor((100 * done) / total)) : 0;
			if (total > 0 && done >= total) return { done, total, percent: 100, speed: 0, eta: null, state: 'done' };
			if (time - changedAt >= stallMs) return { done, total, percent, speed: 0, eta: null, state: 'stalled' };
			if (lastTime - firstTime < 1000) return { done, total, percent, speed: 0, eta: null, state: 'calculating' };
			// the window starts at the newest sample that is not newer than `windowMs` ago (or the oldest there is)
			const from = time - windowMs;
			let start = samples[0];
			for (const sample of samples) if (sample[0] <= from) start = sample; else break;
			const seconds = (lastTime - start[0]) / 1000;
			// (a count that went back, as when a server sends a whole file for a range, is not a negative speed)
			const speed = seconds > 0 ? Math.max(0, (done - start[1]) / seconds) : 0;
			return { done, total, percent, speed, eta: speed > 0 ? Math.ceil((total - done) / speed) : null, state: 'running' };
		},

		reset() {
			samples = [];
			total = 0;
			changedAt = 0;
		},
	};
}
