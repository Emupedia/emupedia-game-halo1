// What the page tells the shell (wasm/shell, createCanvasShell in its web/canvas-shell.js) about the game: its name and About, that it draws in a worker (so no screen effects, and its
// own count of frames), that it locks the pointer and plays through SDL, and the keys to ask the browser for in fullscreen.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text) => String(text).replace(/[&<>"']/g, (character) => ESCAPES[character]);

/**
 * The About block of the game bar, from OpenCE's version.json (the stamp: build, flavor, commit, network_version; null when there is none).  What the stamp says goes into the page as text:
 * nothing in it is HTML.  A value that is not there says unknown.
 */
export function aboutHtml(stamp) {
	const known = (value) => (value === undefined || value === null || value === '' ? 'unknown' : escape(value));
	const build = stamp?.build ? `${stamp.build}${stamp.flavor ? ` (${stamp.flavor})` : ''}` : stamp?.flavor ? `local (${stamp.flavor})` : null;
	const commit = stamp?.commit ? String(stamp.commit).slice(0, 12) : null;
	return `<section class="about-block" data-about="game">
  <img class="about-logo" src="halo-icon.png" width="88" height="88" alt="Halo: Combat Evolved">
  <h3>Halo: Combat Evolved</h3>
  <p>The first-person shooter by Bungie, from the Xbox. This page runs OpenCE, the decompilation of its Xbox build (01.01.14.2342) ported to the web, as OpenCE made it. It needs your own Xbox disc image of the game, which
  stays in this browser: nothing is uploaded.</p>
  <p>OpenCE is an unofficial fan project. It is not endorsed by or affiliated with Microsoft, Xbox Game Studios, Halo Studios or Bungie. Halo and Halo: Combat Evolved are trademarks of Microsoft Corporation.</p>
  <dl>
    <dt>Build</dt><dd>${known(build)}</dd>
    <dt>Commit</dt><dd>${known(commit)}</dd>
    <dt>Network version</dt><dd>${known(stamp?.network_version)}</dd>
  </dl>
</section>`;
}

/**
 * The game's own count of the frames it has shown: word 0 of the memory that OpenCE's page and game share (web_state(), port/web/src/web_shared.h), as app.js reads it.  getGame answers the
 * game's module (halo.js's), or null while there is none.  The count is 0 while there is no game, or while it has no web_state or memory to read.
 */
export function webFrames(getGame) {
	return () => {
		const game = getGame();
		if (!game || typeof game._web_state !== 'function' || !game.HEAPU32) return 0;
		return Number(game.HEAPU32[game._web_state() >> 2]) || 0;
	};
}

// What the page shows over the game, inside #game beside the canvas: the touch controls, the loading spinner and the invite link of a game hosted for the internet (OpenCE's), and the line for a map
// that the game asked for and is being downloaded (the page's own, map-download-game.js).
const LAYERS = ['touch', 'starting', 'invite', 'map-progress'];

/**
 * Moves those layers into the shell's frame.  The frame is what the shell's fullscreen button takes fullscreen (OpenCE's page takes #game, which holds them): anything that is outside it is not seen
 * then, which for the touch controls of a phone means no way to play.  They are found by their ids, as app.js and touch.js find them, so they work where they are put.  Answers the ids it moved.
 */
export function moveLayers(frame, doc = document) {
	const moved = [];
	for (const id of LAYERS) {
		const layer = doc.getElementById(id);
		if (!layer) continue;
		frame.append(layer);
		moved.push(id);
	}
	return moved;
}

/**
 * The options of createCanvasShell for the page: canvas, mount (where the stage goes: #game), frames (webFrames) and stamp (OpenCE's version.json, or null).  effects: false, because the game draws in a
 * worker and the page cannot copy its canvas.  rows is the game's own settings as rows of the bar (haloRows in rows.js), or none: the bar is then the shell's own, which is all that an engine without
 * the setting mailbox (OpenCE's own build) can have.
 */
export function haloShell({ canvas, mount, frames, stamp, rows = null }) {
	return {
		id: 'halo',
		canvas,
		mount,
		frames,
		effects: false,
		sdl: true,
		capture: true,
		fullscreenKeys: ['Escape'],
		stage: { label: 'Halo: Combat Evolved', about: aboutHtml(stamp) },
		bar: { about: { label: 'About Halo', help: 'What this page runs, and which build.' }, ...(rows ? { menu: rows.menu } : {}) },
	};
}
