// What the launcher says about the maps that can be downloaded: the rows of the list, the words of its buttons and its progress, and a sentence for each way a download can fail.  No page and no
// storage in here, so that every line of it is tested (wasm/test/map-download-view.test.mjs); map-download.js puts it on the page.

import { neededFor } from './map-manifest.js';

/** A size as the launcher writes its own (app.js's formatBytes): whole megabytes, and gigabytes from a billion bytes. */
export function formatSize(bytes) {
	return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const sizeOfFiles = (manifest, files) => files.reduce((sum, file) => sum + (manifest.maps.get(file)?.bytes ?? 0), 0);

/** The rows of the list: ui.map, then the multiplayer maps, then the campaign's (a10 ... d40), each { file, label, size, state: 'ready' | 'missing', group }. */
export function listRows(manifest, have) {
	const groupOf = (label) => (label === 'ui' ? 'menus' : /^[a-d]\d\d$/.test(label) ? 'campaign' : 'multiplayer');
	const order = { menus: 0, multiplayer: 1, campaign: 2 };
	return [...manifest.maps.values()]
		.map((entry) => {
			const label = entry.name.replace(/\.map$/, '');
			return { file: entry.name, label, size: formatSize(entry.bytes), state: have.has(entry.name) ? 'ready' : 'missing', group: groupOf(label) };
		})
		.sort((a, b) => order[a.group] - order[b.group] || (a.label < b.label ? -1 : 1));
}

/** The files that pressing Download fetches for the maps `chosen`: those that are not there, and ui.map first when it is not there and something is wanted (the game has no menus without it). */
export function filesToFetch(manifest, have, chosen) {
	const others = [...new Set(chosen)].filter((file) => file !== 'ui.map' && manifest.maps.has(file) && !have.has(file));
	const menus = !have.has('ui.map') && (others.length > 0 || chosen.includes('ui.map'));
	return menus ? ['ui.map', ...others] : others;
}

/** The words of the Download button. */
export function chosenText(manifest, have, chosen) {
	const files = filesToFetch(manifest, have, chosen);
	return files.length ? `Download ${plural(files.length, 'map')}, ${formatSize(sizeOfFiles(manifest, files))}` : 'Nothing to download';
}

/** The line about what is there: "ui.map and 2 maps (57 MB) are ready; 22 more can be downloaded". */
export function statusText(manifest, have) {
	const total = manifest.maps.size;
	const present = [...have].filter((file) => manifest.maps.has(file));
	if (present.length === total) return `All ${total} maps are ready.`;
	if (!present.length) return `No maps are downloaded yet: ${total} can be downloaded.`;
	const others = present.filter((file) => file !== 'ui.map').length;
	const size = formatSize(sizeOfFiles(manifest, present));
	const ready = present.includes('ui.map')
		? (others ? `ui.map and ${plural(others, 'map')} (${size}) are ready` : `ui.map (${size}) is ready`)
		: `${plural(others, 'map')} (${size}) ${others === 1 ? 'is' : 'are'} ready`;
	return `${ready}; ${total - present.length} more can be downloaded.`;
}

/** What Play lacks, from the address's ?map=: { files, text } with the text of the button that gets it, or no files and no text when there is nothing to get. */
export function needsText(manifest, have, query) {
	const files = neededFor(manifest, query).filter((file) => !have.has(file));
	return { files, text: files.length ? `Download ${files.join(' and ')} (${formatSize(sizeOfFiles(manifest, files))})` : '' };
}

/** The progress line: "Downloading bloodgulch.map (2 of 2): 12 of 23 MB". */
export function progressText({ file, done, total, index, count }) {
	return `Downloading ${file}${count > 1 ? ` (${index} of ${count})` : ''}: ${Math.round(done / 1e6)} of ${formatSize(total)}`;
}

/**
 * A sentence for a failed download (a DownloadError of map-download-core.js, or 'busy' for a tab that holds the storage): what happened, and what to do.  `inGame` is for a download that the
 * game asked for (map-download-game.js): the player reads it at the game's main menu, where there is no Download button, and tries again by picking the map again.
 */
export function messageFor(error, inGame = false) {
	const said = String(error?.message ?? '').replace(/[.\s]+$/, '');
	const again = inGame ? 'pick the map again' : 'press Download again';
	switch (error?.kind) {
		case 'network': return `${said}. Check the connection and ${again}: it continues where it stopped.`;
		case 'bytes': return `${said}. The server sent bytes that this page does not expect, so they were not kept. Try again later.`;
		case 'room': return `${said}. Free some space (the saved data of sites you do not use, or maps you do not play) and ${again}.`;
		case 'header': return `${said}. The file was removed. The server may hold a map of another build of the game.`;
		case 'storage': return `${said}. Close other tabs of this page and ${again}.`;
		case 'stopped': return inGame ? 'Stopped. Pick the map again to continue where it stopped.' : 'Stopped. Press Download to continue where it stopped.';
		case 'busy': return inGame ? 'Another tab of this page is downloading maps. Wait for it to end, or close it, then pick the map again.' : 'Another tab of this page has the game or a copy of the maps open. Close it, then press Download again.';
		default: return `The download failed: ${said}`;
	}
}
