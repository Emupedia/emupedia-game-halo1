// The worker that downloads maps (a module worker, so that it can write with synchronous access handles, which a page cannot).  The page (map-download.js) sends
//   { type: 'download', manifest, manifestUrl, names, makeRoom }   manifest: the maps.json value as it was read; manifestUrl: its address, which each map's base is relative to; makeRoom: true when the game asked
//                                                                  (maps that were written longest ago may be removed for room: map-download-core.js)
//   { type: 'stop' }                                     the download ends after the chunk it is on (what is checked stays, and the next download continues from it)
//   { type: 'delete', manifest, manifestUrl, name }       the map `name` is removed, with its partial file, and the sign no longer names it
// and gets back { type: 'removed', names } (when maps were removed for room), { type: 'progress', file, done, total, index, count, doneAll, totalAll }, then { type: 'done', fetched, files, bytes, removed } or
// { type: 'error', kind, message, quota, usage }.  A delete is answered by { type: 'deleted', removed } or
// { type: 'error', kind, message }.
// All the work is in map-download-core.js, which has the tests; this file only carries messages.  The page holds the lock on the storage while this runs.

import { deleteMap, downloadMaps } from './map-download-core.js';
import { parseManifest } from './map-manifest.js';

let stopping = false;

self.onmessage = async ({ data }) => {
	if (data?.type === 'stop') {
		stopping = true;
		return;
	}
	if (data?.type === 'delete') {
		try {
			const result = await deleteMap({ root: await navigator.storage.getDirectory(), manifest: parseManifest(data.manifest), name: data.name });
			self.postMessage({ type: 'deleted', ...result });
		} catch (error) {
			self.postMessage({ type: 'error', kind: error?.kind ?? 'error', message: String(error?.message ?? error) });
		}
		return;
	}
	if (data?.type !== 'download') return;
	stopping = false;
	try {
		const result = await downloadMaps({
			root: await navigator.storage.getDirectory(),
			manifest: parseManifest(data.manifest),
			manifestUrl: data.manifestUrl,
			names: data.names,
			shouldStop: () => stopping,
			makeRoom: data.makeRoom === true,
			onRemoved: (removed) => self.postMessage({ type: 'removed', names: removed }),
			onProgress: (progress) => self.postMessage({ type: 'progress', ...progress }),
		});
		self.postMessage({ type: 'done', ...result });
	} catch (error) {
		// (a refusal for room has the figures that the browser gave: the game says them in its dialog)
		self.postMessage({ type: 'error', kind: error?.kind ?? 'error', message: String(error?.message ?? error), quota: error?.quota, usage: error?.usage });
	}
};
