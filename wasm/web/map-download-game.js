// The page's side of a map that the game asks for (port/web/src/web_map_download.h): the game's lobby names a map, or the game that is joined is on one, or a level is chosen, whose file is not in
// the storage, and the engine asks the page to download it (Module.haloMapDownload, which boot.js gives the game's module); the engine also asks, while a campaign level is played, for the map of the
// next one (ahead).  The same worker, checks and rules as the launcher's download (map-download-worker.js, map-download-core.js): the map is written as maps/<name>.map.partial and renamed when it is
// whole and checked, which is what the engine waits for.  The page does not touch the launcher's list or its line about the data (the launcher is not on the screen).
//
// The progress is a panel over the game (a bar, the line of map-download-view.js's detailsText, and a Cancel button) that takes the numbers of map-download-meter.js.  Cancel ends the download that is
// out, and the game is told it was cancelled: what was verified stays in the partial file, and asking for the map again goes on from there.  Leaving the page ends the worker.
//
// The engine's requests come in one at a time, and the host may pick another map while the first is coming: the maps are downloaded one after the other, in the order they were asked, and a map that is
// asked for again while it is out is downloaded once.  A map that is not in the manifest (or a site with no manifest) is declined at once, so that the game goes on as if there were no page to ask.

import { mapForQuery, parseManifest } from './map-manifest.js';
import { messageFor, progressLine } from './map-download-view.js';

const noPanel = { show() {}, hide() {}, onCancel() {} };
const everyOf = (fn, ms) => {
	const id = setInterval(fn, ms);
	return () => clearInterval(id);
};

/**
 * env: loadManifest() (the value of maps.json, or null when the site has none), manifestUrl (its address, which the maps' bases are relative to), lock() (answers a function that releases the lock on
 * the downloads; rejects, with "busy" in its message, when another tab holds it), startWorker() (a Worker of map-download-worker.js), panel (show({ details, fraction }) with the line and how much of
 * the map has come, hide(), and onCancel(fn), which is given the function that the Cancel button runs), now() (the meter's clock), every(fn, ms) (runs fn each ms and answers a function that ends it:
 * the line is looked at again so that a download that gets no bytes says so), stopGraceMs (how long a Cancel waits for the worker to end its chunk before it ends it), log(line).
 *
 * request(levelName, report, { ahead }): report(state, message) is told 'fetching' when the download has begun, then 'done', 'failed' (with the reason) or 'cancelled', or 'declined' at once.  `ahead` is for a map
 * that the game wants for a later level: the line says "Next level: ...".
 */
export function gameMapDownload({ loadManifest, manifestUrl, lock, startWorker, panel = noPanel, now, every = everyOf, stopGraceMs = 1500, log = (line) => console.warn(line) }) {
	let loading = null;
	const queue = [];                   // the maps asked for and not yet done: { file, reports, fetching, ahead, cancelled }, the first of them is the one that is out
	let running = false;
	let current = null;                 // the download that is out: { entry, worker, end, grace } (`end` makes it fail, as when the worker has to be ended; `grace` is the timer of a Cancel that waits for it)

	// the manifest, read once: { raw, manifest }, or null when there is none or it cannot be used.  A read that fails (the site did not answer) is not kept: the next request reads it again.
	const manifestOnce = () => (loading ??= (async () => {
		try {
			await null;                 // (so that a read that fails at once is forgotten below, after the promise is kept)
			const raw = await loadManifest();
			return raw ? { raw, manifest: parseManifest(raw) } : null;
		} catch (error) {
			log(`the maps cannot be downloaded for the game: ${error?.message ?? error}`);
			loading = null;
			return null;
		}
	})());

	const tell = (entry, state, message) => {
		for (const report of entry.reports) {
			try {
				report(state, message);
			} catch (error) {
				log(`the game could not be told: ${error?.message ?? error}`);
			}
		}
	};

	// one map: the lock, the worker, and then what the game is told
	const run = async (entry, loaded) => {
		let release = null, worker = null, stopLooking = null, outcome = null, began = false, note = '';
		const line = progressLine({ now });
		const paint = () => {
			if (!entry.cancelled) panel.show({ details: note ? `${line.text(entry.ahead)}   ${note}` : line.text(entry.ahead), fraction: line.fraction() });
		};
		current = { entry, worker: null, end: null };
		try {
			try {
				release = await lock();
			} catch (error) {
				// (a lock that another tab holds says so; a browser that has no locks says that)
				throw Object.assign(new Error(error?.message ?? 'the storage cannot be locked'), { kind: /busy/i.test(error?.message ?? '') ? 'busy' : 'error' });
			}
			if (entry.cancelled) return;
			entry.fetching = true;
			tell(entry, 'fetching');
			// (the panel is there as soon as the worker is, with what the manifest says of the map)
			const bytes = loaded.manifest.maps.get(entry.file).bytes;
			line.feed({ file: entry.file, done: 0, total: bytes, index: 1, count: 1, doneAll: 0, totalAll: bytes });
			paint();
			stopLooking = every(paint, 500);
			await new Promise((resolve, reject) => {
				current.end = reject;
				worker = current.worker = startWorker();
				worker.onmessage = ({ data }) => {
					if (data.type === 'removed') {
						// (the player is told which maps went for this one, in the panel, and the log keeps it)
						note = `Removed ${data.names.join(', ')} to make room.`;
						log(`the map ${entry.file} for the game needed room: removed ${data.names.join(', ')}`);
						paint();
					} else if (data.type === 'progress') {
						if (entry.cancelled) return;
						// (the first message has what the partial file of an earlier try already holds: the numbers begin there, not at the panel's first line, which had no bytes)
						if (!began) {
							began = true;
							line.clear();
						}
						line.feed(data);
						paint();
					} else if (data.type === 'done') resolve(data);
					else if (data.type === 'error') reject(Object.assign(new Error(data.message), { kind: data.kind, quota: data.quota, usage: data.usage }));
				};
				worker.onerror = (event) => reject(new Error(event?.message || 'the worker failed'));
				// (makeRoom: the player cannot press Delete from the game, so the maps that were written longest ago may be removed for this one)
				worker.postMessage({ type: 'download', manifest: loaded.raw, manifestUrl, names: [entry.file], makeRoom: true });
			});
			outcome = ['done'];
		} catch (error) {
			// (the game's dialog has room for two short lines: what the error said is kept here)
			log(`the map ${entry.file} could not be downloaded for the game: ${error?.message ?? error}`);
			outcome = ['failed', messageFor(error, true)];
		} finally {
			stopLooking?.();
			worker?.terminate();
			clearTimeout(current?.grace);
			current = null;
			if (!entry.cancelled) panel.hide();
			try {
				await release?.();
			} catch (error) {
				log(`the lock on the downloads could not be let go: ${error?.message ?? error}`);
			}
		}
		// (told once the lock is let go: the engine looks for the file as soon as it hears; a map that was cancelled has been told)
		if (outcome && !entry.cancelled) tell(entry, ...outcome);
	};

	const pump = (loaded) => {
		if (running || !queue.length) return;
		running = true;
		run(queue[0], loaded).finally(() => {
			queue.shift();
			running = false;
			pump(loaded);
		});
	};

	// the Cancel button: the download that is out ends, for the player at once (the game is told and the panel goes), and for the worker after the chunk it is on, or after the grace time
	const cancel = () => {
		if (!current || current.entry.cancelled) return;
		const { entry, worker } = current;
		entry.cancelled = true;
		tell(entry, 'cancelled');
		panel.hide();
		if (!worker) return;
		worker.postMessage({ type: 'stop' });
		current.grace = setTimeout(() => {
			if (current?.entry === entry && current.end) {
				worker.terminate();
				current.end(Object.assign(new Error('stopped'), { kind: 'stopped' }));
			}
		}, stopGraceMs);
	};
	panel.onCancel(cancel);

	return {
		async request(levelName, report, { ahead = false } = {}) {
			const loaded = await manifestOnce();
			const file = loaded && mapForQuery(loaded.manifest, levelName);
			if (!file) {
				log(`the page does not download the map of ${levelName} for the game: ${loaded ? 'its manifest does not have it' : 'it has no manifest, or the manifest could not be read'}`);
				report('declined');
				return;
			}
			// (a map that was cancelled is going; asked for again, it is another download, which begins when that one has ended)
			const entry = queue.find((item) => item.file === file && !item.cancelled);
			if (entry) {
				entry.reports.push(report);
				if (entry.fetching) report('fetching');
				return;
			}
			queue.push({ file, reports: [report], fetching: false, ahead, cancelled: false });
			pump(loaded);
		},
	};
}

/**
 * The panel over the game, on the page's elements (the ids are in index.html's #map-progress): the line, a bar (a progressbar that says its value in the line's words) and Cancel.  It takes clicks
 * only on the button; a click on it does not go on to the game.
 */
export function domPanel(document) {
	const $ = (id) => document.getElementById(id);
	let cancel = null;
	$('map-progress-cancel').addEventListener('click', (event) => {
		event.preventDefault();
		event.stopPropagation();
		cancel?.();
	});
	return {
		show({ details, fraction }) {
			const part = Math.min(1, Math.max(0, fraction ?? 0));
			$('map-progress').hidden = false;
			$('map-progress-text').textContent = details;
			$('map-progress-fill').style.width = `${(100 * part).toFixed(1)}%`;
			$('map-progress-bar').setAttribute('aria-valuenow', String(Math.floor(100 * part)));
			$('map-progress-bar').setAttribute('aria-valuetext', details);
		},
		hide() {
			$('map-progress').hidden = true;
		},
		onCancel(fn) {
			cancel = fn;
		},
	};
}
