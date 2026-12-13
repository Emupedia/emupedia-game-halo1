#!/usr/bin/env node
// The page on the real engine, in a Chrome of its own (the shell's tools/lib/chrome.mjs): the launcher, the game started inside the shell, and what the game bar does for it.  A check for what a
// step changed, not a routine test: it needs the Xbox maps (assets/maps).  Chrome has a window, on a Windows desktop object of its own that is never shown (the shell's chrome.mjs does it, and
// the game bar's fullscreen can be tried there), and draws with the real graphics card: nothing opens on the screen of the person running it, nothing takes their focus, and the game is not drawn on
// the processor.  --software runs it in headless Chrome on SwiftShader instead, for a machine with no graphics card: that takes every core for the minutes it runs.
//
//   node wasm/shell-check.mjs [--site=dist/emupedia-halo] [--data=assets/maps] [--only=<text>] [--port=8731] [--timeout=<seconds the game may take to start>] [--fps=30] [--software]
// (the same options in the environment variable HALO_CHECK_ARGS, for a wrapper that passes none)
//
// It serves the site with OpenCE's tools/web_serve.py --as-github-pages (so that sw.js isolates the page, as it will on GitHub Pages) and the maps from a second port, and copies the maps into
// the page's storage once: the profile of Chrome is dist/shell-check-profile and stays, and so does the port, because the storage belongs to the origin.  The service worker's cache does not
// stay: it would give the page the site of the last run.  The cases share one running game, so they run in order (--only runs the ones whose name has the text, and the ones before them
// that they need are not run: use it for the cases from the first game one on after a full run).  --fps caps the frames that the game draws (its HALO_MAX_FPS, 0 for no cap): a check needs
// a few frames, not as many as the screen can show.  To have the run verified (the windows of the browser on the desktop of its own and none on the screen, the focus), start it with a wrapper that
// does that, such as a script that starts the command on a second Windows desktop and finds Chrome by its marker --halo-other-desktop, with SHELL_CHECKS_SAME_DESKTOP=1 in the environment.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './shell/tools/lib/chrome.mjs';

const wasm = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(wasm, '..');
// (the options come from the command line, and from HALO_CHECK_ARGS, separated by spaces: a wrapper that starts the check on a desktop of its own passes no arguments)
const args = [...process.argv.slice(2), ...(process.env.HALO_CHECK_ARGS ?? '').split(/\s+/).filter(Boolean)];
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const siteFolder = path.resolve(option('site') ?? path.join(repository, 'dist', 'emupedia-halo'));
const dataFolder = path.resolve(option('data') ?? path.join(repository, 'assets', 'maps'));
const only = option('only');
const PORT = Number(option('port') ?? 8731);
const START_SECONDS = Number(option('timeout') ?? 600);
const SOFTWARE = args.includes('--software');
const FPS = Number(option('fps') ?? 30);
// (the page passes ?set=NAME=value to the game as its setting, port/web/site/app.js; display.max_fps counts only with vsync off, which is HALO_NO_VSYNC)
const QUERY = FPS > 0 ? `?set=HALO_NO_VSYNC=1&set=HALO_MAX_FPS=${FPS}` : '';
const started = Date.now();
const say = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s] ${text}`);

// ---- servers: the site (OpenCE's web_serve.py), and the maps with the headers that a cross-origin isolated page asks of what it fetches

function serveSite(folder, port) {
	const child = spawn(process.platform === 'win32' ? 'python' : 'python3', [path.join(repository, 'tools', 'web_serve.py'), folder, '--port', String(port), '--as-github-pages'],
		{ stdio: 'ignore', env: { ...process.env, WEB_SERVE_QUIET: '1' } });
	return {
		url: `http://localhost:${port}/`,
		async ready() {
			for (let i = 0; i < 50; i++) {
				try { if ((await fetch(`http://localhost:${port}/version.json`)).ok) return; } catch { /* not up yet */ }
				await sleep(200);
			}
			throw new Error(`web_serve.py did not come up on port ${port}`);
		},
		stop() { child.kill(); },
	};
}

function serveData(folder, port) {
	const server = http.createServer((request, response) => {
		const name = path.basename(decodeURIComponent(request.url.split('?')[0]));
		const file = path.join(folder, name);
		if (!/^[\w.-]+$/.test(name) || !fs.existsSync(file)) { response.writeHead(404); return response.end(); }
		response.writeHead(200, { 'Content-Length': fs.statSync(file).size, 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store' });
		fs.createReadStream(file).pipe(response);
	});
	return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${port}/`, stop: () => { server.closeAllConnections(); server.close(); } })));
}

// ---- what is written into every page before its own scripts run: the lookups of ids that found nothing (OpenCE's scripts must find every one), the calls that ask the browser for the
// pointer lock, and the gain nodes that the page makes (the shell's master volume is one of them)

const RECORDER = `(() => {
  const nulls = (window.__nullLookups = []), gains = (window.__gains = []);
  window.__locks = 0;
  const find = Document.prototype.getElementById;
  Document.prototype.getElementById = function (id) {
    const found = find.call(this, id);
    if (!found) nulls.push({ id, from: String(new Error().stack).split('\\n').slice(2, 4).join(' | ') });
    return found;
  };
  const lock = Element.prototype.requestPointerLock;
  Element.prototype.requestPointerLock = function (...args) { window.__locks++; return lock.apply(this, args); };
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Context = window[name];
    if (!Context) continue;
    const make = Context.prototype.createGain;
    Context.prototype.createGain = function (...args) { const gain = make.apply(this, args); gains.push(gain); return gain; };
  }
})();`;
const OPENCE_SCRIPTS = /\/(app|servers|net|touch|p2p|map-import-storage)\.js/;

// the settings panel as a player uses it (as Half-Life's checks do): rows by their labels
const PANEL = `
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rowsOf = () => [...document.querySelectorAll('#bar-panel .prow, #bar-panel .prange')].filter((e) => !e.classList.contains('back')).map((e) => (e.querySelector('.rl') || e).textContent.trim());
const open = async (label) => { const row = [...document.querySelectorAll('#bar-panel .prow')].find((e) => e.querySelector('.rl')?.textContent.trim() === label); if (!row) throw new Error('no row ' + label); row.click(); await wait(400); };
const back = async () => { document.querySelector('#bar-panel .prow.back').click(); await wait(400); };
const panel = async () => { if (!document.querySelector('#bar-panel .prow')) { document.querySelector('#b-settings').click(); await wait(600); } };
`;

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const same = (actual, wanted, what) => assert(JSON.stringify(actual) === JSON.stringify(wanted), `${what}: ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`);

async function main() {
	assert(fs.existsSync(path.join(siteFolder, 'version.json')), `no site in ${siteFolder}: node wasm/pack-web.mjs --site=<OpenCE's site> first`);
	const site = serveSite(siteFolder, PORT);
	const data = await serveData(dataFolder, PORT + 1);
	const profile = path.join(repository, 'dist', 'shell-check-profile');
	fs.mkdirSync(profile, { recursive: true });
	await site.ready();
	const chrome = await launchChrome({ port: 9500 + Math.floor(Math.random() * 90), profile, headless: SOFTWARE ? 'new' : false,
		args: [...(SOFTWARE ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : []), '--disable-features=CalculateNativeWinOcclusion', '--halo-other-desktop'] });
	const dialogs = [];
	chrome.onEvent((event) => {
		if (event.method !== 'Page.javascriptDialogOpening') return;
		dialogs.push(`${event.params.type}: ${event.params.message}`);
		chrome.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});         // (a page that asks before it is left stays where it is)
	});
	await chrome.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER });
	const extra = [];
	let failed = 0;
	try {
		const load = async (url) => {
			await chrome.navigate(url);
			await chrome.waitFor(`document.readyState === 'complete'`, 60000, 'the page');
		};
		const pageErrors = () => chrome.logs.filter((line) => /^exception:/.test(line));
		const frames = () => chrome.evaluate(`window.emupediaHalo ? window.emupediaHalo.frames() : -1`);
		const mapsFile = (name) => `${data.url}${name}`;

		// the first visit: sw.js makes the page isolated and the page loads once more
		const firstVisit = async (url, query = '') => {
			// (cleared from a document of the site that has no script of its own: on the page, app.js is waiting for a worker it has just registered, and one removed under it never comes)
			await load(`${url}version.json`);
			await chrome.evaluate(`(async () => { sessionStorage.clear(); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); })()`);
			await load(url + query);
			await chrome.waitFor(`window.crossOriginIsolated && document.querySelectorAll('#checks li').length >= 5`, 90000, 'the isolated page and its checks');
		};
		// the maps in the page's storage, as xiso-worker.js's copy of a folder leaves them (maps/NAME, then maps/.complete), when they are not there
		const seed = async (names) => {
			const have = await chrome.evaluate(`(async () => { try { const root = await navigator.storage.getDirectory(); const maps = await root.getDirectoryHandle('maps'); const marker = JSON.parse(await (await (await maps.getFileHandle('.complete')).getFile()).text()); return marker.files.length; } catch { return -1; } })()`);
			if (have === names.length) return false;
			let total = 0;
			await chrome.evaluate(`(async () => { const root = await navigator.storage.getDirectory(); await root.removeEntry('maps', { recursive: true }).catch(() => {}); await root.getDirectoryHandle('maps', { create: true }); })()`);
			for (const name of names) {
				const size = fs.statSync(path.join(dataFolder, name)).size;
				total += size;
				say(`copying ${name} (${(size / 1e6).toFixed(0)} MB) into the page's storage`);
				await chrome.evaluate(`(async () => { const maps = await (await navigator.storage.getDirectory()).getDirectoryHandle('maps'); const writable = await (await maps.getFileHandle(${JSON.stringify(name)}, { create: true })).createWritable(); const response = await fetch(${JSON.stringify(mapsFile(name))}); if (!response.ok) throw new Error('${name}: ' + response.status); await response.body.pipeTo(writable); })()`);
			}
			await chrome.evaluate(`(async () => { const maps = await (await navigator.storage.getDirectory()).getDirectoryHandle('maps'); const writable = await (await maps.getFileHandle('.complete', { create: true })).createWritable(); await writable.write(JSON.stringify({ files: ${JSON.stringify(names)}, bytes: ${total} })); await writable.close(); })()`);
			return true;
		};
		const mapNames = () => fs.readdirSync(dataFolder).filter((name) => name.endsWith('.map')).sort();
		const click = (selector) => chrome.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, { userGesture: true });
		const mouseClick = async (selector) => {
			const box = await chrome.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
			for (const type of ['mousePressed', 'mouseReleased']) await chrome.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1, pointerType: 'mouse' });
		};
		const playing = { on: false, error: null };
		const startGame = async () => {
			if (playing.on) return;
			if (playing.error) throw playing.error;                                      // (the game did not start for an earlier case: the later ones do not wait for it again)
			try {
				await click('#play');
				await chrome.waitFor(`!!(window.emupediaHalo && window.emupediaHalo.shell)`, 120000, 'the shell to be built when the game starts');
				await chrome.waitFor(`window.emupediaHalo.frames() > 60 && document.getElementById('starting').hidden`, START_SECONDS * 1000, `the game to show 60 frames (${START_SECONDS} s)`);
			} catch (error) {
				playing.error = error;
				throw error;
			}
			playing.on = true;
		};

		const cases = [
			['isolates and finds every id', async () => {
				await firstVisit(site.url, QUERY);
				same(pageErrors(), [], 'page errors');
				const lost = (await chrome.evaluate(`window.__nullLookups`)).filter((lookup) => OPENCE_SCRIPTS.test(lookup.from));
				same(lost, [], 'ids that OpenCE\'s scripts looked up and did not find');
				same(await chrome.evaluate(`document.querySelectorAll('#stage').length`), 0, 'stages before Play (the shell is built when the game starts)');
				same(await chrome.evaluate(`[...document.querySelectorAll('#checks li')].filter((li) => li.className !== 'good').map((li) => li.textContent)`), [], 'checks that did not pass');
			}],
			['the page\'s style does not change the look of the shell', async () => {
				// (no game: the shell's stage is built on the launcher page with the options that boot.js gives it, so the case costs next to nothing)
				await firstVisit(site.url, QUERY);
				// the shell's own look is the same in every game, so nothing of the page's style sheet may reach it: every element of the stage (but the page's own layers, which sit in the frame) has the
				// same computed style with the page's style.css and without it, on the bar and on the screens of the settings panel
				const changed = await chrome.evaluate(`(async () => { ${PANEL}
					const { createCanvasShell } = await import('./shell/canvas-shell.js');
					const { haloShell } = await import('./shell-config.js');
					const mount = document.getElementById('game');
					mount.hidden = false;
					createCanvasShell(haloShell({ canvas: document.getElementById('canvas'), mount, frames: () => 0, stamp: null })).show();
					const sheet = [...document.styleSheets].find((s) => s.href && new URL(s.href).pathname === '/style.css');
					if (!sheet) throw new Error('the page\\'s style sheet is not there');
					const PROPS = ['font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-transform', 'text-decoration-line', 'line-height', 'color', 'background-color', 'border-top-width', 'border-top-color', 'border-top-style', 'border-radius', 'min-height', 'padding-left', 'padding-top', 'margin-top', 'box-shadow', 'text-shadow', 'display', 'width', 'height'];
					const layers = ['touch', 'starting', 'invite'].map((id) => document.getElementById(id));
					const nodes = () => [...document.querySelectorAll('#stage, #stage *')].filter((e) => !layers.some((layer) => layer && layer.contains(e)));
					const snapshot = () => nodes().map((e) => ({ e, v: PROPS.map((p) => getComputedStyle(e).getPropertyValue(p)) }));
					const label = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/).join('.') : '');
					const found = new Map();
					const compare = (where) => {
						sheet.disabled = false; const withPage = snapshot();
						sheet.disabled = true; const without = new Map(snapshot().map(({ e, v }) => [e, v]));
						sheet.disabled = false;
						for (const { e, v } of withPage) {
							const before = without.get(e);
							if (!before) continue;
							const props = PROPS.filter((p, i) => v[i] !== before[i]);
							if (props.length && !found.has(label(e))) found.set(label(e), where + ': ' + props.slice(0, 3).map((p) => p + ' ' + before[PROPS.indexOf(p)].slice(0, 24) + ' -> ' + v[PROPS.indexOf(p)].slice(0, 24)).join('; '));
						}
					};
					// (the panel is slow to draw on a busy machine: each step waits for what it needs, not for a time)
					const until = async (condition, what) => { for (let i = 0; i < 80; i++) { if (condition()) return; await wait(100); } throw new Error('timed out waiting for ' + what); };
					const rowFor = (label) => [...document.querySelectorAll('#bar-panel .prow')].find((e) => e.querySelector('.rl')?.textContent.trim() === label);
					const title = () => document.querySelector('#bar-panel .prow.back .rl')?.textContent.trim();                // (a screen of the panel but the first has a way back, named after it)
					const enter = async (label) => { await until(() => rowFor(label), 'the row ' + label); rowFor(label).click(); await until(() => title() === label, 'the screen ' + label); };
					const leave = async () => { const was = title(); document.querySelector('#bar-panel .prow.back').click(); await until(() => title() !== was, 'the screen before ' + was); };
					compare('the bar');
					// (the rows of a panel that was closed are still in the page: it is open when it has a size)
					const shown = () => document.getElementById('bar-panel').getBoundingClientRect().height > 20;
					if (!shown()) document.getElementById('b-settings').click();
					await until(() => shown() && rowFor('Video'), 'the panel');
					compare('the panel');
					for (const section of ['Video', 'Controls']) { await enter(section); compare(section); if (section === 'Controls') { await enter('Mouse controls'); compare('Mouse controls'); await leave(); } await leave(); }
					return [...found].slice(0, 12).map(([k, v]) => k + ' (' + v + ')');
				})()`);
				same(changed, [], 'elements of the shell that the page\'s style sheet changes');
				await load(site.url + QUERY);                                                                // (the page as it was, with no stage, for the cases after this one)
				await chrome.waitFor(`window.crossOriginIsolated && !!document.getElementById('play')`, 60000, 'the page');
			}],
			['imports the maps', async () => {
				const names = mapNames();
				assert(names.includes('ui.map'), `${dataFolder} has no ui.map: put the Xbox maps there first`);
				if (await seed(names)) await load(site.url + QUERY);
				await chrome.waitFor(`window.crossOriginIsolated && /ready/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 60000, 'the data to be ready and Play enabled');
				say(await chrome.evaluate(`document.getElementById('data-status').textContent`));
			}],
			['Play starts the game inside the shell', async () => {
				await startGame();
				same(await chrome.evaluate(`!!document.querySelector('#stage #frame #canvas')`), true, 'the canvas is inside the stage\'s frame');
				same(await chrome.evaluate(`document.getElementById('canvas').id`), 'canvas', 'the canvas keeps its id');
				same(await chrome.evaluate(`(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((id, i) => ids.indexOf(id) !== i); })()`), [], 'ids that occur twice');
				// (the frame is what goes fullscreen: the touch controls, the loading spinner and the invite link of a hosted game must be inside it to be seen then)
				same(await chrome.evaluate(`['touch', 'starting', 'invite'].filter((id) => !document.querySelector('#frame #' + id))`), [], 'layers that are not inside the frame');
				same(await chrome.evaluate(`getComputedStyle(document.getElementById('toolbar')).display`), 'none', 'OpenCE\'s toolbar');
				same(await chrome.evaluate(`document.getElementById('fatal').hidden`), true, 'the fatal sheet is hidden');
				same(pageErrors(), [], 'page errors');
			}],
			['the game answers its mailbox', async () => {
				await startGame();
				// the protocol on its own (port/web/src/web_settings.h): the text, then the counter; the answer's counter comes last, after its status and text
				const ask = (text) => chrome.evaluate(`(async () => {
					const game = window.emupediaHalo.game();
					if (typeof game._web_mailbox !== 'function') return { missing: true };
					const at = game._web_mailbox(), words = new Int32Array(game.HEAPU32.buffer, at, 72);
					game.HEAPU8.fill(0, at + 32, at + 32 + 128);
					game.HEAPU8.set(new TextEncoder().encode(${JSON.stringify(text)}), at + 32);
					const counter = (window.__mailboxCounter = (window.__mailboxCounter || 0) + 1);
					Atomics.store(words, 0, counter);
					for (let i = 0; i < 300 && Atomics.load(words, 1) !== counter; i++) await new Promise((resolve) => setTimeout(resolve, 10));
					if (Atomics.load(words, 1) !== counter) return { timeout: true };
					const reply = game.HEAPU8.slice(at + 160, at + 160 + 128);                  // (a copy: a TextDecoder takes no view of shared memory)
					const end = reply.indexOf(0);
					return { status: words[2], changes: words[3], pause: words[5], text: new TextDecoder().decode(reply.subarray(0, end < 0 ? 128 : end)) };
				})()`);
				const read = await ask('get audio.music_volume');
				assert(!read.missing, 'the engine has no _web_mailbox: it is OpenCE\'s own build, not this checkout\'s');
				assert(!read.timeout, 'the game did not answer a get in 3 s');
				same(read.status, 0, 'status of get audio.music_volume');
				assert(/^\d+(\.\d+)?$/.test(read.text), `audio.music_volume is "${read.text}"`);
				const before = (await ask('get audio.effects_volume')).changes;
				// (the value it has, written again: the setting is as the player left it, and config_changes() moves)
				const wrote = await ask(`set audio.music_volume ${read.text}`);
				same([wrote.status, wrote.text], [0, read.text], 'set audio.music_volume to what it is');
				assert(wrote.changes > before, `config_changes() did not move (${before} to ${wrote.changes})`);
				same((await ask('set display.mode borderless')).status, 2, 'status of set display.mode (the page\'s own fullscreen)');
				same((await ask('get server.password')).status, 2, 'status of get server.password');
				same((await ask('get audio.nothing')).status, 1, 'status of get audio.nothing');
				same((await ask('set display.max_fps abc')).status, 3, 'status of set display.max_fps abc');
				// (the main menu runs the game's clock too, but it is not a level that is played: the page may not pause it)
				same(wrote.pause, 3, 'the clock at the main menu (3: not a game played alone)');
			}],
			['the panel has what the game has', async () => {
				await startGame();
				const sections = await chrome.evaluate(`(async () => { ${PANEL} await panel(); return rowsOf(); })()`);
				say(`sections of the panel: ${sections.join(', ')}`);
				for (const wanted of ['Controls', 'Video', 'User Interface', 'About']) assert(sections.includes(wanted), `the panel has no ${wanted}: ${sections}`);
				assert(!sections.includes('Game'), 'the panel has a Game section');
				const video = await chrome.evaluate(`(async () => { ${PANEL} await open('Video'); const rows = rowsOf(); await back(); return rows; })()`);
				assert(video.includes('Brightness'), `Video has no Brightness: ${video}`);
				for (const unwanted of ['Effects', 'Scale', 'Scaler']) assert(!video.includes(unwanted), `Video has ${unwanted}: ${video}`);
				const mouse = await chrome.evaluate(`(async () => { ${PANEL} await open('Controls'); await open('Mouse controls'); const rows = rowsOf(); await back(); await back(); return rows; })()`);
				for (const wanted of ['Raw input', 'Capture mouse on click']) assert(mouse.includes(wanted), `Mouse controls has no ${wanted}: ${mouse}`);
				await chrome.evaluate(`document.querySelector('#b-settings').click()`);              // (the panel closed again)
			}],
			['the FPS counter is the game\'s', async () => {
				await startGame();
				const before = await frames();
				await sleep(4000);
				const rate = ((await frames()) - before) / 4;
				const shown = await chrome.evaluate(`document.getElementById('stats').textContent`);
				const counted = Number(/^(\d+) fps$/.exec(shown)?.[1]);
				assert(Number.isFinite(counted), `the counter says "${shown}"`);
				say(`the game's own count: ${rate.toFixed(1)} frames a second; the counter says ${shown}`);
				assert(Math.abs(counted - rate) <= Math.max(2, rate * 0.25), `the counter (${counted}) is not the game's rate (${rate.toFixed(1)})`);
			}],
			['master volume and mute reach the game\'s sound', async () => {
				await startGame();
				const gains = () => chrome.evaluate(`window.__gains.map((g) => Math.round(g.gain.value * 1000) / 1000)`);
				assert((await gains()).length > 0, 'the page made no gain node: the game has no sound output yet');
				await chrome.evaluate(`(() => { const v = document.getElementById('volume'); v.value = '0'; v.dispatchEvent(new Event('input', { bubbles: true })); })()`);
				assert((await gains()).includes(0), `volume 0 left the gains at ${await gains()}`);
				await chrome.evaluate(`(() => { const v = document.getElementById('volume'); v.value = '50'; v.dispatchEvent(new Event('input', { bubbles: true })); })()`);
				assert((await gains()).includes(0.5), `volume 50 left the gains at ${await gains()}`);
				await click('#b-sound');
				assert((await gains()).includes(0), `Sound: off left the gains at ${await gains()}`);
				await click('#b-sound');
				assert((await gains()).includes(0.5), `Sound: on left the gains at ${await gains()}`);
				await chrome.evaluate(`(() => { const v = document.getElementById('volume'); v.value = '80'; v.dispatchEvent(new Event('input', { bubbles: true })); })()`);
			}],
			['brightness filters the canvas as shown', async () => {
				await startGame();
				const filter = () => chrome.evaluate(`getComputedStyle(document.getElementById('canvas')).filter`);
				await chrome.evaluate(`(() => { const b = document.getElementById('brightness'); b.value = '50'; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
				assert(/brightness\(0\.5\)/.test(await filter()), `Brightness 50: the canvas has the filter ${await filter()}`);
				await chrome.evaluate(`(() => { const b = document.getElementById('brightness'); b.value = '100'; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
				same(await filter(), 'none', 'the filter at Brightness 100');
			}],
			['fullscreen takes the frame', async () => {
				await startGame();
				await click('#b-full');
				const got = await chrome.waitFor(`document.fullscreenElement && document.fullscreenElement.id`, 6000, 'the frame to be fullscreen').catch(() => null);
				if (got) same(got, 'frame', 'the fullscreen element');
				else extra.push('fullscreen: this Chrome did not make the frame fullscreen; the owner tries it by hand');
				if (got) { await chrome.evaluate(`document.exitFullscreen()`); await sleep(500); }
			}],
			['a click locks the pointer once, and not with the setting off', async () => {
				await startGame();
				const locks = () => chrome.evaluate(`window.__locks`);
				const wants = (on) => chrome.evaluate(`(() => { const g = window.emupediaHalo.game(); g.HEAPU32[(g._web_state() >> 2) + 48] = ${on ? 1 : 0}; })()`);
				await wants(true);
				let before = await locks();
				await mouseClick('#canvas');
				await sleep(700);
				same((await locks()) - before, 1, 'requests for the lock after one click on the game (Capture mouse on click on)');
				await click('#b-autocapture');                                                     // (Controls > Mouse controls > Capture mouse on click, off)
				before = await locks();
				await mouseClick('#canvas');
				await sleep(700);
				same((await locks()) - before, 0, 'requests for the lock after a click on the game with Capture mouse on click off');
				before = await locks();
				await click('#b-capture');
				same((await locks()) - before, 1, 'requests for the lock from the bar\'s Capture mouse button');
				await click('#b-autocapture');
				await wants(false);
			}],
			['the game ending does not ask, and the page leaves fullscreen', async () => {
				await startGame();
				// a reload that the page did not see asks, and the page stays where it is when the question is not agreed to
				dialogs.length = 0;
				await chrome.evaluate(`setTimeout(() => location.reload(), 0)`);
				await sleep(1500);
				assert(dialogs.some((text) => /^beforeunload/.test(text)), `a reload of the running game did not ask: ${dialogs}`);
				assert(await chrome.evaluate(`!!window.emupediaHalo`), 'the page was left although the question was not agreed to');
				// the game fails while the frame is fullscreen: the page leaves fullscreen, the sheet shows, the shell is stopped, and nothing asks
				dialogs.length = 0;
				await click('#b-full');
				const entered = await chrome.waitFor(`!!document.fullscreenElement`, 4000, 'fullscreen').catch(() => null);
				await chrome.evaluate(`window.emupediaHalo.options.haloMessage(3, 'a fatal error, for the check')`);
				await sleep(1000);
				if (entered) same(await chrome.evaluate(`!!document.fullscreenElement`), false, 'fullscreen after the fatal error');
				same(await chrome.evaluate(`document.getElementById('fatal').hidden`), false, 'the fatal sheet is hidden');
				same(await chrome.evaluate(`window.emupediaHalo.shell.running`), false, 'the shell runs after the game failed');
				// the player quits: app.js reloads the page, and nothing asks
				await chrome.evaluate(`window.__before = true; window.emupediaHalo.options.haloMessage(4, 'quit')`);
				await chrome.waitFor(`window.__before === undefined && document.readyState === 'complete'`, 60000, 'the page to load again');
				same(dialogs, [], 'questions before the page was left');
				playing.on = false;
			}],
			['without the shell the launcher and OpenCE\'s toolbar still work', async () => {
				const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-noshell-'));
				fs.cpSync(siteFolder, copy, { recursive: true });
				fs.rmSync(path.join(copy, 'shell'), { recursive: true });
				const stamp = JSON.parse(fs.readFileSync(path.join(copy, 'version.json'), 'utf8'));
				stamp.files = stamp.files.filter((name) => !name.startsWith('shell/'));
				fs.writeFileSync(path.join(copy, 'version.json'), JSON.stringify(stamp));
				const bare = serveSite(copy, PORT + 2);
				try {
					await bare.ready();
					await firstVisit(bare.url);
					await chrome.evaluate(`(async () => { const maps = await (await navigator.storage.getDirectory()).getDirectoryHandle('maps', { create: true }); const w = await (await maps.getFileHandle('.complete', { create: true })).createWritable(); await w.write(JSON.stringify({ files: [], bytes: 0 })); await w.close(); })()`);
					await load(bare.url);
					await chrome.waitFor(`window.crossOriginIsolated && !document.getElementById('play').disabled`, 60000, 'Play to be enabled');
					const mark = chrome.logs.length;
					await click('#play');
					await chrome.waitFor(`!document.getElementById('game').hidden`, 10000, 'the game\'s page');
					for (let i = 0; i < 240 && !chrome.logs.slice(mark).some((line) => /data root: \/data/.test(line)); i++) await sleep(500);
					assert(chrome.logs.slice(mark).some((line) => /data root: \/data/.test(line)), 'the game did not mount its storage');
					same(await chrome.evaluate(`document.querySelectorAll('#stage').length`), 0, 'stages');
					same(await chrome.evaluate(`getComputedStyle(document.getElementById('toolbar')).display !== 'none'`), true, 'OpenCE\'s toolbar is visible');
					same(await chrome.evaluate(`!!document.querySelector('#game > #canvas')`), true, 'the canvas is where OpenCE\'s page has it');
					// (the game takes its size from the canvas: one with no rule of its own is 300 by 150 in a corner)
					const size = await chrome.evaluate(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { canvas: [Math.round(r.width), Math.round(r.height)], window: [innerWidth, innerHeight] }; })()`);
					same(size.canvas, size.window, 'the size of the canvas and of the window');
				} finally {
					bare.stop();
					fs.rmSync(copy, { recursive: true, force: true });
				}
			}],
		];

		for (const [name, run] of cases) {
			if (only && !name.includes(only)) continue;
			const at = Date.now();
			try {
				await run();
				say(`ok    ${name} (${((Date.now() - at) / 1000).toFixed(1)} s)`);
			} catch (error) {
				failed++;
				say(`FAIL  ${name}: ${error.message}`);
			}
		}
		for (const note of extra) say(`note  ${note}`);
		if (failed) {
			say('the page logged:');
			for (const line of chrome.logs.slice(-25)) console.log(`        ${line.slice(0, 220)}`);
		}
	} finally {
		await chrome.close();
		site.stop();
		data.stop();
	}
	say(failed ? `${failed} failed` : 'all passed');
	process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(error.stack || error.message); process.exit(1); });
