// Puts EmuShell around OpenCE's game, from outside OpenCE's launcher (app.js and its scripts, which the page runs as OpenCE wrote them).  app.js shows #game, loads halo.js and then, just before
// it starts the game, hands the options of the game to window.HaloP2P.attach(options); after the game's module exists it hands that to window.HaloNet.attach(module).  This module wraps those
// two calls:
//
//   - at HaloP2P.attach the shell is built (createCanvasShell: its stage goes into #game, the canvas into its frame, before halo.js gives the canvas to the game's thread), OpenCE's own toolbar
//     (Fullscreen, Quit) is hidden, the options are wrapped so that the shell stops when the game ends (game-hooks.js), and they get the handler for a map that the game asks for (haloMapDownload;
//     port/web/src/web_map_download.h, map-download-game.js), which an engine that has none never calls;
//   - at HaloNet.attach the game's module is kept, for the frame count that the FPS counter shows, and for the game's own settings and pause (settings-link.js): an engine that has the setting
//     mailbox (port/web/src/web_settings.h; OpenCE's own build has none) gets their rows in the game bar (rows.js), its key and mouse screens and How to play (halo-keys.js), and a game played alone is paused while the page is hidden (auto-pause.js).
//
// It also has the launcher's line about the game data looked at against the files in the storage (data-guard.js), which the launcher takes on the word of a sign that the importer wrote last, and
// the list of the maps that the site offers for download (map-download.js), for a player with no disc image.
//
// Whatever goes wrong here leaves OpenCE's page as it is: a shell that cannot be loaded means this module is not run at all (it imports it), and one that cannot be built is logged and
// the game starts as it does on OpenCE's own page, with its toolbar.

import { createCanvasShell } from './shell/canvas-shell.js';
import { endGame, watchCrashes, wrapGameOptions } from './game-hooks.js';
import { haloShell, moveLayers, webFrames } from './shell-config.js';
import { settingsLink } from './settings-link.js';
import { haloRows } from './rows.js';
import { haloKeys } from './halo-keys.js';
import { savedData } from './saved-data.js';
import { autoPause } from './auto-pause.js';
import { dataGuard } from './data-guard.js';
import { domUi, mapDownload } from './map-download.js';
import { domPanel, gameMapDownload } from './map-download-game.js';
import { menuSpy } from './menu-spy.js';
import { menuToggle } from './menu-toggle.js';
import { browserFold } from './browser-fold.js';
import { serverLabels } from './servers-labels.js';
import { launcherWords } from './launcher-words.js';
import { framedPage } from './framed-page.js';
import { tooltips } from './tooltips.js';
import { titleKeeper } from './title-keeper.js';

const SAVED_LISTING_MS = 5000;        // how often the saved files are listed again while the game runs
// the saved games and the game's settings, which the Saved Data page lists, exports, imports and forgets (saved-data.js).  What the game had open when the page was last used (a forget, an import) is finished now,
// as the page loads and before the game can start: the game holds a saved game open while it runs
const saved = savedData();
saved.finishPending().catch((error) => console.error('the saved data could not be finished:', error));
let stamp = null;          // OpenCE's version.json, for About
let labels = null;          // the buttons of the Servers list (servers-labels.js), which say why they cannot join once the stamp has the network versions
let game = null;            // the game's module, once the page has it
let built = false;

// the network versions of this build, as the list of servers needs them to say why a server of another version cannot be joined: null while version.json has not come
const networkVersions = () => (Number.isInteger(stamp?.network_version)
	? { current: stamp.network_version, minimum: Number.isInteger(stamp.network_version_min) ? stamp.network_version_min : stamp.network_version } : null);

fetch('version.json', { cache: 'no-cache' }).then((response) => response.json()).then((json) => {
	stamp = json;
	labels?.update();
}, () => {});

// the rows have other values (the game's own Settings screens changed a setting): the panel draws them again, and the sliders move (a slider is not drawn again)
function redraw(shell) {
	shell.bar.refresh();
	for (const row of document.querySelectorAll('.prange')) row.sync?.();
}

function buildShell(options) {
	built = true;
	const frames = webFrames(() => game);
	const canvas = document.getElementById('canvas');
	const link = settingsLink(() => game);
	let shell = null;
	const rows = haloRows(link, { onNotKept: () => shell?.toast('That setting could not be saved: it stays for this session.', 3500), saved });
	// (the key screens and How to play: the game's bindings are its settings, written through the same link)
	const keys = haloKeys({ link, onNotKept: () => shell?.toast('That key could not be saved: it stays for this session.', 3500) });
	shell = createCanvasShell(haloShell({ canvas, mount: document.getElementById('game'), frames, stamp, rows, keys, saved }));
	moveLayers(shell.el.frame);
	shell.show();
	shell.start();
	document.getElementById('toolbar').hidden = true;
	// (what is started for the game stops when it ends)
	// (the saved files are listed now, and again now and then while the game runs, as it writes them: the panel is drawn again when the list is not the one that it shows)
	let listed = '';
	const list = () => saved.refresh().then((files) => {
		const now = JSON.stringify(files);
		if (now !== listed) { listed = now; redraw(shell); }
	}, () => {});
	list();
	const listing = setInterval(list, SAVED_LISTING_MS);
	const stops = [rows.watch(() => redraw(shell)), () => clearInterval(listing), autoPause({ element: canvas, link, toast: (text) => shell.toast(text, 3000) })];
	let over = false;
	wrapGameOptions(options, () => {
		over = true;
		endGame({ shell, stops });
	});
	// (a crash is told to nobody by Emscripten: the page's own sheet says it, and the sound, which plays on from the page, is stopped)
	watchCrashes(window, () => {
		if (over) return;
		shell.kit?.audio?.ctx?.suspend?.();
		options.haloMessage(3, 'The game stopped because of an error in it. Reload the page to play again. The log below says what the error was.');
	});
	// (for the page's own checks, wasm/shell-check.mjs: the shell, the options the game was given, the frame count, the game's module, the link to its settings and the saved data)
	window.emupediaHalo = { shell, options, frames, game: () => game, link, saved };
}

// the launcher's line about the game data is looked at against the files (data-guard.js): a copy that was cut short must not pass for the data
try {
	const status = document.getElementById('data-status');
	if (status && typeof globalThis.refreshData === 'function') {
		dataGuard({
			status, refresh: () => globalThis.refreshData(),
				// (a page that offers the maps for download says to download them again; the other says to choose the disc image again)
				remedy: () => (document.getElementById('download-block')?.hidden === false ? 'download the maps again' : 'choose your disc image of Halo: Combat Evolved for the Xbox again'),
			observe: (node, fn) => {
				const observer = new MutationObserver(fn);
				observer.observe(node, { childList: true, characterData: true, subtree: true });
				return () => observer.disconnect();
			},
		});
	} else {
		console.error('OpenCE\'s #data-status or refreshData() is not there: the game data is not looked at again');
	}
} catch (error) {
	console.error('the game data could not be watched:', error);
}

// the launcher's menu says which screen is on the page as it is scrolled (menu-spy.js); a failure here leaves the menu as it is
try {
	menuSpy(document);
} catch (error) {
	console.error('the menu could not follow the scroll:', error);
}

// in a narrow window the menu is a list that the button in the masthead opens (menu-toggle.js); a failure here leaves the menu as it is
try {
	menuToggle(document);
} catch (error) {
	console.error('the button of the menu could not be started:', error);
}

// the row "This browser" of Ready to play opens the browser's checks under it, and has them open for a browser that cannot run the game (browser-fold.js); a failure here leaves the checks shut
try {
	browserFold(document);
} catch (error) {
	console.error('the checks of This browser could not be watched:', error);
}

// two lines of OpenCE's launcher that the page made untrue are said right (launcher-words.js): the one about the game data, which does not send the player to a disc image while the maps are offered
// for download, and the note that points at This browser; a failure here leaves OpenCE's words
try {
	launcherWords(document);
} catch (error) {
	console.error('the words of the launcher could not be put right:', error);
}

// a launcher that another page frames cannot start the game, and OpenCE's words blame the browser and say to reload: the page says it is the frame and offers a tab of its own (framed-page.js);
// a failure here leaves OpenCE's words
try {
	framedPage(document);
} catch (error) {
	console.error('the words about a frame could not be put right:', error);
}

// the tab says Halo: Combat Evolved while the game runs too: the game's window is called Halo, and the SDL port makes that the title of the page (title-keeper.js); a failure here leaves the title as the game makes it
try {
	titleKeeper(document);
} catch (error) {
	console.error('the title could not be kept:', error);
}

// what has a title shows it in a tooltip of the page's own look, not the browser's (tooltips.js); a failure here leaves the browser's tooltips
try {
	tooltips(document);
} catch (error) {
	console.error('the tooltips could not be started:', error);
}

// the buttons of the Servers list say Join server, where OpenCE's servers.js writes Play here, and the title of one that cannot join a server of another network version says so, with the versions
// that this build supports (servers-labels.js); a failure here leaves OpenCE's words
try {
	labels = serverLabels(document, undefined, { versions: networkVersions });
} catch (error) {
	console.error('the buttons of the servers could not be renamed:', error);
}

// the maps that the site offers for download (maps.json) are listed in the launcher's Game data panel, for a player with no disc image (map-download.js).  A site with no maps.json has no
// block, and a failure here leaves the launcher as it is.
try {
	if (document.getElementById('download-block') && typeof globalThis.refreshData === 'function' && window.HaloMapStorage?.lock) {
		mapDownload({
			ui: domUi(document),
			manifestUrl: new URL('maps.json', document.baseURI).href,
			query: new URLSearchParams(location.search).get('map'),
			loadManifest: async () => {
				const response = await fetch('maps.json', { cache: 'no-cache' });
				return response.ok ? response.json() : null;
			},
			getRoot: () => navigator.storage.getDirectory(),
			lock: () => window.HaloMapStorage.lock(window.HaloMapStorage.GUARD),
			persist: async () => {
				try {
					await navigator.storage?.persist?.();
				} catch {
					// (the browser keeps the maps or does not: the download goes on)
				}
			},
			startWorker: () => new Worker('map-download-worker.js', { type: 'module' }),
			refresh: () => globalThis.refreshData(),
			// (the launcher's line about the data changes when Delete data takes the maps or an import brings them: the list reads the maps again)
			watch: (fn) => {
				const observer = new MutationObserver(fn);
				observer.observe(document.getElementById('data-status'), { childList: true, characterData: true, subtree: true });
				return () => observer.disconnect();
			},
		}).catch((error) => console.error('the map download could not be started:', error));
	}
} catch (error) {
	console.error('the map download could not be started:', error);
}

// the maps that the game asks for while it runs (a lobby pick, a game that is joined) and whose files are not in the storage (map-download-game.js): the handler goes on the game's options at
// HaloP2P.attach, below.  The progress is shown in a panel of the page's own (#map-progress: a bar, the line and Cancel).  A failure here leaves the game as it is.
let mapsForGame = null;
try {
	if (window.HaloMapStorage?.lock) {
		mapsForGame = gameMapDownload({
			manifestUrl: new URL('maps.json', document.baseURI).href,
			loadManifest: async () => {
				const response = await fetch('maps.json', { cache: 'no-cache' });
				return response.ok ? response.json() : null;
			},
			lock: () => window.HaloMapStorage.lock('opence-map-download'),
			startWorker: () => new Worker('map-download-worker.js', { type: 'module' }),
			panel: domPanel(document),
		});
	}
} catch (error) {
	console.error('the maps that the game asks for could not be downloaded:', error);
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
		// (the engine asks the page for the map of a level named at start-up in its first moments, which can be before createHalo has answered and HaloNet.attach, below, has run: the handler is on
		// the options that become the game's module, which are given here, before the game is made, and is there when it asks; port/web/src/web_map_download.h)
		if (mapsForGame) options.haloMapDownload = (name, report, ahead) => mapsForGame.request(name, report, ahead);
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

// (the wrappers are in: coi-zero.js starts the game that ?coi=0&play asks for now, and not before, so that the game bar is built around it)
window.haloBootReady = true;
