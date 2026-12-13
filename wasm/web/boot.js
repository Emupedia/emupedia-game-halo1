// Puts EmuShell around OpenCE's game, from outside OpenCE's launcher (app.js and its scripts, which the page runs as OpenCE wrote them).  app.js shows #game, loads halo.js and then, just before
// it starts the game, hands the options of the game to window.HaloP2P.attach(options); after the game's module exists it hands that to window.HaloNet.attach(module).  This module wraps those
// two calls:
//
//   - at HaloP2P.attach the shell is built (createCanvasShell: its stage goes into #game, the canvas into its frame, before halo.js gives the canvas to the game's thread), OpenCE's own toolbar
//     (Fullscreen, Quit) is hidden, and the options are wrapped so that the shell stops when the game ends (game-hooks.js);
//   - at HaloNet.attach the game's module is kept, for the frame count that the FPS counter shows.
//
// Whatever goes wrong here leaves OpenCE's page as it is: a shell that cannot be loaded means this module is not run at all (it imports it), and one that cannot be built is logged and
// the game starts as it does on OpenCE's own page, with its toolbar.

import { createCanvasShell } from './shell/canvas-shell.js';
import { endGame, wrapGameOptions } from './game-hooks.js';
import { haloShell, moveLayers, webFrames } from './shell-config.js';

let stamp = null;           // OpenCE's version.json, for About
let game = null;            // the game's module, once the page has it
let built = false;

fetch('version.json', { cache: 'no-cache' }).then((response) => response.json()).then((json) => { stamp = json; }, () => {});

function buildShell(options) {
	built = true;
	const frames = webFrames(() => game);
	const shell = createCanvasShell(haloShell({ canvas: document.getElementById('canvas'), mount: document.getElementById('game'), frames, stamp }));
	moveLayers(shell.el.frame);
	shell.show();
	shell.start();
	document.getElementById('toolbar').hidden = true;
	wrapGameOptions(options, () => endGame({ shell }));
	// (for the page's own checks, wasm/shell-check.mjs: the shell, the options the game was given, the frame count and the game's module)
	window.emupediaHalo = { shell, options, frames, game: () => game };
}

const p2p = window.HaloP2P;
if (p2p && typeof p2p.attach === 'function') {
	const attach = p2p.attach.bind(p2p);
	p2p.attach = (options) => {
		if (!built) {
			try {
				buildShell(options);
			} catch (error) {
				console.error('the game bar could not be built; the game starts without it:', error);
			}
		}
		return attach(options);
	};
} else {
	console.error('OpenCE\'s window.HaloP2P is not there: the game starts without the game bar');
}

const net = window.HaloNet;
if (net && typeof net.attach === 'function') {
	const attach = net.attach.bind(net);
	net.attach = (module) => {
		game = module;
		return attach(module);
	};
}
