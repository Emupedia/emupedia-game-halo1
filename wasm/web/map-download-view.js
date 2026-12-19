// What the launcher says about the maps that can be downloaded: the rows of the list, the words of its buttons and its progress, and a sentence for each way a download can fail.  No page and no
// storage in here, so that every line of it is tested (wasm/test/map-download-view.test.mjs); map-download.js puts it on the page.

import { createMeter } from './map-download-meter.js';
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
	const files = neededFor(manifest, query).filter((file) => manifest.maps.has(file) && !have.has(file));
	return { files, text: files.length ? `Download ${files.join(' and ')} (${formatSize(sizeOfFiles(manifest, files))})` : '' };
}

/**
 * What Play does when the browser has no menus (ui.map: the game has nothing to show its menus with, and the launcher would call the data "needed first"): { files, value, note } with the files
 * that it fetches first (the menus, and the map of ?map= when there is one), the row's value and the note under it; null when the menus are there, or the manifest has none to fetch.  The other
 * maps are not fetched here: the game asks for each as it needs it (map-download-game.js).
 */
export function playFirstText(manifest, have, query) {
	const { files } = needsText(manifest, have, query);
	if (!files.includes('ui.map')) return null;
	const others = files.filter((file) => file !== 'ui.map');
	const what = others.length ? `the menus and ${others.join(' and ')}` : 'the menus';
	return {
		files,
		value: 'Downloads on Play',
		note: `Press Play to download ${what} (${formatSize(sizeOfFiles(manifest, files))}) and start the game. The other maps are downloaded when the game needs them.`,
	};
}

/** The progress line: "Downloading bloodgulch.map (2 of 2): 12 of 23 MB". */
export function progressText({ file, done, total, index, count }) {
	return `Downloading ${file}${count > 1 ? ` (${index} of ${count})` : ''}: ${Math.round(done / 1e6)} of ${formatSize(total)}`;
}

/** A speed: "850 KB/s" below a megabyte a second, "4.2 MB/s" from there. */
export function formatSpeed(bytesPerSecond) {
	const rounded = Math.round(bytesPerSecond);
	const kilobytes = Math.round(rounded / 1e3);
	if (kilobytes >= 1000) return `${(rounded / 1e6).toFixed(1)} MB/s`;
	return rounded >= 1e3 ? `${kilobytes} KB/s` : `${rounded} B/s`;
}

/** A time left: "26 s", "2 min 10 s", "1 h 5 min" (the seconds are left out from an hour, and a part that is nothing is not said). */
export function formatDuration(seconds) {
	const whole = Math.round(seconds);
	if (whole < 60) return `${whole} s`;
	const parts = [];
	if (whole < 3600) {
		parts.push(`${Math.floor(whole / 60)} min`);
		if (whole % 60) parts.push(`${whole % 60} s`);
	} else {
		parts.push(`${Math.floor(whole / 3600)} h`);
		if (Math.floor((whole % 3600) / 60)) parts.push(`${Math.floor((whole % 3600) / 60)} min`);
	}
	return parts.join(' ');
}

/**
 * The progress bar's line, from a reading of map-download-meter.js: "Downloading a10.map (2 of 3)   38%   66 of 174 MB   4.2 MB/s   26 s left".  `ahead` is for a map that the game asked for
 * to have it by the time its next level begins, and says "Next level: a30.map" in place of the first words.  The speed and the time are not said when they would be a guess ("calculating..."),
 * or are not true ("waiting for data..."), and not when the map is whole.
 */
export function detailsText(reading, { file, index = 1, count = 1, ahead = false }) {
	const parts = [`${ahead ? 'Next level:' : 'Downloading'} ${file}${count > 1 ? ` (${index} of ${count})` : ''}`, `${reading.percent}%`, `${Math.round(reading.done / 1e6)} of ${formatSize(reading.total)}`];
	if (reading.state === 'calculating') parts.push('calculating...');
	else if (reading.state === 'stalled') parts.push('waiting for data...');
	else if (reading.state === 'running') {
		parts.push(formatSpeed(reading.speed));
		if (reading.eta !== null) parts.push(`${formatDuration(reading.eta)} left`);
	}
	return parts.join('   ');
}

/** What is asked before a map is deleted. */
export function deleteQuestion(manifest, file) {
	return `Delete ${file} (${formatSize(manifest.maps.get(file)?.bytes ?? 0)})? It can be downloaded again.`;
}

/** What is said when it has been deleted. */
export function deletedText(manifest, file) {
	return `Deleted ${file} (${formatSize(manifest.maps.get(file)?.bytes ?? 0)}). It can be downloaded again.`;
}

/** A sentence for a delete that failed (a DownloadError of map-download-core.js's deleteMap, or 'busy' for a tab that holds the storage): what happened, and what to do. */
export function deleteFailedText(error, file) {
	const said = String(error?.message ?? '').replace(/[.\s]+$/, '');
	switch (error?.kind) {
		case 'busy': return 'Another tab of this page has the game or a copy of the maps open. Close it, then try deleting again.';
		case 'storage': return `${said}. Close other tabs of this page and try again.`;
		default: return `${file} could not be deleted: ${said}`;
	}
}

/**
 * The line of one download, from the worker's progress messages ({ file, done, total, index, count, doneAll, totalAll }): feed() takes each one, and the numbers (the meter) begin again when the
 * message is for another map.  text(ahead) is detailsText of what is known, '' before the first message; fraction(overall) is how much of the map (or of all the maps) has come, null before it.
 */
export function progressLine({ now } = {}) {
	const meter = createMeter({ now });
	let last = null;
	return {
		feed(data) {
			if (data.file !== last?.file) meter.reset();
			last = data;
			meter.add(data.done, data.total);
		},
		text: (ahead = false) => (last ? detailsText(meter.read(), { file: last.file, index: last.index, count: last.count, ahead }) : ''),
		fraction: (overall = false) => (last ? (overall ? last.doneAll / last.totalAll : last.done / last.total) : null),
		clear() {
			meter.reset();
			last = null;
		},
	};
}

/**
 * What the game's dialog says of a download that it asked for: two lines at most, 28 characters each (the dialog shows the sentence under its own two lines and a blank one, and a longer one runs out
 * of the frame and over "Press START to Continue").  What the error said is not in it: the page puts that in the log (map-download-game.js).
 */
const GAME_SENTENCES = {
	network: () => 'The connection failed.\r\nPick it again to go on.',
	bytes: () => 'The server sent wrong bytes.\r\nTry again later.',
	// (with the figures that the worker gave from the browser, the room that is left of what the site may keep; without them, in general words)
	room: ({ quota, usage }) => `${Number.isFinite(quota) && Number.isFinite(usage) ? `${formatSize(Math.max(0, quota - usage))} of ${formatSize(quota)} free.` : 'No room in the browser.'}\r\nDelete maps you do not play.`,
	small: ({ quota }) => (Number.isFinite(quota) ? `This site may keep ${formatSize(quota)}.\r\nThe map needs more room.` : 'The browser keeps too little\r\nfor this map.'),
	header: () => 'That is not a map of this\r\nbuild. It was removed.',
	storage: () => 'The storage failed. Close\r\nother tabs, pick it again.',
	stopped: () => 'Stopped. Pick the map again\r\nto go on.',
	busy: () => 'Another tab is downloading\r\nmaps. Close it, pick again.',
};
const GAME_SENTENCE_OTHERWISE = 'The download failed.\r\nPick the map again.';

/**
 * A sentence for a failed download (a DownloadError of map-download-core.js, or 'busy' for a tab that holds the storage): what happened, and what to do.  `where` is for a download that was not
 * started by the Download button: true for one that the game asked for (map-download-game.js: the player reads it in the game's dialog, in GAME_SENTENCES' two short lines, and tries again by
 * picking the map again), 'play' for the one that Play started (the player tries again by pressing Play).
 */
export function messageFor(error, where = false) {
	if (where === true) return GAME_SENTENCES[error?.kind]?.(error) ?? GAME_SENTENCE_OTHERWISE;
	const said = String(error?.message ?? '').replace(/[.\s]+$/, '');
	const again = where === 'play' ? 'press Play again' : where ? 'pick the map again' : 'press Download again';
	switch (error?.kind) {
		case 'network': return `${said}. Check the connection and ${again}: it continues where it stopped.`;
		case 'bytes': return `${said}. The server sent bytes that this page does not expect, so they were not kept. Try again later.`;
		case 'room': return `${said}. Free some space (the saved data of sites you do not use, or maps you do not play) and ${again}.`;
		case 'small': return `${said}. This browser lets the site keep too little for it, even without the other maps. Use another browser that allows more storage.`;
		case 'header': return `${said}. The file was removed. The server may hold a map of another build of the game.`;
		case 'storage': return `${said}. Close other tabs of this page and ${again}.`;
		case 'stopped': return where === 'play' ? 'Stopped. Press Play to continue where it stopped.' : where ? 'Stopped. Pick the map again to continue where it stopped.' : 'Stopped. Press Download to continue where it stopped.';
		case 'busy': return `Another tab of this page has the game or a copy of the maps open. Close it, then ${again}.`;
		default: return `The download failed: ${said}`;
	}
}
