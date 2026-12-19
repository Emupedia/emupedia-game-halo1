// The page's side of a map that the game asks for (port/web/src/web_map_download.h): the game's lobby names a map, or the game that is joined is on one, whose file is not in the storage, and the
// engine asks the page to download it (Module.haloMapDownload, which boot.js gives the game's module).  The same worker, checks and rules as the launcher's download (map-download-worker.js,
// map-download-core.js): the map is written as maps/<name>.map.partial and renamed when it is whole and checked, which is what the engine waits for.  The page does not touch the launcher's list or
// its line about the data (the launcher is not on the screen), and nothing in the game can press Stop: leaving the page ends the worker.
//
// The engine's requests come in one at a time, and the host may pick another map while the first is coming: the maps are downloaded one after the other, in the order they were asked, and a map that is
// asked for again while it is out is downloaded once.  A map that is not in the manifest (or a site with no manifest) is declined at once, so that the game goes on as if there were no page to ask.

import { mapForQuery, parseManifest } from './map-manifest.js';
import { messageFor, progressText } from './map-download-view.js';

/**
 * env: loadManifest() (the value of maps.json, or null when the site has none), manifestUrl (its address, which the maps' bases are relative to), lock() (answers a function that releases the lock on
 * the downloads; rejects, with "busy" in its message, when another tab holds it), startWorker() (a Worker of map-download-worker.js), show(text) (the progress line of the page's strip, and '' when
 * there is nothing to show), log(line).
 *
 * request(levelName, report): report(state, message) is told 'fetching' when the download has begun, then 'done' or 'failed' (with the reason), or 'declined' at once.
 */
export function gameMapDownload({ loadManifest, manifestUrl, lock, startWorker, show = () => {}, log = (line) => console.warn(line) }) {
	let loading = null;
	const queue = [];                   // the maps asked for and not yet done: { file, reports, fetching }, the first of them is the one that is out
	let running = false;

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
		let release = null, worker = null, outcome;
		try {
			try {
				release = await lock();
			} catch (error) {
				// (a lock that another tab holds says so; a browser that has no locks says that)
				throw Object.assign(new Error(error?.message ?? 'the storage cannot be locked'), { kind: /busy/i.test(error?.message ?? '') ? 'busy' : 'error' });
			}
			entry.fetching = true;
			tell(entry, 'fetching');
			await new Promise((resolve, reject) => {
				worker = startWorker();
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') show(progressText(data));
					else if (data.type === 'done') resolve(data);
					else if (data.type === 'error') reject(Object.assign(new Error(data.message), { kind: data.kind }));
				};
				worker.onerror = (event) => reject(new Error(event?.message || 'the worker failed'));
				worker.postMessage({ type: 'download', manifest: loaded.raw, manifestUrl, names: [entry.file] });
			});
			outcome = ['done'];
		} catch (error) {
			outcome = ['failed', messageFor(error, true)];
		} finally {
			worker?.terminate();
			show('');
			try {
				await release?.();
			} catch (error) {
				log(`the lock on the downloads could not be let go: ${error?.message ?? error}`);
			}
		}
		// (told once the lock is let go: the engine looks for the file as soon as it hears)
		tell(entry, ...outcome);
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

	return {
		async request(levelName, report) {
			const loaded = await manifestOnce();
			const file = loaded && mapForQuery(loaded.manifest, levelName);
			if (!file) {
				report('declined');
				return;
			}
			const entry = queue.find((item) => item.file === file);
			if (entry) {
				entry.reports.push(report);
				if (entry.fetching) report('fetching');
				return;
			}
			queue.push({ file, reports: [report], fetching: false });
			pump(loaded);
		},
	};
}
