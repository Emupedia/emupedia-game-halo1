// What the page tells the shell (wasm/shell, createCanvasShell in its web/canvas-shell.js) about the game: its name and About, that it draws in a worker (so no screen effects, and its
// own count of frames), that it locks the pointer and plays through SDL, and the keys to ask the browser for in fullscreen.

import { MOUSE_BUTTONS } from './halo-keys.js';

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
  <p>The first-person shooter by Bungie, from the Xbox. This page runs OpenCE, the decompilation of its Xbox build (01.01.14.2342) ported to the web, as OpenCE made it. The game's maps are kept in this browser: nothing is uploaded.</p>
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

const MOUSE_NAMES = new Set(MOUSE_BUTTONS.map(({ key }) => key));
const ARROWS = new Set(['Up', 'Down', 'Left', 'Right']);

// under the picture of the mouse in How to play
const MOUSE_NOTE = 'Move the mouse to look around. A click on the game captures the mouse.';

// where the touch controls are (touch.js, OpenCE's: a stick on the left, the controller's buttons, and the rest of the screen a swipe that turns the view), while Show controls, in Controls, lets them show
const TOUCH = '<section class="how-sec"><h3>Touch screen</h3><p class="how-note">Drag the stick on the left to move, and swipe on the rest of the screen to look around. The buttons at the edges are the controller\'s, named for what they do: fire, jump, reload, melee and the others.</p></section>';

/**
 * How to play, the game's own part (the shell's `bar.menu.howTo`; its `kit` is described in wasm/shell/README.md): the movement keys as the keys of a keyboard, WASD and the arrows each as a
 * cluster of its own (a mouse button is the Mouse section's), then Jump and Crouch beside them; the shell lists the rest of the actions by their groups below.  What the player has bound is what is drawn.
 */
export const haloHowTo = {
	keyboard(kit) {
		const key = (action, arrows) => {
			const name = kit.keysOf(action).find((other) => !MOUSE_NAMES.has(other) && (arrows === undefined || ARROWS.has(other) === arrows));
			return name ? [action, name] : null;
		};
		const movement = (arrows) => {
			const at = { up: key('controls.move_forward', arrows), down: key('controls.move_backward', arrows), left: key('controls.strafe_left', arrows), right: key('controls.strafe_right', arrows) };
			if (!Object.values(at).some(Boolean)) return '';
			return kit.row(kit.cluster(at), at.left || at.right ? 'Move forward and back, and strafe left and right' : 'Move forward and back');
		};
		const jumps = [key('controls.jump'), key('controls.crouch')];
		return movement(false) + movement(true) + (jumps.some(Boolean) ? kit.row(kit.caps(jumps), 'Jump and crouch') : '');
	},
	mouseNote: MOUSE_NOTE,
	more: (kit) => (kit.touchOff ? '' : TOUCH),
};

const FORGET_QUESTION = 'Delete the saved games and the settings that this browser keeps for Halo?\n\nThe maps that were downloaded stay.';
const FORGET_TITLE = 'Delete the saved games and the settings that this browser keeps for the game. The downloaded maps stay.';

/**
 * The options of createCanvasShell for the page: canvas, mount (where the stage goes: #game), frames (webFrames) and stamp (OpenCE's version.json, or null).  effects: false, because the game draws in a
 * worker and the page cannot copy its canvas.  rows is the game's own settings as rows of the bar (haloRows in rows.js), or none: the bar is then the shell's own, which is all that an engine without
 * the setting mailbox (OpenCE's own build) can have.  keys is the provider of the game's key bindings (haloKeys in halo-keys.js) for the key screens and How to play, or none.  saved is the saved data (saved-data.js) for the Saved Data page's Export, Import and Forget, or none.
 */
export function haloShell({ canvas, mount, frames, stamp, rows = null, keys = null, saved = null }) {
	const menu = rows && keys ? { ...rows.menu, howTo: haloHowTo } : rows?.menu;
	return {
		id: 'halo',
		canvas,
		mount,
		frames,
		effects: false,
		sdl: true,
		capture: true,
		fullscreenKeys: ['Escape'],
		stage: { label: 'Halo: Combat Evolved', about: aboutHtml(stamp), ...(saved ? { texts: { 'b-forget': { title: FORGET_TITLE } } } : {}) },
		...(keys ? { keys } : {}),
		// (Export, Import and Forget on the Saved Data page: the saved games and the game's settings, not the maps)
		...(saved ? { forget: { confirm: FORGET_QUESTION, clear: () => saved.clear() } } : {}),
		bar: { about: { label: 'About Halo', help: 'What this page runs, and which build.' }, ...(rows ? { menu } : {}), ...(saved ? { data: saved } : {}) },
	};
}
