// The game data that the page says it has is looked at once more.  OpenCE's launcher (app.js) takes the maps in the browser's storage as complete when the file maps/.complete is there: the
// importer (xiso-worker.js) writes it last, with the names of the files and their size together.  It does not look at the files again.  A copy that was cut short after an earlier, complete one
// (the old maps/.complete still standing, some map half written) is then taken for the game's data, and the game starts on it and stays black.
//
// This module looks at what the sign says: every file is there, they are as long together as the copy wrote, each map begins like a map, and the first map of the menus (ui.map) is among
// them.  When the page says "ready" and the files are not what the sign says, the sign is removed (so that the launcher, which asks again, says that there is no game data) and the line says what
// was wrong.  Only what is plainly wrong counts: a file that cannot be read now (the game has it open in another tab) is not taken for a damaged one.  OpenCE's page is not changed: this reads
// the line that its refreshData() writes, and calls refreshData() (a function of app.js's top level) once the sign is gone.

const HEADER = 0x800;       // a map begins with this many bytes of header (xiso-worker.js's MAP_HEADER_SIZE)
const CACHE_VERSION = 5;    // the Xbox's maps

/** Whether the first bytes of a file are those of an Xbox map: "head" and "foot" at the two ends of the header, and its cache version (the importer's own test, without the build). */
export function isMapHeader(bytes) {
	if (bytes.length < HEADER) return false;
	const tag = (offset) => String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return tag(0) === 'daeh' && tag(HEADER - 4) === 'toof' && view.getUint32(4, true) === CACHE_VERSION;
}

/**
 * Looks at the maps folder of the root (the browser's private storage) against the sign the importer wrote.  Answers { state: 'none' } when there is no sign (OpenCE's page says that itself),
 * { state: 'good' }, { state: 'damaged', reason } with the first thing found wrong, or { state: 'unknown' } when a file could not be looked at (it is in use): nothing is then taken from the player.
 */
export async function checkData(root) {
	let maps, sign;
	try {
		maps = await root.getDirectoryHandle('maps');
		sign = JSON.parse(await (await (await maps.getFileHandle('.complete')).getFile()).text());
	} catch {
		return { state: 'none' };
	}
	if (!sign || !Array.isArray(sign.files) || !sign.files.every((name) => typeof name === 'string') || !Number.isFinite(sign.bytes)) return { state: 'none' };

	const damaged = (reason) => ({ state: 'damaged', reason });
	if (!sign.files.includes('ui.map')) return damaged('ui.map is not among the files');
	let total = 0;
	for (const name of sign.files) {
		let file;
		try {
			file = await (await maps.getFileHandle(name)).getFile();
		} catch (error) {
			if (error && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')) return damaged(`${name} is missing`);
			return { state: 'unknown' };
		}
		total += file.size;
		if (!file.size) return damaged(`${name} is empty`);
		if (/\.map$/i.test(name)) {
			let head;
			try {
				head = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
			} catch {
				return { state: 'unknown' };
			}
			if (!isMapHeader(head)) return damaged(`${name} does not begin like a map`);
		}
	}
	if (total !== sign.bytes) return damaged(`the files hold ${total} bytes and the copy wrote ${sign.bytes}`);
	return { state: 'good' };
}

/**
 * Watches the data line of the launcher.  status: the element (#data-status); getRoot(): the private storage's root; refresh(): asks OpenCE's launcher to look at the storage again (its
 * refreshData); observe(node, fn): calls fn when the node's text changes, answers a function that stops it; log(text): where the finding goes; remedy(): what the player is to do about a damaged copy,
 * after the colon (choose the disc image again, or, on a page that offers the maps for download, download them again).  Looks once now, and again whenever the line
 * says ready (the launcher says so at the start, and after each copy).  Answers { check, stop }; check() is what a look does, and answers when it is done.
 */
export function dataGuard({ status, getRoot = () => navigator.storage.getDirectory(), refresh, observe, log = (text) => console.warn(text), remedy = () => 'choose your disc image of Halo: Combat Evolved for the Xbox again' }) {
	let running = null;     // the look that is going on, if one is
	let again = false;      // the line changed while it was: one more look follows it

	const look = async () => {
		try {
			do {
				again = false;
				if (!/ready\.$/.test(status.textContent)) continue;
				const root = await getRoot();
				const found = await checkData(root);
				if (found.state !== 'damaged') continue;
				log(`the game data in this browser is damaged: ${found.reason}`);
				try {
					await (await root.getDirectoryHandle('maps')).removeEntry('.complete');
				} catch {
					// (gone already: whoever did it did the same)
				}
				await refresh();
				status.textContent = `The game data in this browser is damaged (${found.reason}): ${remedy()}.`;
			} while (again);
		} catch (error) {
			log(`the game data could not be looked at: ${error && error.message ? error.message : error}`);
		}
	};

	const check = () => {
		if (running) {
			again = true;
			return running;
		}
		running = look().finally(() => { running = null; });
		return running;
	};

	const stop = observe(status, () => { check(); });
	check();
	return { check, stop };
}
