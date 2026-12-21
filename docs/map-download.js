// The launcher's side of the map download: a list of the maps that the site's manifest (maps.json) has, with the ones in the browser's storage marked, a button that downloads the ones the player
// ticks, and, for the map that ?map= names, a button that gets what Play lacks.  The work is done by a worker (map-download-worker.js) that this module starts; this module holds the lock on the
// storage while it runs, as an import does, shows the progress, and asks OpenCE's launcher to look at the storage again (its refreshData) once, at the end.
//
// It does not touch OpenCE's launcher otherwise: not #data-status (data-guard.js reads that line), not #play-note, not the Play button's click.  It does not start the game: a download takes
// longer than a click's user activation lasts, and the game's sound and pointer lock want one, so the page says to press Play.  With no maps.json in the site it does nothing at all.
//
// mapDownload(env) is written against `env.ui`, a small adapter, so that all of it is tested without a page (wasm/test/map-download.test.mjs); domUi(document) is the real one.

import { haveMaps } from './map-download-core.js';
import { chosenText, deleteFailedText, deleteQuestion, deletedText, filesToFetch, listRows, messageFor, needsText, playFirstText, progressLine, statusText } from './map-download-view.js';
import { parseManifest } from './map-manifest.js';

const everyOf = (fn, ms) => {
	const id = setInterval(fn, ms);
	return () => clearInterval(id);
};

/**
 * Starts the download list.  env: ui (the adapter below), now() (the clock of the speed and time left; the page's own by default), every(fn, ms) (runs fn each ms, answers a function that ends it), manifestUrl (the address of maps.json, which the maps' bases are relative to), query (the address's ?map=, or null), loadManifest() (the
 * value of maps.json, or null when the site has none), getRoot() (the private storage's root), lock() (answers a function that releases the lock on the maps; rejects when another tab holds it),
 * persist(), startWorker() (a Worker of map-download-worker.js), refresh() (OpenCE's refreshData), watch(fn) (calls fn when the launcher's line about the data changes, as a Delete data or an import changes it), stopGraceMs (how long a Stop waits for the worker before it ends it), log(line).  Answers null when there is no manifest, else { stop }.
 */
export async function mapDownload({ ui, manifestUrl, query, loadManifest, getRoot, lock, persist = async () => {}, startWorker, refresh, watch = () => () => {}, stopGraceMs = 5000, now, every = everyOf, log = (line) => console.warn(line) }) {
	let raw, manifest;
	try {
		raw = await loadManifest();
		if (!raw) return null;
		manifest = parseManifest(raw);
	} catch (error) {
		log(`the maps cannot be listed for download: ${error?.message ?? error}`);
		return null;
	}

	let have = new Set();
	let busy = false;
	let worker = null;
	let rejectRun = null;               // ends the download that is running, as an error
	const look = async () => {
		try {
			have = await haveMaps({ root: await getRoot(), manifest });
		} catch (error) {
			log(`the maps in the storage could not be looked at: ${error?.message ?? error}`);
		}
	};
	const paint = () => {
		ui.show(listRows(manifest, have));
		ui.setStatus(statusText(manifest, have));
		const chosen = ui.chosen();
		ui.setChosen(chosenText(manifest, have, chosen), !busy && filesToFetch(manifest, have, chosen).length > 0);
		// with no menus the launcher would say its data is "needed first" and keep Play shut: Play fetches them (and the map of ?map=), so the row that offers the same is not shown
		const first = playFirstText(manifest, have, query);
		ui.setPlayFirst(first);
		const needs = needsText(manifest, have, query);
		ui.setNeeded(needs.files.length && !first ? needs.text : null);
	};

	// one download of `names` (files of the manifest): the lock, the worker, and then what the player is told.  `play` is for the one that Play started, which ends by starting the game (a click on
	// Play, once the launcher has looked at the maps again and is ready to start it) when the maps came, and otherwise says to press Play again.
	const run = async (names, { play = false } = {}) => {
		if (busy || !names.length) return;
		let startAfter = false;
		busy = true;
		ui.setBusy(true, play);
		let release = null, ran = false, stopLooking = null;
		// (the line is looked at again each half second, so that a download that gets no bytes says so)
		const line = progressLine({ now });
		const showLine = () => {
			const text = line.text();
			if (text) ui.setProgress(text, line.fraction(true));
		};
		try {
			try {
				release = await lock();
			} catch (error) {
				// (a lock that another tab holds says so; a browser that has no locks says that)
				throw Object.assign(new Error(error?.message ?? 'the storage cannot be locked'), { kind: /busy/i.test(error?.message ?? '') ? 'busy' : 'error' });
			}
			await persist();
			ran = true;
			stopLooking = every(showLine, 500);
			const result = await new Promise((resolve, reject) => {
				rejectRun = reject;
				worker = startWorker();
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') {
						line.feed(data);
						showLine();
					} else if (data.type === 'done') resolve(data);
					else if (data.type === 'error') reject(Object.assign(new Error(data.message), { kind: data.kind }));
				};
				worker.onerror = (event) => reject(new Error(event?.message || 'the worker failed'));
				worker.postMessage({ type: 'download', manifest: raw, manifestUrl, names });
			});
			if (play) {
				startAfter = true;
				ui.setProgress('Starting the game...', null);
			} else {
				ui.setProgress(result.fetched.length ? `Downloaded ${result.fetched.length} ${result.fetched.length === 1 ? 'map' : 'maps'}. The maps are ready: press Play.` : 'Nothing new to download.', null);
			}
		} catch (error) {
			ui.setProgress(messageFor(error, play ? 'play' : false), null);
		} finally {
			stopLooking?.();
			worker?.terminate();
			worker = null;
			rejectRun = null;
			await release?.();
			await look();
			busy = false;
			ui.setBusy(false);
			if (ran) {
				try {
					await refresh();
				} catch (error) {
					log(`the launcher could not look at the maps again: ${error?.message ?? error}`);
				}
			}
			paint();
			if (startAfter) ui.startGame();
		}
	};

	// Delete, for a map that is there: asked first, under the lock that a download and an import hold, and done by the worker, which can write the sign that names the maps (a page cannot): the file and
	// the sign's name for it go.  A game or a tab that has the file open makes it fail, and the file stays.  Then the launcher is asked to look at the storage again, as after a download.
	const remove = async (file) => {
		if (busy || !manifest.maps.has(file) || !ui.confirm(deleteQuestion(manifest, file))) return;
		busy = true;
		ui.setBusy(true);
		let release = null, removed = false;
		try {
			try {
				release = await lock();
			} catch (error) {
				throw Object.assign(new Error(error?.message ?? 'the storage cannot be locked'), { kind: /busy/i.test(error?.message ?? '') ? 'busy' : 'error' });
			}
			await new Promise((resolve, reject) => {
				worker = startWorker();
				worker.onmessage = ({ data }) => {
					if (data.type === 'deleted') resolve(data);
					else if (data.type === 'error') reject(Object.assign(new Error(data.message), { kind: data.kind }));
				};
				worker.onerror = (event) => reject(new Error(event?.message || 'the worker failed'));
				worker.postMessage({ type: 'delete', manifest: raw, manifestUrl, name: file });
			});
			removed = true;
			ui.setProgress(deletedText(manifest, file), null);
		} catch (error) {
			ui.setProgress(deleteFailedText(error, file), null);
		} finally {
			worker?.terminate();
			worker = null;
			await release?.();
			await look();
			busy = false;
			ui.setBusy(false);
			if (removed) {
				try {
					await refresh();
				} catch (error) {
					log(`the launcher could not look at the maps again: ${error?.message ?? error}`);
				}
			}
			paint();
		}
	};

	await look();
	ui.reveal();
	ui.onChoose(paint);
	// the list follows the launcher: Delete data takes the maps and an import brings them without this module knowing, and the launcher's line says so (nothing is read while a download runs: its end reads)
	watch(async () => {
		if (busy) return;
		await look();
		if (!busy) paint();
	});
	ui.onDownload(() => run(filesToFetch(manifest, have, ui.chosen())));
	ui.onNeeded(() => run(needsText(manifest, have, query).files));
	// Play with no menus (the page stops the click that the launcher would refuse): what it needs comes first, and the game starts when it is here
	ui.onPlay(() => run(playFirstText(manifest, have, query)?.files ?? [], { play: true }));
	// Stop: the worker ends the download after the chunk it is on.  A worker that waits for a connection that has gone quiet cannot see it, so after a while it is ended, and the browser
	// closes the file it was writing with it; what was verified stays in the partial file.
	const stop = () => {
		const stopping = worker;
		if (!stopping) return;
		stopping.postMessage({ type: 'stop' });
		setTimeout(() => {
			if (worker === stopping && rejectRun) {
				stopping.terminate();
				rejectRun(Object.assign(new Error('stopped'), { kind: 'stopped' }));
			}
		}, stopGraceMs);
	};
	ui.onStop(stop);
	ui.onDelete(remove);
	paint();
	return { stop };
}

// ---- the real adapter

const GROUPS = { menus: 'Menus', multiplayer: 'Multiplayer', campaign: 'Campaign' };
const BUSY_CONTROLS = ['image-input', 'folder-input', 'delete-data', 'play', 'download-start', 'download-needed-start'];
const BUSY_LABELS = ['image-label', 'folder-label'];
const PLAY_WAITS = 'The maps are still coming. Wait until they are ready, or press Stop.';
// what OpenCE's launcher (app.js's updatePlay) writes under the rows while it has no data: said instead while Play fetches the menus
const LAUNCHER_NEEDS_DATA = 'The game data is needed first.';

/** The adapter over the page's elements (the ids are in index.html's download block and in the Ready to play panel). */
export function domUi(document) {
	const $ = (id) => document.getElementById(id);
	const ticked = new Set();
	const handlers = {};
	let held = [];                       // what setBusy(true) disabled, to be given back
	let busy = false;
	let forPlay = false;                 // the download that runs was started by Play: its progress and Stop are in the Ready to play panel too
	let playFirst = null;                // { value, note } while Play fetches the menus first (setPlayFirst), else null
	let starting = false;                // the click that starts the game, which is not the one that Play-first takes over
	// the launcher enables Play again whenever it looks at the data (a joined server does, for one); a click then would only fail with its "Map storage is busy", so it is stopped here, and says why
	const playWaits = (event) => {
		if (!(event.target instanceof Element) || !event.target.closest('#play')) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		showProgress(PLAY_WAITS, null);
	};
	// a click on Play while the browser has no menus is not the launcher's: it would refuse (nothing to play), so the page takes it, ahead of the launcher's own listener
	const playClick = (event) => {
		if (!playFirst || busy || starting || !(event.target instanceof Element) || !event.target.closest('#play')) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		handlers.play?.();
	};
	document.addEventListener('click', playClick, true);
	const span = (className, text) => Object.assign(document.createElement('span'), { className, textContent: text });

	// What the launcher writes about the data while it has none ("Needed first", the note, Play shut) is put right, whenever it has written it (after a look at the data, an import, the checks): the row
	// says what Play does, the note does not say "needed first" (and says nothing in its place), and Play can be pressed when the browser runs the game and nothing holds the storage.  It writes only what differs, so that its own writes
	// do not set it off again; and it leaves the launcher alone while the browser cannot run the game (that is the launcher's to say) and while the game runs.
	const putPlayRight = () => {
		if (!playFirst || !$('summary-browser').classList.contains('good') || $('launcher').hidden) return;
		const row = $('summary-data'), value = $('summary-data-value'), note = $('play-note'), play = $('play');
		for (const state of ['good', 'bad']) if (row.classList.contains(state)) row.classList.remove(state);
		if (value.textContent !== playFirst.value) value.textContent = playFirst.value;
		// (the launcher's "needed first" goes, and nothing is said in its place: the row says what Play does; a joined server adds a sentence of its own, which stays)
		if (note.textContent.includes(LAUNCHER_NEEDS_DATA)) note.textContent = note.textContent.replace(LAUNCHER_NEEDS_DATA, '').trim();
		// (an import holds the storage and shuts these inputs; so does a download of this page, which keeps Play shut itself)
		if (play.disabled && !busy && !$('image-input').disabled) play.disabled = false;
	};
	const watching = new MutationObserver(putPlayRight);
	for (const [id, options] of [['summary-browser', { attributes: true, attributeFilter: ['class'] }], ['summary-data', { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true }],
		['play-note', { childList: true, characterData: true, subtree: true }], ['play', { attributes: true, attributeFilter: ['disabled'] }]]) watching.observe($(id), options);
	// the progress is in the Download maps block, and in the Ready to play panel too when Play started the download
	const showProgress = (text, fraction) => {
		$('download-progress').hidden = text === null;
		$('download-text').textContent = text ?? '';
		$('download-bar').parentElement.hidden = fraction === null;
		if (fraction !== null) $('download-bar').style.width = `${(100 * fraction).toFixed(1)}%`;
		const mirrored = forPlay && text !== null;
		$('download-play-progress').hidden = !mirrored;
		if (!mirrored) return;
		$('download-play-text').textContent = text;
		$('download-play-bar').parentElement.hidden = fraction === null;
		if (fraction !== null) $('download-play-bar').style.width = `${(100 * fraction).toFixed(1)}%`;
	};

	$('download-start').addEventListener('click', () => handlers.download?.());
	$('download-needed-start').addEventListener('click', () => handlers.needed?.());
	$('download-stop').addEventListener('click', () => handlers.stop?.());
	$('download-play-stop').addEventListener('click', () => handlers.stop?.());
	const ask = (text) => document.defaultView.confirm(text);

	return {
		// (the downloads are shown, and the controls for copying the maps out of a disc image or a folder, which do the same, are not: index.html's import-block)
		reveal() { $('download-block').hidden = false; $('import-block').hidden = true; },
		show(rows) {
			const list = $('download-list');
			list.replaceChildren();
			let group = null;
			for (const row of rows) {
				if (row.group !== group) {
					group = row.group;
					list.append(Object.assign(document.createElement('li'), { className: 'group', textContent: GROUPS[group] }));
				}
				const item = Object.assign(document.createElement('li'), { className: row.state });
				const label = document.createElement('label');
				if (row.state === 'missing') {
					const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: row.file, checked: ticked.has(row.file) });
					box.addEventListener('change', () => {
						if (box.checked) ticked.add(row.file);
						else ticked.delete(row.file);
						handlers.choose?.();
					});
					label.append(box);
				} else {
					ticked.delete(row.file);
				}
				label.append(span('map-name', row.label), span('map-size', row.size), span('map-state', row.state === 'ready' ? 'Ready' : ''));
				item.append(label);
				if (row.state === 'ready') {
					const button = Object.assign(document.createElement('button'), { type: 'button', className: 'danger delete', textContent: 'Delete', title: 'Delete this map from this browser. It can be downloaded again.' });
					button.setAttribute('aria-label', `Delete ${row.file}`);
					button.addEventListener('click', () => handlers.remove?.(row.file));
					item.append(button);
				}
				list.append(item);
			}
		},
		chosen: () => [...ticked],
		onChoose(fn) { handlers.choose = fn; },
		onDownload(fn) { handlers.download = fn; },
		onNeeded(fn) { handlers.needed = fn; },
		onPlay(fn) { handlers.play = fn; },
		onStop(fn) { handlers.stop = fn; },
		onDelete(fn) { handlers.remove = fn; },
		confirm: ask,
		setChosen(text, enabled) {
			$('download-start').textContent = text;
			$('download-start').disabled = !enabled;
		},
		setStatus(text) { $('download-status').textContent = text; },
		setProgress: showProgress,
		// (when it ends, the launcher writes its own row, note and button again: what it wrote while this was on was put over, and an import that brings the menus changes this after the launcher has written; updatePlay only draws what the launcher knows)
		setPlayFirst(info) {
			const was = playFirst;
			playFirst = info;
			if (info) putPlayRight();
			else if (was) document.defaultView.updatePlay?.();
		},
		// the launcher's Play, pressed for the player: the maps are there and the launcher has looked at them again, so it starts the game as it does for a click
		startGame() {
			starting = true;
			try {
				$('play').click();
			} finally {
				starting = false;
			}
		},
		setBusy(on, play = false) {
			busy = on;
			if (on) forPlay = play;
			$('download-stop').hidden = !on;
			$('download-play-stop').hidden = !(on && forPlay);
			if (on) document.addEventListener('click', playWaits, true);
			else document.removeEventListener('click', playWaits, true);
			for (const control of $('download-list').querySelectorAll('input, button')) control.disabled = on;
			if (on) {
				held = [...BUSY_CONTROLS.map($), ...BUSY_LABELS.map($)].filter((element) => element && !element.disabled && !element.classList.contains('disabled'));
				for (const element of held) {
					if (element.tagName === 'LABEL') element.classList.add('disabled');
					else element.disabled = true;
				}
			} else {
				for (const element of held) {
					if (element.tagName === 'LABEL') element.classList.remove('disabled');
					else element.disabled = false;
				}
				held = [];
			}
		},
		setNeeded(text) {
			$('download-needed').hidden = text === null;
			$('download-needed-start').textContent = text ?? '';
		},
	};
}
