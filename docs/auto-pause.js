// A game that is being played alone is paused when the page is hidden, and a click on the game takes it up again if it is the page that paused it.  The browser stops the frames of a hidden page, so the
// game stands still anyway, but it would go on the moment the page is shown, before the player is back (in the middle of a fight, with the page just brought to the front).  Paused it waits, and
// the click that a player makes on the game to take the mouse again (the shell's Capture mouse on click) goes on with it.  As in Half-Life and Quake II.
// The game does the deciding (port/web/src/web_settings.c): it pauses only a level that is played on this machine (not the main menu, a network game, a film or a cinematic), only one that is not paused
// already, and takes up only a pause that the page made, with no menu of the player's open: a pause that the player made is theirs to end.

import { PAUSE_ASK, PAUSE_STATE } from './settings-link.js';

const LOOKS = 15;               // how many times, 100 ms apart, the page looks for the game to say it is paused after the page is shown: the game answers with the first frame it shows

/**
 * target: where the page is shown or hidden (the document: the event is its own); element: the game's canvas; link: the settings link (askPause, pauseState); toast(text): a line over the game; delay:
 * ms between the click and the request to take the pause up (the game takes the click while it is paused: a click that went on with the game as it came would fire a shot, which the weapon takes from
 * the press and the release).  Returns a function that stops it.
 */
export function autoPause({ target = document, element, link, toast, schedule = (fn, ms) => setTimeout(fn, ms), delay = 60 }) {
	const changed = () => {
		if (target.hidden) {
			link.askPause(PAUSE_ASK.pause);
			return;
		}
		let looks = LOOKS;
		const look = () => {
			if (link.pauseState() === PAUSE_STATE.byPage) toast('Paused: click to continue');
			else if (--looks > 0 && !target.hidden) schedule(look, 100);
		};
		look();
	};
	const clicked = () => {
		schedule(() => {
			if (link.pauseState() === PAUSE_STATE.byPage) link.askPause(PAUSE_ASK.resume);
		}, delay);
	};
	target.addEventListener('visibilitychange', changed);
	element.addEventListener('click', clicked);
	return () => {
		target.removeEventListener('visibilitychange', changed);
		element.removeEventListener('click', clicked);
	};
}
