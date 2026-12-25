#!/usr/bin/env node
// The page on the real engine, in a Chrome of its own (the shell's tools/lib/chrome.mjs): the launcher, the game started inside the shell, and what the game bar does for it.  A check for what a
// step changed, not a routine test: it needs the Xbox maps (assets/maps).  Chrome has a window, on a Windows desktop object of its own that is never shown (the shell's chrome.mjs does it, and
// the game bar's fullscreen can be tried there), and draws with the real graphics card: nothing opens on the screen of the person running it, nothing takes their focus, and the game is not drawn on
// the processor.  --software runs it in headless Chrome on SwiftShader instead, for a machine with no graphics card: that takes every core for the minutes it runs.
//
//   node wasm/shell-check.mjs [--site=dist/emupedia-halo] [--data=assets/maps] [--only=<text>[|<text>...]] [--port=8731] [--timeout=<seconds the game may take to start>] [--fps=30] [--software]
// (the same options in the environment variable HALO_CHECK_ARGS, for a wrapper that passes none)
//
// It serves the site with OpenCE's tools/web_serve.py --as-github-pages (so that sw.js isolates the page, as it will on GitHub Pages) and the maps from a second port, and copies the maps into
// the page's storage once: the profile of Chrome is dist/shell-check-profile and stays, and so does the port, because the storage belongs to the origin.  The service worker's cache does not
// stay: it would give the page the site of the last run.  The cases share one running game, so they run in order (--only runs the ones whose name has the text, and the ones before them
// that they need are not run: use it for the cases from the first game one on after a full run).  --fps caps the frames that the game draws (its HALO_MAX_FPS, 0 for no cap): a check needs
// a few frames, not as many as the screen can show.  To have the run verified (the windows of the browser on the desktop of its own and none on the screen, the focus), start it with a wrapper that
// does that (the browser has --halo-other-desktop on its command line, to find it by), and put SHELL_CHECKS_SAME_DESKTOP=1 in the environment, so that Chrome starts on the wrapper's desktop.
// The last case (--only=downloads) downloads two maps through the page's own origin and plays Blood Gulch on them.  It works on a second origin of the same server (127.0.0.1 for localhost), whose
// storage is its own, so the maps that the other cases copied into the page's storage stay where they are.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './shell/tools/lib/chrome.mjs';
import { ACTIONS, engineName, keyLabel, splitKeys } from './web/halo-keys.js';
import { formatManifest, splitMaps } from './test/split-maps.mjs';
import { decodePng, isEdgeColour } from './pixels.mjs';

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

// The files of a folder at `bytesPerSecond`, with ranges (a download that goes on from a partial file asks for one) and the headers that a page of another origin asks of what it fetches: a slow
// link, so that a case can see the bar, the speed and the time left move, and press Cancel in the middle.
function serveSlow(folder, port, bytesPerSecond) {
	const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store' };
	const server = http.createServer((request, response) => {
		const name = path.basename(decodeURIComponent(request.url.split('?')[0]));
		const file = path.join(folder, name);
		if (!/^[\w.-]+$/.test(name) || !fs.existsSync(file)) { response.writeHead(404, headers); return response.end(); }
		const size = fs.statSync(file).size;
		const range = /^bytes=(\d+)-$/.exec(request.headers.range ?? '');
		const start = range ? Number(range[1]) : 0;
		response.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': size - start, ...(range ? { 'Content-Range': `bytes ${start}-${size - 1}/${size}` } : {}) });
		const stream = fs.createReadStream(file, { start, highWaterMark: 256 * 1024 });
		stream.on('data', (piece) => {
			response.write(piece);
			stream.pause();
			setTimeout(() => stream.resume(), (1000 * piece.length) / bytesPerSecond);
		});
		stream.on('end', () => response.end());
		response.on('close', () => stream.destroy());
	});
	return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${port}/`, stop: () => { server.closeAllConnections(); server.close(); } })));
}

// ---- what is written into every page before its own scripts run: the lookups of ids that found nothing (OpenCE's scripts must find every one), the calls that ask the browser for the
// pointer lock, and the gain nodes that the page makes (the shell's master volume is one of them)

const RECORDER = `(() => {
  const nulls = (window.__nullLookups = []), gains = (window.__gains = []);
  window.__locks = 0;
  // (a request for the screen to stay awake, which app.js waits for before it loads the game, is not answered by a window that is on a desktop nobody sees: the game then does not start)
  try { Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true }); } catch (error) { /* (there is none) */ }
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
// (the rows of a panel that was closed are still in the page: it is open when it has a size)
// (the panel fades out for 150 ms after it is closed, with its size, and the shell counts it closed: a case that begins in that time has to open it again, or it hides under the case)
const shown = () => { const p = document.getElementById('bar-panel'); return !p.hidden && !p.classList.contains('closing') && p.getBoundingClientRect().height > 20; };
const panel = async () => { if (!shown()) { document.querySelector('#b-settings').click(); await wait(600); } };
`;

// the rows of the game's own settings in the panel (rows.js), driven as a player does, in the page: the helpers of PANEL, and the way into a screen, a slider, a switch and a list of choices
const ROWS = `
const until = async (condition, what, tries = 80) => { for (let i = 0; i < tries; i++) { if (condition()) return; await wait(100); } throw new Error('timed out waiting for ' + what); };
const rowOf = (label) => [...document.querySelectorAll('#bar-panel .prow, #bar-panel .prange')].find((e) => e.querySelector('.rl')?.textContent.trim() === label);
const title = () => document.querySelector('#bar-panel .prow.back .rl')?.textContent.trim();             // (a screen of the panel but the first has a way back, named after it)
const panelOpen = async () => { if (!shown()) document.getElementById('b-settings').click(); await until(() => shown() && rowOf('Video'), 'the panel'); };
const enter = async (label) => { await until(() => rowOf(label), 'the row ' + label); rowOf(label).click(); await until(() => title() === label, 'the screen ' + label); };
// (the panel draws its rows again when the game says a setting changed, and a click that came as it did can land on a row that was just taken out: the back row is looked for and clicked again)
const leave = async () => { const was = title(); for (let attempt = 0; attempt < 4; attempt++) { document.querySelector('#bar-panel .prow.back')?.click(); try { await until(() => title() !== was, 'the screen before ' + was, 20); return; } catch (error) { /* (once more) */ } } const panel = document.getElementById('bar-panel'); throw new Error('timed out waiting for the screen before ' + was + ' (the panel is ' + (panel.hidden ? 'hidden' : 'shown, ' + Math.round(panel.getBoundingClientRect().height) + ' px high') + ', the title is ' + JSON.stringify(title()) + ', the page is ' + document.visibilityState + (document.hasFocus() ? ' and has the focus' : ' and has not the focus') + ')'); };
const slide = (label, value) => { const input = rowOf(label).querySelector('input'); input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true })); };
const flip = (label) => rowOf(label).click();
const choose = async (label, option) => { await enter(label); const row = [...document.querySelectorAll('#bar-panel .prow.opt')].find((e) => e.querySelector('.rl').textContent.trim() === option); if (!row) throw new Error('no choice ' + option); row.click(); await wait(400); await leave(); };
`;

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const same = (actual, wanted, what) => assert(JSON.stringify(actual) === JSON.stringify(wanted), `${what}: ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`);

async function main() {
	assert(fs.existsSync(path.join(siteFolder, 'version.json')), `no site in ${siteFolder}: node wasm/pack-web.mjs --site=<OpenCE's site> first`);
	// (a copy of the site is what is served: a case that wants another engine puts it there, and the site that was packed stays as it is)
	for (const name of fs.readdirSync(os.tmpdir())) if (/^halo-(site|noshell|release|dl)-/.test(name)) fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });       // (what a run that was stopped left)
	const served = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-site-'));
	fs.cpSync(siteFolder, served, { recursive: true });
	const site = serveSite(served, PORT);
	const data = await serveData(dataFolder, PORT + 1);
	const profile = option('profile') ? path.resolve(option('profile')) : path.join(repository, 'dist', 'shell-check-profile');
	fs.mkdirSync(profile, { recursive: true });
	await site.ready();
	// (the first three switches keep Chrome from installing the Windows user's extensions into the Temp folder, where a Chrome that is killed leaves them: test/temp-leftovers.test.mjs)
	const chrome = await launchChrome({ port: 9500 + Math.floor(Math.random() * 90), profile, headless: SOFTWARE ? 'new' : false,
		args: ['--disable-extensions', '--disable-component-update', '--disable-background-networking',
			...(SOFTWARE ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : []), '--disable-features=CalculateNativeWinOcclusion', '--halo-other-desktop'] });
	const dialogs = [];
	const dialogAnswer = { accept: false };            // (no, but for a case that sets it: Delete data asks, and the case that tries it answers yes)
	chrome.onEvent((event) => {
		if (event.method !== 'Page.javascriptDialogOpening') return;
		dialogs.push(`${event.params.type}: ${event.params.message}`);
		chrome.send('Page.handleJavaScriptDialog', { accept: dialogAnswer.accept }).catch(() => {});         // (a page that asks before it is left stays where it is)
	});
	// where in chrome.logs the page that is shown now begins: the first load of a site has the page replaced by a reload that the service worker asks for, and what the replaced page threw (now and then OpenCE's app.js
	// finds no window.HaloNet in it, which the page that is shown afterwards never does) is not the shown page's
	let shownPage = 0;
	chrome.onEvent((event) => {
		if (event.method === 'Page.frameNavigated' && !event.params.frame.parentId) shownPage = chrome.logs.length;
	});
	await chrome.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER });
	// (the browser's cache is the profile's and stays between runs, and the server lets it keep a file for minutes: the files of a page that was checked before, under the same names, must not be what this run gets)
	await chrome.send('Network.enable');
	await chrome.send('Network.clearBrowserCache');
	await chrome.send('Network.setCacheDisabled', { cacheDisabled: true });
	const extra = [];
	let failed = 0;
	try {
		const load = async (url) => {
			// (a page whose game runs asks before it is left, and the check says no to every question: the shell stops first, as it does when the game ends)
			await chrome.evaluate(`window.emupediaHalo && window.emupediaHalo.shell && window.emupediaHalo.shell.stop()`).catch(() => {});
			await chrome.navigate(url);
			await chrome.waitFor(`document.readyState === 'complete'`, 60000, 'the page');
		};
		const pageErrors = () => chrome.logs.slice(shownPage).filter((line) => /^exception:/.test(line));
		const frames = () => chrome.evaluate(`window.emupediaHalo ? window.emupediaHalo.frames() : -1`);
		const mapsFile = (name) => `${data.url}${name}`;

		// the first visit: sw.js makes the page isolated and the page loads once more
		const firstVisit = async (url, query = '') => {
			// (cleared from a document of the site that has no script of its own: on the page, app.js is waiting for a worker it has just registered, and one removed under it never comes)
			await load(`${url}version.json`);
			await forgetInit();                                                       // (a run that stopped in a level leaves the init.txt that took it there)
			await chrome.evaluate(`(async () => { sessionStorage.clear(); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); })()`);
			await load(url + query);
			const isolated = `window.crossOriginIsolated && document.querySelectorAll('#checks li').length >= 5`;
			// (the worker makes the page isolated by a reload that it asks for itself; on a machine that is busy with other work that reload is sometimes lost, and one more load finds the worker in place)
			await chrome.waitFor(isolated, 40000, 'the isolated page and its checks').catch(async () => {
				say('the page was not isolated after 40 s: loading it once more');
				await load(url + query);
				await chrome.waitFor(isolated, 60000, 'the isolated page and its checks');
			});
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
		// (the file is held open by the game that read it until its page is left: the removal waits for that)
		// the init.txt that ?map= makes the game run at its start (app.js's prepareInit) stays in the page's storage after the game that read it: a case that wants the main menu takes it away
		const forgetInit = () => chrome.evaluate(`(async () => { const root = await navigator.storage.getDirectory(); for (let i = 0; i < 40; i++) { try { await root.removeEntry('init.txt'); break; } catch (error) { if (error.name === 'NotFoundError') break; await new Promise((resolve) => setTimeout(resolve, 250)); } } localStorage.removeItem('opence-page-wrote-init'); })()`);
			// The launcher in a frame of a page with no isolation headers (as EmuOS's window is), the game started in it by ?play: the build with no threads draws frames, with the reason that coi-zero.js gives for
			// running it. fresh: no service worker has been registered yet (a first visit: the frame loads once more under the worker it registers, and then runs the build with no threads).
			const gameInAFrame = async ({ query, reason, fresh }) => {
				if (!fs.existsSync(path.join(served, 'halo-st.wasm'))) {
					say('the site has no halo-st.wasm (node wasm/pack-web.mjs ... --st-site=<build/web_st/site>): this case is skipped');
					return;
				}
				const parent = http.createServer((request, response) => {
					response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
					response.end(`<!doctype html><title>a page that frames the game</title><iframe src="${site.url}${QUERY}${QUERY ? '&' : '?'}${query}" allow="autoplay; fullscreen; gamepad" style="width: 960px; height: 700px; border: 0"></iframe>`);
				});
				await new Promise((resolve) => parent.listen(PORT + 3, '127.0.0.1', resolve));
				if (fresh) {
					// (no worker, no copy of an earlier build, and no record of this tab having tried to isolate: a document of the site that has no script of its own, as firstVisit has it)
					await load(`${site.url}version.json`);
					await chrome.evaluate(`(async () => { sessionStorage.clear(); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); })()`);
				} else {
					await firstVisit(site.url, QUERY);
				}
				await seed(['ui.map']);
				const contexts = new Map();
				chrome.onEvent(({ method, params }) => {
					if (method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault) contexts.set(params.context.auxData.frameId, params.context.id);
					if (method === 'Runtime.executionContextDestroyed') for (const [frame, id] of contexts) if (id === params.executionContextId) contexts.delete(frame);
				});
				const inFrame = async (expression) => {
					const tree = await chrome.send('Page.getFrameTree');
					const contextId = contexts.get(tree.frameTree.childFrames?.[0]?.frame.id);
					assert(contextId, 'the frame has no page yet');
					const answer = await chrome.send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true });
					if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text);
					return answer.result.value;
				};
				try {
					await chrome.navigate(`http://localhost:${PORT + 3}/`);
					let seen = '';
					for (let tries = 0; ; tries++) {
						assert(tries < 400, `the game in the frame drew no frames in 80 s: ${seen}`);
						seen = await inFrame(`JSON.stringify({ shell: !!window.emupediaHalo, frames: window.emupediaHalo ? window.emupediaHalo.frames() : -1, starting: document.getElementById('starting').hidden ? '' : document.getElementById('starting-text').textContent,
							fatal: document.getElementById('fatal').hidden ? '' : document.getElementById('fatal-text').textContent, summary: document.getElementById('summary-browser-value').textContent, play: document.getElementById('play-note').textContent, game: document.getElementById('game').hidden ? 'hidden' : 'shown' })`).catch((error) => `(${error.message})`);
						if (/"frames":(\d+)/.test(seen) && Number(/"frames":(\d+)/.exec(seen)[1]) > 60) break;
						await sleep(200);
					}
					const got = await inFrame(`(() => ({ framed: window !== window.top, noThreads: window.haloNoThreads === true, reason: window.haloNoThreadsReason, game: typeof window.createHalo, fatal: !document.getElementById('fatal').hidden,
						rows: [...document.querySelectorAll('#checks li')].map((li) => li.className + ': ' + li.textContent) }))()`);
					same([got.framed, got.noThreads, got.reason, got.fatal], [true, true, reason, false], 'the page in the frame [framed, the build with no threads, why, a fatal error shown]');
					same(got.rows.filter((row) => row.startsWith('bad')), [], 'the checks of the launcher that failed');
					assert(got.rows.some((row) => /^good: Threads \(cross-origin isolation\) .*runs without (?:threads|them)/.test(row)), `the row of the threads says that the game runs without them: ${got.rows.join(' | ')}`);
					same(await chrome.evaluate(`[crossOriginIsolated, typeof SharedArrayBuffer]`), [false, 'undefined'], 'the page around the frame [isolated, SharedArrayBuffer]');
					const before = await inFrame(`window.emupediaHalo.frames()`);
					await sleep(1500);
					assert(await inFrame(`window.emupediaHalo.frames()`) > before, 'the game in the frame goes on drawing frames');
				} finally {
					await new Promise((resolve) => { parent.closeAllConnections(); parent.close(resolve); });
					await firstVisit(site.url, QUERY);
					await chrome.waitFor(`!!window.HaloP2P && String(window.HaloP2P.attach).includes('buildShell')`, 120000, 'boot.js to have put the shell in');
				}
			};
		const playing = { on: false, error: null };
		const startGame = async () => {
			if (playing.on) return;
			if (playing.error) throw playing.error;                                      // (the game did not start for an earlier case: the later ones do not wait for it again)
			try {
				// (a click on Play before boot.js has loaded the shell's modules starts the game as OpenCE's own page does, with no bar: a player does not click that fast, a check at a low priority does)
				await chrome.waitFor(`!!window.HaloP2P && String(window.HaloP2P.attach).includes('buildShell')`, 120000, 'boot.js to have put the shell in');
				await click('#play');
				await chrome.waitFor(`!!(window.emupediaHalo && window.emupediaHalo.shell)`, 120000, 'the shell to be built when the game starts');
				await chrome.waitFor(`window.emupediaHalo.frames() > 60 && document.getElementById('starting').hidden`, START_SECONDS * 1000, `the game to show 60 frames (${START_SECONDS} s)`);
			} catch (error) {
				playing.error = error;
				throw error;
			}
			playing.on = true;
		};

		const storageOf = (script) => chrome.evaluate(`(async () => { const root = await navigator.storage.getDirectory(); ${script} })()`);
		// (what the case put in that origin's storage; the game's files are held open until its page is left, so the removal waits for that)
		const waitForDownload = async () => {
			for (const stop = Date.now() + 180000;;) {
				const said = await chrome.evaluate(`document.getElementById('download-text').textContent`);
				if (/press Play/i.test(said)) return;
				assert(!said || /^Downloading|^The maps are still coming/.test(said), `the download ended with: ${said}`);
				assert(Date.now() < stop, `the download did not end: ${said}`);
				await sleep(100);
			}
		};
		const reset = () => storageOf(`for (const name of ['maps', 'save', 'init.txt']) { for (let i = 0; i < 40; i++) { try { await root.removeEntry(name, { recursive: true }); break; } catch (error) { if (error.name === 'NotFoundError') break; await new Promise((resolve) => setTimeout(resolve, 250)); } } } localStorage.removeItem('opence-page-wrote-init');`);
		// what maps/ holds: each file's name and length
		const listing = () => storageOf(`const maps = await root.getDirectoryHandle('maps'); const found = {}; for await (const [name, handle] of maps.entries()) found[name] = handle.kind === 'file' ? (await handle.getFile()).size : -1; return found;`);

		// A hosted test game on Blood Gulch, on the second origin of the server, when that origin's storage holds ui.map alone (which came the way a player gets it, by the launcher's button) and the
		// manifest names `manifestMaps`.  `partial` is the length of the start of Blood Gulch to leave in maps/ as a partial file.  Answers what the case checks, and end(), which takes away what it put in the storage.
		// With a `query` (the address's ?map=), the launcher is offered ui.map alone and the manifest has the others once the game starts (the launcher's button would fetch the map of the address too);
		// `slow` is the speed, in bytes a second, that the maps other than ui.map come at, from a server of its own.
		const hostedWithUiMapOnly = async (manifestMaps, { partial = 0, broken = [], query = null, slow = 0 } = {}) => {
			const origin = `http://127.0.0.1:${PORT}/`;
			// (the address: a hosted test game on Blood Gulch, or the `query` given, with the frame rate's settings)
			const hosted = query ? `${query}${QUERY ? `&${QUERY.slice(1)}` : ''}` : `${QUERY || '?'}${QUERY ? '&' : ''}set=HALO_NETWORK_TEST=host:bloodgulch`;
			for (const name of ['ui.map', 'bloodgulch.map']) assert(fs.existsSync(path.join(dataFolder, name)), `${dataFolder} has no ${name}: put the Xbox maps there first`);
			const logged = chrome.logs.length;
			// (the case of an engine without the mailbox puts OpenCE's own engine into the served site and leaves it there: this branch's engine, which asks the page for a map, is what these cases are about)
			for (const name of ['halo.js', 'halo.wasm', 'halo.data']) fs.copyFileSync(path.join(siteFolder, name), path.join(served, name));
			await chrome.send('Network.clearBrowserCache');
			const manifest = splitMaps({ from: dataFolder, names: manifestMaps, folder: path.join(served, 'data'), base: 'data/', partSize: 8 * 1024 * 1024, splitOver: 15e6 });
			for (const name of broken) manifest.maps[name].base = 'nothing-here/';
			const slowServer = slow ? await serveSlow(path.join(served, 'data'), PORT + 2, slow) : null;
			// (what the game finds when it asks: the launcher's list is read from it too, at the page's start)
			const offered = query ? { ...manifest, maps: { 'ui.map': manifest.maps['ui.map'] } } : manifest;
			fs.writeFileSync(path.join(served, 'maps.json'), formatManifest(offered));
			const end = async () => {
				slowServer?.stop();
				await load(`${origin}version.json`).catch(() => {});
				await reset().catch(() => {});
			};
			// the strip of the page's own, as it is shown: what it said and how far its bar was, each time it changed
			const watchPanel = () => chrome.evaluate(`(() => { const strip = document.getElementById('map-progress'), text = document.getElementById('map-progress-text'), bar = document.getElementById('map-progress-bar'); window.__strip = []; new MutationObserver(() => window.__strip.push([strip.hidden, text.textContent, Number(bar.getAttribute('aria-valuenow'))])).observe(strip, { childList: true, characterData: true, subtree: true, attributes: true }); })()`);
			// Play, once the launcher is ready and the shell's modules are in
			const play = async () => {
				await chrome.waitFor(`!!window.HaloP2P && String(window.HaloP2P.attach).includes('buildShell')`, 120000, 'boot.js to have put the shell in');
				await click('#play');
				await chrome.waitFor(`!!(window.emupediaHalo && window.emupediaHalo.shell)`, 120000, 'the shell to be built when the game starts');
			};
			try {
				await load(`${origin}version.json`);
				await reset();
				await firstVisit(origin, hosted);
				await chrome.waitFor(`!document.getElementById('download-block').hidden`, 30000, 'the block of the map download');
				// (the menus alone, as a player takes them who ticks ui.map in the list and presses Download: Play would fetch them and start the game, which is not wanted yet)
				await click('#download-list input[value="ui.map"]');
				await click('#download-start');
				await waitForDownload();
				await chrome.waitFor(`/ready\\.$/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 30000, 'the launcher to say ready on ui.map');
				// (the menus are there: Play is the launcher's again, and its row says so, not what Play did while they were missing)
				await chrome.waitFor(`document.getElementById('summary-data').className === 'row good' && /ready\\.$/.test(document.getElementById('summary-data-value').textContent)`, 10000, 'the Game data row to say ready once the menus are there');
				same(Object.keys(await listing()).sort(), ['.complete', 'ui.map'], 'the files in maps/ before the game');
				if (partial) {
					await chrome.evaluate(`(async () => { const bytes = new Uint8Array(await (await fetch(${JSON.stringify(`${data.url}bloodgulch.map`)})).arrayBuffer()).subarray(0, ${partial}); const maps = await (await navigator.storage.getDirectory()).getDirectoryHandle('maps'); const writable = await (await maps.getFileHandle('bloodgulch.map.partial', { create: true })).createWritable(); await writable.write(bytes); await writable.close(); })()`);
				}
				if (query) {
					// (the launcher has taken ui.map: the game asks for the others, and finds them in this manifest, from the slow server when there is one)
					const full = { ...manifest, maps: Object.fromEntries(Object.entries(manifest.maps).filter(([name]) => manifestMaps.includes(name))) };
					if (slowServer) for (const [name, entry] of Object.entries(full.maps)) if (name !== 'ui.map') entry.base = slowServer.url;
					fs.writeFileSync(path.join(served, 'maps.json'), formatManifest(full));
					// (maps.json is one of the site's files, and sw.js answers from the copy that it kept when it installed the site, which was the one of the launcher's step: the game is to find this one)
					await chrome.evaluate(`(async () => { for (const key of await caches.keys()) await (await caches.open(key)).delete('maps.json', { ignoreSearch: true }); })()`);
				}
				await watchPanel();
				await play();
			} catch (error) {
				await end();
				throw error;
			}
			// (the test's log line for each player says that the level is being played)
			const said = () => chrome.logs.slice(logged).filter((line) => /map download|couldn't find map|map missing|network test: (host|tick)|leaving|damaged|precaching of map/i.test(line)).slice(-8).join(' | ').slice(0, 900);
			const started = () => chrome.logs.slice(logged).some((line) => /network test: tick \d+ player/.test(line));
			return {
				end, logged, started, said, origin,
				// the strip's lines as they were shown, and a line of the log that matches `pattern`, from the point `from` of the log on
				lines: () => chrome.evaluate(`window.__strip.filter(([hidden]) => !hidden).map(([, text, value]) => [text, value])`),
				logged_since: (pattern, from = logged) => chrome.logs.slice(from).filter((line) => pattern.test(line)),
				// (the game says which map it has begun to precache: the level's)
				loaded: (name, from = logged) => chrome.logs.slice(from).some((line) => new RegExp(`starting precaching of map '[^']*${name}'`).test(line)),
				cancel: () => mouseClick('#map-progress-cancel'),
				// the page is loaded again at the same address and Play pressed, as a player who comes back does: what is in the storage stays
				again: async () => {
					await load(`${origin}${hosted}`);
					await chrome.waitFor(`window.crossOriginIsolated && /ready\\.$/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 60000, 'the launcher to be ready again');
					await watchPanel();
					await play();
				},
				stored: listing,
				digest: (name) => storageOf(`const file = await (await (await root.getDirectoryHandle('maps')).getFileHandle(${JSON.stringify(name)})).getFile(); return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join('');`),
				errors: () => chrome.logs.slice(Math.max(logged, shownPage)).filter((line) => /^exception:/.test(line)),
				levelStarts: async () => {
					for (let i = 0; i < 480 && !started(); i++) await sleep(500);
					assert(started(), `the test game did not start on the downloaded map in 240 s (no line of the network test for a player); the page logged: ${said()}`);
				},
			};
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
					// (the rows of a panel that was closed are still in the page: it is open when it is not hidden or fading out and has a size, as PANEL's shown() says)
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
			['game-data-words: with the maps offered for download and none in the browser, Game data has no controls for a disc image and says nothing of one', async () => {
				const names = mapNames();
				// (no maps in the page's storage: the launcher's own line is "No game data yet: choose your disc image ...", which the page says right while the downloads are shown)
				await chrome.evaluate(`(async () => { const root = await navigator.storage.getDirectory(); await root.removeEntry('maps', { recursive: true }).catch(() => {}); })()`);
				await load(site.url + QUERY);
				await chrome.waitFor(`window.crossOriginIsolated && /^No /.test(document.getElementById('data-status').textContent)`, 60000, 'the line about the game data, with no maps');
				await chrome.waitFor(`!document.getElementById('download-block').hidden`, 30000, 'the block of downloads');
				await sleep(500);
				const got = await chrome.evaluate(`(() => {
					const block = document.getElementById('import-block');
					return { status: document.getElementById('data-status').textContent, importShown: getComputedStyle(block).display !== 'none' && block.getBoundingClientRect().height > 0,
						ids: ['image-label', 'image-input', 'folder-label', 'folder-input'].every((id) => !!document.getElementById(id)), downloads: document.getElementById('download-block').getBoundingClientRect().height > 0,
						panel: document.getElementById('data-panel').innerText.replace(/\\s+/g, ' '), play: document.getElementById('summary-data-value').textContent };
				})()`);
				try {
					same([got.status, got.importShown, got.ids, got.downloads], ['No maps in this browser yet.', false, true, true], 'the line about the data, the import controls shown, their ids, the downloads shown');
					assert(!/disc image|maps folder/i.test(got.panel), `Game data still talks of a disc image: ${got.panel.slice(0, 300)}`);
				} finally {
					// (the maps the next cases need)
					await seed(names);
					await load(site.url + QUERY);
					await chrome.waitFor(`window.crossOriginIsolated && /ready/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 60000, 'the data to be ready and Play enabled');
				}
			}],
			['this-browser-row: This browser is a row of Ready to play whose arrow opens its checks, and has no item in the menu', async () => {
				const state = () => chrome.evaluate(`(() => { const fold = document.getElementById('browser-fold'), first = document.querySelector('#checks li');
					return { menu: [...document.querySelectorAll('#launcher .menu > a')].map((a) => a.textContent), open: fold.open, value: document.getElementById('summary-browser-value').textContent,
						shown: !!first.checkVisibility?.({ contentVisibilityAuto: true, visibilityProperty: true }) && first.getBoundingClientRect().height > 0, count: document.querySelectorAll('#checks li').length }; })()`);
				const before = await state();
				assert(!before.menu.includes('This browser'), `the menu has This browser: ${before.menu}`);
				assert(before.menu.includes('Multiplayer'), `the menu has no Multiplayer: ${before.menu}`);
				same([before.open, before.shown, /runs the game/i.test(before.value), before.count >= 5], [false, false, true, true], 'the row before a click (open, checks shown, value, checks)');
				await click('#summary-browser');
				await sleep(300);
				const after = await state();
				same([after.open, after.shown], [true, true], 'the row after a click (open, checks shown)');
				await click('#summary-browser');
				await sleep(300);
				same((await state()).open, false, 'the fold after a second click');
			}],
			['multiplayer-layout: Create server is at the right of the Servers title, and Join server at the right of each server, whatever the length of its words', async () => {
				const got = await chrome.evaluate(`(async () => {
					const rect = (element) => element.getBoundingClientRect();
					const title = rect(document.getElementById('servers-title')), create = document.getElementById('room-create'), head = document.getElementById('servers-head');
					const list = document.getElementById('servers-list');
					// (two servers as OpenCE's servers.js makes them, one with a few words and one with many: it writes Play here, which the page says again)
					const make = (detail) => {
						const item = document.createElement('li'), label = document.createElement('span'), name = document.createElement('span'), words = document.createElement('span'), button = document.createElement('button');
						name.className = 'name'; name.textContent = 'A server'; words.className = 'detail'; words.textContent = detail; label.append(name, words);
						button.textContent = 'Play here'; item.append(label, button);
						return item;
					};
					const short = make('short'), long = make('a very long line of words that goes on and on '.repeat(8));
					list.append(short, long);
					await new Promise((resolve) => setTimeout(resolve, 300));
					const servers = [short, long].map((item) => {
						const box = rect(item), button = rect(item.querySelector('button')), words = rect(item.querySelector('span'));
						return { text: item.querySelector('button').textContent, gapAtRight: Math.round(box.right - button.right), underWords: button.top >= words.bottom - 1, overWords: button.left < words.right - 1 };
					});
					short.remove(); long.remove();
					// (Refresh list is at the right of Create server, and is the last of the row: it is the one at the right edge)
					const button = rect(create), refresh = rect(document.getElementById('servers-refresh'));
					return { text: create.textContent, left: title.right <= button.left, sameRow: Math.abs((title.top + title.bottom) / 2 - (button.top + button.bottom) / 2) < 30, gapAtRight: Math.round(rect(head).right - refresh.right), beside: Math.round(refresh.left - button.right), servers };
				})()`);
				same([got.text, got.left, got.sameRow], ['Create server', true, true], 'the button of the title (words, at the right of the title, in its row)');
				assert(got.gapAtRight >= 20 && got.gapAtRight <= 36, `Refresh list is ${got.gapAtRight} px from the right edge of the title's row`);
				assert(got.beside >= 8 && got.beside <= 16, `Refresh list is ${got.beside} px from Create server`);
				for (const server of got.servers) {
					same([server.text, server.underWords, server.overWords], ['Join server', false, false], 'a server\'s button (words, under the words, over them)');
					assert(server.gapAtRight >= 6 && server.gapAtRight <= 14, `a server's button is ${server.gapAtRight} px from the right edge of its row`);
				}
			}],
			['button-icons: every button of the launcher that is shown has an icon before its words, in the colour of the words, and Refresh list is at the right of Create server in the title of the servers', async () => {
				const got = await chrome.evaluate(`(() => {
					const list = document.getElementById('servers-list'), item = document.createElement('li'), button = document.createElement('button');
					button.textContent = 'Play here'; item.id = 'icon-fixture'; item.append(document.createElement('span'), button); list.append(item);
					const ids = ['play', 'room-create', 'servers-refresh', 'download-start', 'persist', 'export-saves', 'download-log', 'delete-data', 'ce-files-label', 'ce-folder-label', 'mcc-folder-label', 'mod-label'];
					const look = (element) => { const before = getComputedStyle(element, '::before'), box = element.getBoundingClientRect(); return { id: element.id || element.className, content: before.content, mask: before.maskImage, colour: before.backgroundColor === getComputedStyle(element).color, width: parseFloat(before.width) > 10 }; };
					const icons = ids.map((id) => document.getElementById(id)).map(look);
					icons.push(look(button));
					item.remove();
					const create = document.getElementById('room-create').getBoundingClientRect(), refresh = document.getElementById('servers-refresh').getBoundingClientRect(), title = document.getElementById('servers-title').getBoundingClientRect();
					return { icons, order: title.right <= create.left && create.right <= refresh.left, sameRow: Math.abs(create.top - refresh.top) < 4, refreshText: document.getElementById('servers-refresh').textContent };
				})()`);
				for (const icon of got.icons) {
					assert(icon.content === '""' && icon.mask && icon.mask !== 'none' && icon.colour && icon.width, `the button ${icon.id} has no icon in the colour of its words: ${JSON.stringify(icon)}`);
				}
				same([got.order, got.sameRow, got.refreshText], [true, true, 'Refresh list'], 'the title, Create server and Refresh list, in a row');
			}],
			['tooltips: what has a title shows it in a panel of the page\'s look, not the browser\'s, also on a disabled button, and the title is back when the pointer has gone', async () => {
				// (two buttons as OpenCE's servers.js makes them: the one that can be pressed, and one that cannot, whose title says why)
				const ENABLED = 'Start the game and join this server', DISABLED = 'A password: join it from the game\'s server browser';
				await chrome.evaluate(`(() => {
					const list = document.getElementById('servers-list'), item = document.createElement('li'), label = document.createElement('span'), name = document.createElement('span');
					item.id = 'tip-fixture'; name.className = 'name'; name.textContent = 'A server'; label.append(name);
					const make = (id, text, title, disabled) => { const b = document.createElement('button'); b.id = id; b.textContent = text; b.title = title; b.disabled = disabled; return b; };
					item.append(label, make('tip-enabled', 'Play here', ${JSON.stringify(ENABLED)}, false), make('tip-disabled', 'Play here', ${JSON.stringify(DISABLED)}, true));
					list.append(item);
					item.scrollIntoView({ block: 'center' });
				})()`);
				await sleep(400);
				const move = async (x, y) => { await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' }); };
				const centre = (id) => chrome.evaluate(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
				const read = (id) => chrome.evaluate(`(() => {
					const tip = document.getElementById('page-tip'), button = document.getElementById(${JSON.stringify(id)}), t = tip.getBoundingClientRect(), b = button.getBoundingClientRect(), style = getComputedStyle(tip);
					return { shown: !tip.hidden, text: tip.textContent, title: button.getAttribute('title'), described: button.getAttribute('aria-describedby'), below: t.top >= b.bottom, inside: t.left >= 0 && t.right <= innerWidth && t.top >= 0 && t.bottom <= innerHeight,
						border: style.borderTopColor, background: style.backgroundColor, radius: style.borderTopLeftRadius, size: style.fontSize };
				})()`);
				try {
					// (the page's own buttons and rows, which have a title each: Create server, Keep this site's data, the row of This browser)
					for (const id of ['room-create', 'persist', 'summary-browser']) {
						await chrome.evaluate(`document.getElementById(${JSON.stringify(id)}).scrollIntoView({ block: 'center' })`);
						await sleep(400);
						const wanted = await chrome.evaluate(`document.getElementById(${JSON.stringify(id)}).getAttribute('title')`);
						assert(wanted && wanted.length >= 20, `#${id} has no title`);
						const at = await centre(id);
						await move(at.x, at.y);
						await sleep(900);
						const up = await read(id);
						same([up.shown, up.text, up.title], [true, wanted, null], `#${id}: the tooltip of the page (shown, its words, the title taken off while it is up)`);
						await move(3, 3);
						await sleep(400);
						same((await read(id)).title, wanted, `#${id}: the title is back`);
					}
					await chrome.evaluate(`document.getElementById('tip-fixture').scrollIntoView({ block: 'center' })`);
					await sleep(400);
					for (const [id, title] of [['tip-enabled', ENABLED], ['tip-disabled', DISABLED]]) {
						const at = await centre(id);
						await move(at.x, at.y);
						await sleep(900);
						const up = await read(id);
						same([up.shown, up.text, up.title, up.described, up.below, up.inside], [true, title, null, 'page-tip', true, true], `${id}: the tooltip (shown, words, the title taken off, described by it, under the button, inside the window)`);
						same([up.border, up.radius, up.size], ['rgb(34, 153, 255)', '10px', '14px'], `${id}: the tooltip's look (border, corners, size of the words)`);
						assert(/^rgba\(0, 14, 35, 0\.96\)$/.test(up.background), `${id}: the tooltip's background is ${up.background}`);
						await move(3, 3);
						await sleep(400);
						const down = await read(id);
						same([down.shown, down.title, down.described], [false, title, null], `${id}: after the pointer has gone (shown, the title back, no description)`);
					}
				} finally {
					await chrome.evaluate(`document.getElementById('tip-fixture')?.remove()`);
				}
			}],
			['menu-snap: the menu of the launcher does not move before it sticks: it is where it sticks from the top of the page', async () => {
				const at = (scroll) => chrome.evaluate(`(async () => { window.scrollTo(0, ${scroll}); await new Promise((resolve) => setTimeout(resolve, 250)); return [Math.round(scrollY), Math.round(document.querySelector('#launcher .menu').getBoundingClientRect().top), Math.round(document.querySelector('#launcher .masthead').getBoundingClientRect().bottom)]; })()`);
				const where = [];
				for (const scroll of [0, 8, 20, 40, 300, 0]) where.push(await at(scroll));
				// (the window of the check is wide enough for the menu beside the screens; the menu's top is the same wherever the page is scrolled to)
				const tops = new Set(where.map(([, top]) => top));
				assert(tops.size === 1, `the menu's top moves: ${JSON.stringify(where)}`);
				assert(where[0][1] - where[0][2] === 40, `the menu is ${where[0][1] - where[0][2]} px under the masthead: ${JSON.stringify(where)}`);
			}],
			['menu-joins-content: the menu of the launcher touches the screens beside it, with no gap', async () => {
				const got = await chrome.evaluate(`(() => { window.scrollTo(0, 0); const menu = document.querySelector('#launcher .menu').getBoundingClientRect(), screens = document.querySelector('#launcher .screens').getBoundingClientRect(); return { gap: Math.round((screens.left - menu.right) * 10) / 10, side: menu.right <= screens.left + 0.5 && Math.abs(menu.top - screens.top) < 60 }; })()`);
				same([got.gap, got.side], [0, true], 'the space between the menu and the screens (px), and whether they are side by side');
			}],
			['menu-connects: the chosen item of the menu opens the left edge of its screen where the item is, and a screen that a link has taken to the top stops level with the menu', async () => {
				const got = await chrome.evaluate(`(async () => {
					const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
					const read = () => {
						const link = document.querySelector('#launcher .menu .menu-current'), screen = document.getElementById(link.getAttribute('href').slice(1)), item = link.getBoundingClientRect(), box = screen.getBoundingClientRect();
						const others = [...document.querySelectorAll('#launcher .screen')].filter((other) => other !== screen).map((other) => other.style.getPropertyValue('--clear-top') + other.style.getPropertyValue('--clear-bottom'));
						// (the item draws its own connection to the edge: a bar in its box, laid on the window; the screen is told only how far the item is from its ends)
						return { name: link.textContent, radii: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map((side) => parseFloat(getComputedStyle(screen)[side])),
							clear: [parseFloat(screen.style.getPropertyValue('--clear-top')), parseFloat(screen.style.getPropertyValue('--clear-bottom'))], level: box.top - document.querySelector('#launcher .menu').getBoundingClientRect().top, othersHave: others.filter(Boolean).length, bar: (() => { const b = getComputedStyle(link, '::after'); return [b.position, b.backgroundAttachment, parseFloat(b.width)]; })(), gaps: [screen.style.getPropertyValue('--gap-top'), screen.style.getPropertyValue('--gap-bottom')], ring: getComputedStyle(screen, '::before').content };
					};
					window.scrollTo(0, 0); await wait(400);
					const first = read();
					document.querySelector('#launcher .menu a[href="#data-panel"]').click(); await wait(1500);
					const second = read();
					// (scrolled a good way down inside the screen: the screen has moved by hundreds of pixels and the opening is where the item is)
					const high = Math.round(document.getElementById('data-panel').getBoundingClientRect().top + scrollY);
					window.scrollTo(0, high + 300); await wait(600);
					const scrolled = read();
					document.querySelector('#launcher .menu a[href="#play-panel"]').click(); await wait(1500);
					return { first, second, scrolled, back: read() };
				})()`);
				for (const [name, state] of Object.entries(got)) {
					// (the connection is a bar of the item, which is laid on the window as the page's own gradient is: the screen has no opening to be placed, no ring, and only the current one is told its distances)
					same([state.bar[0], state.bar[1], state.bar[2]], ['absolute', 'fixed', 4], `${name} (${state.name}): the bar of the item (position, attachment, width: the line, 2, and a pixel on each side)`);
					same([state.gaps, state.ring], [['', ''], 'none'], `${name} (${state.name}): what the screen has of an opening, and of a ring`);
					same(state.othersHave, 0, `${name} (${state.name}): screens that are told their item's distances besides the current one`);
					// (the corners of the screen are round, the left ones no rounder than the edge above and below the item is long: [top left, top right, bottom right, bottom left])
					// (the distances are there while the item is beside the screen, and the corners are the screen's own, 18, while they are not)
					const round = (clear) => (Number.isNaN(clear) ? 18 : Math.min(18, Math.max(0, clear)));
					assert(Math.abs(state.radii[0] - round(state.clear[0])) <= 1 && Math.abs(state.radii[3] - round(state.clear[1])) <= 1 && state.radii[1] === 18 && state.radii[2] === 18, `${name} (${state.name}): the corners are ${state.radii}, the item is ${state.clear} from the ends of the screen`);
				}
				same([got.first.name, got.second.name, got.scrolled.name, got.back.name], ['Play', 'Game data', 'Game data', 'Play'], 'the chosen items');
				for (const name of ['second', 'back']) assert(Math.abs(got[name].level) <= 1, `a screen taken to the top is ${got[name].level} px from level with the menu (${name})`);
				// (all the way down the page: the chosen item is never half in a gap between two screens, or below the end of its own: the screen that it names holds the whole of it; the screens are as far
				// apart as the items are, which is what makes this so at every place and not only at the places that a few steps happen to land on; and every item is the chosen one somewhere, the last as well)
				const walk = (step) => chrome.evaluate(`(async () => {
					const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
					const bad = [], chosen = [];
					window.scrollTo(0, 0); await wait(300);
					for (let y = 0; ; y += ${step}) {
						const max = document.documentElement.scrollHeight - innerHeight;
						window.scrollTo(0, Math.min(y, max)); await wait(90);
						const link = document.querySelector('#launcher .menu .menu-current'), screen = document.getElementById(link.getAttribute('href').slice(1));
						const item = link.getBoundingClientRect(), box = screen.getBoundingClientRect();
						if (chosen[chosen.length - 1] !== link.textContent) chosen.push(link.textContent);
						if (!(box.top <= item.top + 1 && box.bottom >= item.bottom - 1)) bad.push([Math.round(scrollY), link.textContent, Math.round(item.top), Math.round(item.bottom), Math.round(box.top), Math.round(box.bottom)]);
						if (y >= max + ${step}) break;
					}
					window.scrollTo(0, 0);
					return { bad, chosen, gaps: [getComputedStyle(document.querySelector('#launcher .screens')).rowGap, getComputedStyle(document.querySelector('#launcher .menu')).rowGap], height: innerHeight };
				})()`);
				const items = ['Play', 'Multiplayer', 'Game data', 'Custom maps', 'Mods', 'About'];
				const away = await walk(37);
				same(away.gaps[0], away.gaps[1], 'the gap between the screens, and the one between the items of the menu');
				same(away.bad, [], 'the places where the chosen item is not wholly beside its screen: [scroll, top and bottom of the item, top and bottom of the screen]');
				same(away.chosen, items, 'the items that are chosen as the page is scrolled to its end');
				// (a window taller than the page needs: the last screen is as tall as its item needs, so that the last item is chosen at the end of the page too)
				await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1250, deviceScaleFactor: 1, mobile: false });
				try {
					await sleep(700);
					const tall = await walk(37);
					same(tall.height, 1250, 'the height of the window');
					same(tall.bad, [], 'the places where the chosen item is not wholly beside its screen, in a window of 1250 px: [scroll, top and bottom of the item, top and bottom of the screen]');
					same(tall.chosen, items, 'the items that are chosen as the page is scrolled to its end, in a window of 1250 px');
					// (at the end of the page the last screen is as tall as its words, and the room that it needs to reach its item is below it, outside it: a screen with empty room inside it is not what is asked for)
					const end = await chrome.evaluate(`(async () => {
						window.scrollTo(0, document.documentElement.scrollHeight); await new Promise((resolve) => setTimeout(resolve, 400));
						const about = document.getElementById('about-panel'), last = about.lastElementChild.getBoundingClientRect(), box = about.getBoundingClientRect(), room = about.parentElement.getBoundingClientRect();
						window.scrollTo(0, 0);
						return { empty: Math.round(box.bottom - last.bottom), room: Math.round(room.bottom - box.bottom) };
					})()`);
					assert(end.empty >= 0 && end.empty <= 4, `${end.empty} px of the last screen are empty under its last band`);
					assert(end.room > 100, `the room for the last screen to reach its item is ${end.room} px, below the screen`);
				} finally {
					await chrome.send('Emulation.clearDeviceMetricsOverride', {});
					await sleep(400);
				}
			}],
			['menu-junction-pixels: where the chosen item meets the edge of its screen, the edge ends on the same device pixel as the line of the item does, at every pixel ratio: no notch, and no overhang', async () => {
				const shoot = async () => decodePng(Buffer.from((await chrome.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
				const wrong = [];
				for (const ratio of [1, 1.25, 1.5, 1.75, 2, 3]) {
					await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: ratio, mobile: false });
					try {
						await sleep(600);
						for (const target of ['multiplayer-panel', 'data-panel', 'maps-panel', 'play-panel']) {
							await chrome.evaluate(`document.querySelector('#launcher .menu a[href="#${target}"]').click()`);
							await sleep(1600);
							const where = await chrome.evaluate(`(() => { const link = document.querySelector('#launcher .menu .menu-current'), r = link.getBoundingClientRect(); return { name: link.textContent, top: r.top, right: r.right, bottom: r.bottom, ratio: devicePixelRatio }; })()`);
							const picture = await shoot(), device = (css) => Math.round(css * where.ratio), label = `${ratio} ${where.name}`;
							const lit = (x, y) => isEdgeColour(picture.at(x, y));
							// (the first column of the edge of the screen: where two lit pixels are side by side in a row under the item, within a few of where the item ends)
							let edge = null;
							for (let x = device(where.right) - 3; x <= device(where.right) + 4 && edge === null; x++) if (lit(x, device(where.bottom) + 3) && lit(x + 1, device(where.bottom) + 3)) edge = x;
							if (edge === null) { wrong.push(`${label}: no edge of the screen under the item`); continue; }
							const inside = edge - 4;       // (a column inside the item, near its right end: its lines are lit there)
							// the lines of the item, as drawn: the rows that are lit in that column near the top and near the bottom of the item
							const run = (x, from, to) => { const rows = []; for (let y = from; y < to; y++) if (lit(x, y)) rows.push(y); return rows; };
							const top = run(inside, device(where.top) - 3, device(where.top) + 8), bottom = run(inside, device(where.bottom) - 8, device(where.bottom) + 3);
							// (at a pixel ratio that is not a whole number the browser smooths the lines of the item, and the top and the bottom of it may show a different number of rows lit: what is asked is where they end)
							if (!top.length || !bottom.length) { wrong.push(`${label}: the lines of the item are ${top.length} and ${bottom.length} rows`); continue; }
							// the bottom junction: under the item, from inside the opening on, the edge begins on the first row of the bottom line
							const opening = top[top.length - 1] + 3;
							let below = null;
							for (let y = opening; y < bottom[bottom.length - 1] + 12 && below === null; y++) if (lit(edge, y) && lit(edge, y + 1)) below = y;
							if (below !== bottom[0]) wrong.push(`${label}: the edge begins again at row ${below} under the item, its bottom line begins at row ${bottom[0]}`);
							// the top junction: above the item, the edge ends on the last row of the top line (an item at the top of its screen has no edge above it: its line goes on into the screen's)
							if (where.name !== 'Play') {
								let above = null;
								for (let y = opening; y >= device(where.top) - 12 && above === null; y--) if (lit(edge, y) && lit(edge, y - 1)) above = y;
								if (above !== top[top.length - 1]) wrong.push(`${label}: the edge ends at row ${above} above the item, its top line ends at row ${top[top.length - 1]}`);
							}
						}
					} finally {
						await chrome.send('Emulation.clearDeviceMetricsOverride', {});
					}
				}
				await sleep(400);
				same(wrong, [], 'the places where the edge and the lines of the item do not meet on the same device pixel');
			}],
			['menu-text-centred: the capitals of every item of the menu are within half a pixel of the middle of the item, at 1, 2 and 4 device pixels to the pixel, and every item is a whole number of pixels tall', async () => {
				const wrong = [];
				for (const ratio of [1, 2, 4]) {
					await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: ratio, mobile: false });
					try {
						await sleep(600);
						await chrome.evaluate(`window.scrollTo(0, 0)`);
						await sleep(500);
						const items = await chrome.evaluate(`[...document.querySelectorAll('#launcher .menu > a')].map((a) => { const r = a.getBoundingClientRect(); return { name: a.textContent, left: r.left, top: r.top, width: r.width, height: r.height }; })`);
						const picture = decodePng(Buffer.from((await chrome.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
						for (const item of items) {
							if (!Number.isInteger(item.height)) wrong.push(`${item.name}: ${item.height} px tall`);
							// the lit pixels that are the words: not the item's own lines (they are inside the border) and, for the chosen item, not the glow (it is far dimmer than white)
							let first = Infinity, last = -Infinity;
							for (let y = Math.round((item.top + 4) * ratio); y < Math.round((item.top + item.height - 4) * ratio); y++) for (let x = Math.round((item.left + 12) * ratio); x < Math.round((item.left + item.width - 12) * ratio); x++) {
								const [r, g, b] = picture.at(x, y);
								if (b > 200 && (Math.max(r, g) > 120 || b > 240)) { first = Math.min(first, y); last = Math.max(last, y); }
							}
							const middle = ((first / ratio - item.top) + ((last + 1) / ratio - item.top)) / 2, off = middle - item.height / 2;
							if (!(Math.abs(off) <= 0.75)) wrong.push(`${ratio} ${item.name}: the capitals are ${off.toFixed(2)} px from the middle`);
						}
					} finally {
						await chrome.send('Emulation.clearDeviceMetricsOverride', {});
					}
				}
				await sleep(400);
				same(wrong, [], 'the items whose words are not in the middle');
			}],
			['menu-hover: an item that the pointer is on is lit but not joined to a screen, and the chosen item stays joined under the pointer', async () => {
				await chrome.evaluate(`window.scrollTo(0, 0)`);
				await sleep(400);
				const move = (x, y) => chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' });
				const centre = (label) => chrome.evaluate(`(() => { const r = [...document.querySelectorAll('#launcher .menu > a')].find((a) => a.textContent === ${JSON.stringify(label)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
				const look = (label) => chrome.evaluate(`(() => { const a = [...document.querySelectorAll('#launcher .menu > a')].find((a) => a.textContent === ${JSON.stringify(label)}); const s = getComputedStyle(a), screen = document.getElementById(a.getAttribute('href').slice(1)); return { border: s.borderTopColor, background: s.backgroundColor, joined: screen.style.getPropertyValue('--clear-top') !== '', hovered: a.matches(':hover') }; })()`);
				const other = await centre('Game data');
				await move(other.x, other.y);
				await sleep(300);
				const lit = await look('Game data');
				same([lit.hovered, lit.border, lit.background, lit.joined], [true, 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', false], 'an item under the pointer (hovered, its border, its fill: none, the white words are enough, joined to its screen)');
				const chosen = await centre('Play');
				await move(chosen.x, chosen.y);
				await sleep(300);
				const kept = await look('Play');
				same([kept.hovered, kept.border, kept.background, kept.joined], [true, 'rgb(34, 153, 255)', 'rgba(0, 10, 24, 0.55)', true], 'the chosen item under the pointer (hovered, its border, its fill, joined to its screen)');
				await move(3, 3);
			}],
			['row-links: Game data and Mods of Ready to play are links that take the reader to their screens, like the arrow of This browser', async () => {
				const go = (id) => chrome.evaluate(`(async () => { window.scrollTo(0, 0); await new Promise((resolve) => setTimeout(resolve, 400)); const row = document.getElementById(${JSON.stringify(id)}); const tag = row.tagName, href = row.getAttribute('href'); row.click(); await new Promise((resolve) => setTimeout(resolve, 1500));
					const link = document.querySelector('#launcher .menu .menu-current'), screen = document.getElementById(href.slice(1)), box = screen.getBoundingClientRect(), item = link.getBoundingClientRect();
					return { tag, href, hash: location.hash, current: link.textContent, beside: box.top <= (item.top + item.bottom) / 2 && box.bottom >= (item.top + item.bottom) / 2, seen: box.top < innerHeight && box.bottom > 0, arrow: getComputedStyle(row, '::after').content }; })()`);
				const data = await go('summary-data');
				same([data.tag, data.href, data.hash, data.current, data.beside, data.seen, data.arrow], ['A', '#data-panel', '#data-panel', 'Game data', true, true, '""'], 'the Game data row (tag, link, where it went, the chosen item, beside its screen, in view, an arrow)');
				const mods = await go('summary-mods');
				same([mods.tag, mods.href, mods.hash, mods.current, mods.beside, mods.seen, mods.arrow], ['A', '#mods-panel', '#mods-panel', 'Mods', true, true, '""'], 'the Mods row (the same)');
				await chrome.evaluate(`window.scrollTo(0, 0)`);
			}],
			['phone-layout: on a phone the page does not scroll sideways, the masthead is one line with a button that opens the menu as a list over the page, an item takes its screen to just under the masthead and shuts the list, the chosen item follows the page, what a thumb touches is 44 px, and a phone on its side and a tablet have the same', async () => {
				const measure = (script) => chrome.evaluate(`(async () => { const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)); ${script} })()`);
				const phone = async (width, height) => {
					await chrome.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true, screenWidth: width, screenHeight: height });
					await chrome.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
					await sleep(900);
				};
				// (the menu is opened with its button, an item is clicked, and the screen that it names is looked for: how far under the masthead its top is, which item is chosen, and whether the list is shut)
				const take = (label) => measure(`
					window.scrollTo(0, 0); await wait(400);
					document.getElementById('menu-toggle').click(); await wait(300);
					const link = [...document.querySelectorAll('#launcher .menu > a')].find((a) => a.textContent === ${JSON.stringify(label)});
					link.click();
					await wait(1800);
					const masthead = document.querySelector('#launcher .masthead').getBoundingClientRect(), now = document.querySelector('#launcher .menu .menu-current'), screen = document.getElementById(link.getAttribute('href').slice(1));
					return { chosen: now.textContent, top: Math.round(screen.getBoundingClientRect().top - masthead.bottom), shut: !document.getElementById('launcher').classList.contains('menu-open'), hash: location.hash, href: link.getAttribute('href') };`);
				const centre = (selector) => chrome.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
				const tap = async ({ x, y }) => {
					await chrome.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
					await chrome.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
					await sleep(900);
				};
				const isOpen = () => chrome.evaluate(`document.getElementById('launcher').classList.contains('menu-open')`);
				const labels = ['Play', 'Multiplayer', 'Game data', 'Custom maps', 'Mods', 'About'];
				try {
					await phone(390, 844);
					const got = await measure(`
						window.scrollTo(0, 0); await wait(500);
						const rect = (e) => e.getBoundingClientRect(), masthead = document.querySelector('#launcher .masthead'), toggle = document.getElementById('menu-toggle'), menu = document.querySelector('#launcher .menu');
						const out = { sideways: [document.documentElement.scrollWidth, innerWidth], masthead: Math.round(rect(masthead).height), title: Math.round(rect(document.querySelector('#launcher .masthead h1')).height),
							burger: [Math.round(rect(toggle).width), Math.round(rect(toggle).height), Math.round(innerWidth - rect(toggle).right)], shut: getComputedStyle(menu).display, label: toggle.getAttribute('aria-label') };
						window.scrollTo(0, 3000); await wait(500);
						out.stuck = Math.round(rect(masthead).top);
						toggle.click(); await wait(400);
						const items = [...menu.querySelectorAll(':scope > a')], veil = document.getElementById('menu-backdrop');
						out.open = { display: getComputedStyle(menu).display, top: Math.round(rect(menu).top - rect(masthead).bottom), width: Math.round(rect(menu).width), shortest: Math.round(Math.min(...items.map((a) => rect(a).height))), items: items.map((a) => a.textContent),
							expanded: toggle.getAttribute('aria-expanded'), label: toggle.getAttribute('aria-label'), veil: [getComputedStyle(veil).display, Math.round(rect(veil).top - rect(masthead).bottom), Math.round(rect(veil).bottom)], fits: rect(menu).bottom <= innerHeight, note: !!menu.querySelector('.menu-note a') && rect(menu.querySelector('.menu-note a')).height > 0 };
						toggle.click(); await wait(300);
						out.after = getComputedStyle(menu).display;
						window.scrollTo(0, 0); await wait(300);
						return out;`);
					same(got.sideways, [390, 390], 'the width of the page, and of the window: the page does not scroll sideways');
					assert(got.masthead >= 56 && got.masthead <= 72, `the masthead is ${got.masthead} px tall`);
					assert(got.title <= 32, `the name in the masthead is ${got.title} px tall: it is on more than one line`);
					assert(got.burger[0] === 44 && got.burger[1] === 44 && got.burger[2] >= 8 && got.burger[2] <= 16, `the button is ${got.burger[0]} x ${got.burger[1]}, ${got.burger[2]} px from the right edge`);
					same([got.shut, got.label, got.stuck], ['none', 'Open the menu', 0], 'the menu while it is shut (not there), the words of the button, and where the masthead is when the page is scrolled down (stuck at the top)');
					same([got.open.display, got.open.top, got.open.width, got.open.items, got.open.expanded, got.open.label], ['flex', 0, 390, labels, 'true', 'Close the menu'], 'the open menu (shown, under the masthead, as wide as the window, its items, the button says so)');
					assert(got.open.shortest >= 44, `the shortest item of the menu is ${got.open.shortest} px tall`);
					same([got.open.veil, got.open.fits, got.open.note, got.after], [['block', 0, 844], true, true, 'none'], 'the dimmed page under the menu (shown, from the masthead to the bottom of the window), the menu inside the window, the link to Discord in it, and the menu once shut again');
					for (const label of labels) {
						const state = await take(label);
						same([state.chosen, state.shut, state.hash], [label, true, state.href], `${label}: the chosen item, the menu shut, where it went`);
						assert(state.top >= 11 && (state.top <= 13 || label === 'Play' || label === 'About'), `${label}: the screen is ${state.top} px under the masthead, a link takes it to 12`);
					}
					// (a thumb: real taps on the button, on an item, on the dimmed page, and the keyboard's Escape)
					await chrome.evaluate(`window.scrollTo(0, 0)`);
					await sleep(500);
					await tap(await centre('#menu-toggle'));
					assert(await isOpen(), 'a tap on the button does not open the menu');
					await tap(await chrome.evaluate(`(() => { const r = [...document.querySelectorAll('#launcher .menu > a')].find((a) => a.textContent === 'Game data').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`));
					await sleep(900);
					same([await isOpen(), await chrome.evaluate(`[document.querySelector('#launcher .menu .menu-current').textContent, location.hash]`)], [false, ['Game data', '#data-panel']], 'a tap on the item Game data (the menu open, the chosen item, where it went)');
					await tap(await centre('#menu-toggle'));
					assert(await isOpen(), 'the menu is not open again');
					await tap({ x: 195, y: 820 });
					assert(!(await isOpen()), 'a tap on the dimmed page does not shut the menu');
					await tap(await centre('#menu-toggle'));
					await chrome.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
					same([await isOpen(), await chrome.evaluate(`document.activeElement.id`)], [false, 'menu-toggle'], 'Escape (the menu open, what has the keyboard)');
					// (all the way down the page: the chosen item is the last screen whose top has passed under the masthead, and the last at the end of the page, and every item is the chosen one somewhere)
					const walk = await measure(`
						const bad = [], chosen = [], screens = [...document.querySelectorAll('#launcher .screens .screen')];
						window.scrollTo(0, 0); await wait(400);
						for (let y = 0; ; y += 97) {
							const max = document.documentElement.scrollHeight - innerHeight;
							window.scrollTo(0, Math.min(y, max)); await wait(70);
							const line = document.querySelector('#launcher .masthead').getBoundingClientRect().bottom + 48, link = document.querySelector('#launcher .menu .menu-current');
							const want = scrollY + innerHeight >= document.documentElement.scrollHeight - 2 ? screens[screens.length - 1] : [...screens].reverse().find((s) => s.getBoundingClientRect().top <= line) || screens[0];
							const edge = screens.some((s) => Math.abs(s.getBoundingClientRect().top - line) <= 3);
							if (chosen[chosen.length - 1] !== link.textContent) chosen.push(link.textContent);
							if (!edge && link.getAttribute('href').slice(1) !== want.id) bad.push([Math.round(scrollY), link.textContent, want.id]);
							if (y >= max + 97) break;
						}
						window.scrollTo(0, 0);
						return { bad, chosen };`);
					same(walk.bad, [], 'the places where the chosen item is not the screen that has passed under the masthead: [scroll, item, screen]');
					same(walk.chosen, labels, 'the items that are chosen as the page is scrolled to its end');
					// (what a thumb touches: every button, link and row that is on the screen is 44 px tall at least, a server's button is as wide as its row and under its words, a row that opens another place is two lines)
					const taps = await measure(`
						const list = document.getElementById('servers-list'), kept = [...list.childNodes];
						const item = document.createElement('li'), label = document.createElement('span'), join = document.createElement('button');
						const name = Object.assign(document.createElement('span'), { className: 'name', textContent: 'A server with a longish name' }), detail = Object.assign(document.createElement('span'), { className: 'detail', textContent: 'b30, Slayer, 4/16 players, eu, dedicated, by someone' });
						label.append(name, detail); join.textContent = 'Play here'; item.append(label, join); list.replaceChildren(item);
						await wait(300);
						const small = [], seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
						for (const e of document.querySelectorAll('#launcher button, #launcher .button, #launcher a.row, #launcher summary.row, #launcher .button-bar.links a')) {
							if (!seen(e)) continue;
							const r = e.getBoundingClientRect();
							if (r.height < 44) small.push((e.id || e.textContent.trim().slice(0, 24)) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
						}
						const rowBox = item.getBoundingClientRect(), joinBox = join.getBoundingClientRect(), under = detail.getBoundingClientRect().bottom <= joinBox.top;
						list.replaceChildren(...kept);
						const row = document.getElementById('summary-data'), look = getComputedStyle(row), words = document.querySelector('#summary-data .row-label').getBoundingClientRect(), value = document.querySelector('#summary-data .row-value').getBoundingClientRect();
						const maps = getComputedStyle(document.getElementById('download-list'));
						return { small, join: [joinBox.width >= rowBox.width - 44, under], row: [look.display, Math.round(words.left) === Math.round(value.left), value.top >= words.bottom - 2], maps: [maps.maxHeight, maps.overflowY] };`);
					same(taps.small, [], 'what is on the screen and is shorter than 44 px');
					same([taps.join, taps.row, taps.maps], [[true, true], ['grid', true, true], ['none', 'visible']], 'a server\'s button (as wide as its row, under its words), a row that opens another place (a grid, the name and the value one under the other), the list of maps (no height of its own, no scroll of its own)');
					// (nothing of a screen touches its edge: its titles and words, its rows and buttons are at least 12 px inside the line; the words are where the padding of their box ends)
					const touching = await measure(`
						const out = [];
						for (const screen of document.querySelectorAll('#launcher .screens .screen')) {
							const edge = screen.getBoundingClientRect().left;
							for (const e of screen.querySelectorAll('h2, h3, p, label.help, .rows > *, .row, .button-bar > *, input[type="text"], ul.downloads, .progress-bar')) {
								const r = e.getBoundingClientRect();
								const words = /^(?:H2|H3|P|LABEL)$/.test(e.tagName), look = getComputedStyle(e), left = r.left + (words ? parseFloat(look.paddingLeft) + parseFloat(look.borderLeftWidth) : 0);
								if (r.width > 0 && r.height > 0 && left - edge < 12) out.push(screen.id + ' ' + e.tagName.toLowerCase() + ' ' + (e.id || e.className || e.textContent.trim().slice(0, 20)) + ' ' + Math.round(left - edge));
							}
						}
						return out;`);
					same(touching, [], 'what is less than 12 px inside the edge of its screen');
					// (a phone on its side, where the list is as tall as the window lets it be, and a tablet: the same masthead and the same button)
					await phone(844, 390);
					const side = await measure(`
						window.scrollTo(0, 0); await wait(500);
						const rect = (e) => e.getBoundingClientRect(), menu = document.querySelector('#launcher .menu');
						document.getElementById('menu-toggle').click(); await wait(400);
						const out = { sideways: [document.documentElement.scrollWidth, innerWidth], masthead: Math.round(rect(document.querySelector('#launcher .masthead')).height), fits: rect(menu).bottom <= innerHeight, scrolls: getComputedStyle(menu).overflowY };
						document.getElementById('menu-toggle').click(); await wait(300);
						return out;`);
					same(side, { sideways: [844, 844], masthead: 60, fits: true, scrolls: 'auto' }, 'a phone on its side (the width of the page and of the window, the masthead, the open menu inside the window, how it scrolls)');
					const landscape = await take('Mods');
					same([landscape.chosen, landscape.shut, landscape.top], ['Mods', true, 12], 'on its side: an item (the chosen item, the menu shut, how far under the masthead its screen is)');
					await phone(768, 1024);
					const tablet = await measure(`
						window.scrollTo(0, 0); await wait(500);
						const rect = (e) => e.getBoundingClientRect();
						return { sideways: [document.documentElement.scrollWidth, innerWidth], masthead: Math.round(rect(document.querySelector('#launcher .masthead')).height), burger: Math.round(rect(document.getElementById('menu-toggle')).width), menu: getComputedStyle(document.querySelector('#launcher .menu')).display };`);
					same(tablet, { sideways: [768, 768], masthead: 60, burger: 44, menu: 'none' }, 'a tablet (the width of the page and of the window, the masthead, the button, the menu while it is shut)');
				} finally {
					await chrome.send('Emulation.setTouchEmulationEnabled', { enabled: false });
					await chrome.send('Emulation.clearDeviceMetricsOverride', {});
					await sleep(500);
					await chrome.evaluate(`window.scrollTo(0, 0)`);
				}
			}],
			['masthead-one-line: the icon and the title are on one line at every width of the window: the masthead is 144 px tall from 939 px, 60 px under it, and the title is beside the icon and inside the window', async () => {
				const wrong = [];
				try {
					for (const width of [320, 390, 640, 768, 938, 939, 946, 975, 1000, 1001, 1280]) {
						await chrome.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
						await sleep(500);
						const got = await chrome.evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), img = r('#launcher .masthead img'), block = r('#launcher .masthead-inner > div'), title = r('#launcher .masthead h1'), masthead = r('#launcher .masthead');
							return { height: Math.round(masthead.height), beside: block.left >= img.right - 1, level: Math.abs((img.top + img.bottom) / 2 - (block.top + block.bottom) / 2) <= 1, titleRight: Math.round(title.right), room: document.documentElement.clientWidth }; })()`);
						if (got.height !== (width >= 939 ? 144 : 60) || !got.beside || !got.level || got.titleRight > got.room) wrong.push(`${width}: ${JSON.stringify(got)}`);
					}
				} finally {
					await chrome.send('Emulation.clearDeviceMetricsOverride', {});
					await sleep(400);
				}
				same(wrong, [], 'the widths at which the masthead is not one line of the height that it has [width: height, beside the icon, level with it, the right end of the title, the room of the window]');
			}],
			['framed-page: with ?coi=1 (the threads wanted), a launcher that a page with no isolation holds in a frame is not isolated, however often it loads, and says that the game needs a tab of its own, with a link to its own address; as a page of its own it is isolated', async () => {
				// (a parent on another port of the same site with no isolation headers, as EmuOS is: the frame is the page that the site's worker controls, and its parent is not isolated)
				const parent = http.createServer((request, response) => {
					response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
					response.end(`<!doctype html><title>a page that frames the game</title><iframe src="${site.url}?coi=1" style="width: 960px; height: 700px; border: 0"></iframe>`);
				});
				await new Promise((resolve) => parent.listen(PORT + 3, '127.0.0.1', resolve));
				// (the worker that the profile kept from an earlier run holds that run's site: the first visit takes it away and has this site's worker in its place)
				await firstVisit(site.url, QUERY);
				// (the page of the frame is a document of its own: the protocol names it by the execution context that the browser made for it)
				const contexts = new Map();
				chrome.onEvent(({ method, params }) => {
					if (method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault) contexts.set(params.context.auxData.frameId, params.context.id);
					if (method === 'Runtime.executionContextDestroyed') for (const [frame, id] of contexts) if (id === params.executionContextId) contexts.delete(frame);
				});
				const inFrame = async (expression) => {
					const tree = await chrome.send('Page.getFrameTree');
					const contextId = contexts.get(tree.frameTree.childFrames?.[0]?.frame.id);
					assert(contextId, 'the frame has no page yet');
					const answer = await chrome.send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true });
					if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text);
					return answer.result.value;
				};
				try {
					await chrome.navigate(`http://localhost:${PORT + 3}/`);
					// (the page in the frame loads once more under the worker, as a page of its own does, and is not isolated after it: the line of This browser is written when its checks are done)
					for (let tries = 0; ; tries++) {
						assert(tries < 300, 'the line of This browser in the frame did not change to Needs a tab of its own');
						if (await inFrame(`document.getElementById('summary-browser-value').textContent === 'Needs a tab of its own'`).catch(() => false)) break;
						await sleep(200);
					}
					const got = await inFrame(`(() => { const d = document, link = d.getElementById('frame-link'), note = d.getElementById('frame-note');
						return { framed: window !== window.top, isolated: crossOriginIsolated, rows: [...d.querySelectorAll('#checks li')].map((li) => li.className + ': ' + li.textContent), play: d.getElementById('play-note').textContent,
							note: { shown: getComputedStyle(note).display !== 'none', text: note.textContent }, link: [link.href, link.target, link.rel] }; })()`);
					same([got.framed, got.isolated], [true, false], 'the page in the frame [framed, isolated]');
					same(got.rows, ['good: A secure page (https)', 'bad: Threads (cross-origin isolation) this page is inside another page, which cannot give it threads: the game needs a tab of its own', 'good: WebGL 2 from a worker',
						'good: The site\'s private storage (OPFS)', 'good: Safe storage between tabs (Web Locks)', 'bad: Memory for the game (2.1 GB) needs threads, which a frame cannot have'], 'the checks in the frame');
					same(got.play, '', 'the note under the rows (the launcher\'s blames the browser)');
					same([got.note.shown, got.note.text.includes('Open it in a tab of its own.')], [true, true], 'the note of the frame [shown, offers a tab of its own]');
					same(got.link, [`${site.url}?coi=1`, '_blank', 'noopener'], 'the link of the note [address, target, rel]');
					// as a page of its own, at the address of the link, it is isolated and has no note of the frame
					await chrome.navigate(got.link[0]);
					await chrome.waitFor(`window.crossOriginIsolated && document.querySelectorAll('#checks li').length >= 5`, 60000, 'the page at the address of the link, isolated');
					same(await chrome.evaluate(`[document.getElementById('frame-note').hidden, document.getElementById('summary-browser-value').textContent !== 'Needs a tab of its own']`), [true, true], 'the page of its own [the note of the frame is hidden, the line of This browser is the launcher\'s]');
				} finally {
					await new Promise((resolve) => { parent.closeAllConnections(); parent.close(resolve); });
					await firstVisit(site.url, QUERY);
					// (the page is whole when boot.js has put the shell in: a first visit returns when app.js has drawn the checks, and the case after this one finds the page as the cases before it leave it)
					await chrome.waitFor(`!!window.HaloP2P && String(window.HaloP2P.attach).includes('buildShell')`, 120000, 'boot.js to have put the shell in');
				}
			}],
			['coi-zero-frame: with ?coi=0 the launcher in a frame of a page with no isolation passes its checks, starts the build of the game with no threads, and the game draws frames; the page around it has no SharedArrayBuffer', async () => {
				await gameInAFrame({ query: 'coi=0&play', reason: 'asked', fresh: false });
			}],
			['coi-fallback-frame: a launcher in a frame of a page with no isolation, which no worker has isolated yet, loads once more and then runs the build with no threads by itself, with no ?coi at all', async () => {
				await gameInAFrame({ query: 'play', reason: 'unavailable', fresh: true });
			}],
			['server-mismatch-reason: a server of another network version says in the title of its button that the versions differ, which this site supports, and that this is why it cannot be joined', async () => {
				const got = await chrome.evaluate(`(async () => {
					const stamp = await (await fetch('version.json', { cache: 'no-cache' })).json();
					const list = document.getElementById('servers-list'), kept = [...list.childNodes];
					const item = document.createElement('li'), button = document.createElement('button');
					button.textContent = 'Play here'; button.disabled = true; button.title = "Server network version 41. Check in the game's server browser.";
					item.append(button);
					list.replaceChildren(item);
					await new Promise((resolve) => setTimeout(resolve, 400));
					const out = { text: button.textContent, title: button.title, current: stamp.network_version, minimum: stamp.network_version_min };
					list.replaceChildren(...kept);
					return out;
				})()`);
				same(got.text, 'Join server', 'the words of the button');
				const supported = got.minimum < got.current ? `versions ${got.minimum} to ${got.current}` : `version ${got.current} only`;
				same(got.title, `Network version mismatch: this server runs version 41, and this site supports ${supported}. They cannot connect, which is why Join server is unavailable.`, 'its title');
			}],
			['themed-controls: a checkbox is drawn by the page, not the browser, and a primary button is brighter under the pointer than at rest', async () => {
				const move = (x, y) => chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' });
				await chrome.evaluate(`(() => {
					const host = document.querySelector('#play-panel .button-bar');
					const button = Object.assign(document.createElement('button'), { id: 'hover-fixture', className: 'primary', textContent: 'Fixture' });
					const box = Object.assign(document.createElement('input'), { id: 'box-fixture', type: 'checkbox', checked: true });
					host.append(button, box);
					button.scrollIntoView({ block: 'center' });
				})()`);
				try {
					await sleep(500);
					const look = () => chrome.evaluate(`(() => { const s = getComputedStyle(document.getElementById('hover-fixture')), c = getComputedStyle(document.getElementById('box-fixture')); return { button: [s.backgroundColor, s.borderTopColor, s.boxShadow], box: [c.appearance, c.borderTopColor, c.backgroundColor, c.width, c.height] }; })()`);
					const rest = await look();
					const at = await chrome.evaluate(`(() => { const r = document.getElementById('hover-fixture').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
					await move(at.x, at.y);
					await sleep(300);
					const lit = await look();
					await move(3, 3);
					same(rest.box, ['none', 'rgb(34, 153, 255)', 'rgb(34, 153, 255)', '18px', '18px'], 'a ticked checkbox (appearance, line, fill, width, height)');
					same([rest.button[0] !== lit.button[0], rest.button[1] !== lit.button[1], rest.button[2] !== lit.button[2]], [true, true, true], 'what changes under the pointer on a primary button (fill, line, glow)');
					same(lit.button[0], 'rgb(0, 48, 92)', 'the fill under the pointer');
				} finally {
					await chrome.evaluate(`(() => { document.getElementById('hover-fixture')?.remove(); document.getElementById('box-fixture')?.remove(); window.scrollTo(0, 0); })()`);
				}
			}],
			['launcher-background: the background is the blue of OpenCE\'s own page at the top of the window, over the same lengths, and it does not change as the page scrolls', async () => {
				const read = (scroll) => chrome.evaluate(`(async () => { window.scrollTo(0, ${scroll}); await new Promise((resolve) => setTimeout(resolve, 250)); return [getComputedStyle(document.getElementById('launcher'), '::before').backgroundImage, Math.ceil(document.querySelector('#launcher .masthead').getBoundingClientRect().height)]; })()`);
				const [top, height] = await read(0);
				const scrolled = await read(900), again = await read(0);
				same([scrolled[0], again[0]], [top, top], 'the background after scrolling, and back');
				// (OpenCE's stage: #072852 at its top, #062247 320 px lower, #031122 at 960 px and the ground colour at 1500 px; the stage begins under the masthead)
				for (const stop of [`rgb(7, 40, 82) ${height}px`, `rgb(6, 34, 71) ${height + 320}px`, `rgb(3, 17, 34) ${height + 960}px`, `rgb(2, 6, 12) ${height + 1500}px`]) assert(top.includes(stop), `the background lacks ${stop}: ${top}`);
			}],
			['data-screen: Settings and data is a part of Game data, with its four buttons, and has no item in the menu', async () => {
				const got = await chrome.evaluate(`(() => {
					const part = document.getElementById('settings-panel'), screen = document.getElementById('data-panel');
					const button = (id) => { const box = document.getElementById(id).getBoundingClientRect(); return box.width > 0 && box.height > 0; };
					return { menu: [...document.querySelectorAll('#launcher .menu > a')].map((a) => a.textContent), inside: screen.contains(part), after: !!(document.getElementById('download-block').compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING),
						buttons: ['persist', 'export-saves', 'download-log', 'delete-data'].map(button), site: document.getElementById('storage-status').textContent.length > 0 };
				})()`);
				assert(!got.menu.includes('Settings and data'), `the menu has Settings and data: ${got.menu}`);
				same([got.inside, got.after, got.buttons], [true, true, [true, true, true, true]], 'the part (inside Game data, after the maps, its four buttons shown)');
				assert(got.site, 'the storage line of the part is empty');
			}],
			['launcher-links: the links of the launcher are in the bright blue of the theme, not the browser\'s lavender', async () => {
				// (a computed style never says a link is visited, so this is the colour of one that is not)
				const colours = await chrome.evaluate(`[...document.querySelectorAll('#about-panel .button-bar.links a, #launcher .menu-note a')].map((a) => [a.textContent, getComputedStyle(a).color])`);
				same(colours.map(([text]) => text), ['Join us on Discord', 'Discord', 'Source', 'Licences'], 'the links of the launcher (the note under the menu, with the Discord icon before its words, and the links of About)');
				for (const [text, colour] of colours) same(colour, 'rgb(54, 175, 255)', `the colour of ${text}`);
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
				// through the page's own client of the mailbox (settings-link.js), which is what asks while the game runs: the words and the statuses of port/web/src/web_settings.h
				const ask = (verb, name, value) => chrome.evaluate(`(async () => {
					const link = window.emupediaHalo.link;
					if (!link.available()) return { missing: true };
					const answer = await ${verb === 'get' ? 'link.get(' + JSON.stringify(name) + ')' : 'link.set(' + JSON.stringify(name) + ', ' + JSON.stringify(value) + ')'};
					return { ...answer, changes: link.changes(), clock: link.pauseState() };
				})()`);
				const read = await ask('get', 'audio.music_volume');
				assert(!read.missing, 'the engine has no _web_mailbox: it is OpenCE\'s own build, not this checkout\'s');
				same(read.status, 'done', 'status of get audio.music_volume');
				assert(/^\d+(\.\d+)?$/.test(read.value), `audio.music_volume is "${read.value}"`);
				const before = (await ask('get', 'audio.effects_volume')).changes;
				// (the value it has, written again: the setting is as the player left it, and the game's count of changes moves)
				const wrote = await ask('set', 'audio.music_volume', read.value);
				same([wrote.status, wrote.value], ['done', read.value], 'set audio.music_volume to what it is');
				assert(wrote.changes > before, `the count of changes did not move (${before} to ${wrote.changes})`);
				same((await ask('set', 'display.mode', 'borderless')).status, 'notAllowed', 'status of set display.mode (the page\'s own fullscreen)');
				same((await ask('get', 'server.password')).status, 'notAllowed', 'status of get server.password');
				same((await ask('get', 'audio.nothing')).status, 'noSuchSetting', 'status of get audio.nothing');
				same((await ask('set', 'display.max_fps', 'abc')).status, 'badValue', 'status of set display.max_fps abc');
				// (the main menu runs the game's clock too, but it is not a level that is played: the page may not pause it)
				same(wrote.clock, 3, 'the clock at the main menu (3: not a game played alone)');
			}],
			['the panel has the game\'s own rows', async () => {
				await startGame();
				// (an engine without the mailbox has none of them: the case after the mailbox's)
				const screens = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
					await panelOpen();
					const screens = {};
					for (const section of ['Sound', 'Video']) {
						await enter(section); screens[section] = rowsOf();
						if (section === 'Video') {
							// (what the page cannot do for this game is grayed: it says why in its bubble, and a click on it opens nothing)
							screens.grayed = [...document.querySelectorAll('#bar-panel [aria-disabled="true"]')].map((e) => e.querySelector('.rl').textContent.trim());
							screens.bubbles = Object.fromEntries(['Aspect ratio', 'Scaler', 'Effects', 'Performance mode'].map((label) => [label, rowOf(label).dataset.help || '']));
							rowOf('Effects').click(); await wait(400);
							screens.afterEffects = title();
							screens.note = [...document.querySelectorAll('#bar-panel .note')].map((e) => e.textContent);
						}
						await leave();
					}
					await enter('Controls');
					await enter('Mouse controls'); screens.Mouse = rowsOf(); await leave();
					if (rowOf('Touch controls')) { await enter('Touch controls'); screens.Touch = rowsOf(); await leave(); }
					await leave();
					document.querySelector('#b-settings').click();
					return screens;
				})()`);
				const has = (screen, wanted) => { assert(screens[screen], `the panel has no ${screen} screen`); for (const label of wanted) assert(screens[screen].includes(label), `${screen} has no ${label}: ${screens[screen]}`); };
				has('Sound', ['Music', 'Sound FX']);
				has('Mouse', ['Mouse sensitivity', 'Vertical sensitivity', 'Invert mouse', 'Raw input']);
				has('Touch', ['Show controls', 'Aim assist']);
				// (Half-Life's order, with the game's own Field of view under Brightness)
				same(screens.Video, ['Renderer', 'Frame rate', 'Aspect ratio', 'Scale', 'Scaler', 'Effects', 'Brightness', 'Field of view', 'Performance mode'], 'the rows of Video');
				same(screens.grayed, ['Renderer', 'Aspect ratio', 'Scaler', 'Effects', 'Performance mode'], 'the grayed rows of Video');
				// (the reason is in the bubble of each grayed row, not in a line of the menu)
				for (const [label, help] of Object.entries(screens.bubbles)) assert(/thread of its own/.test(help), `the bubble of ${label} does not say why: ${help}`);
				same(screens.afterEffects, 'Video', 'the screen after a click on the grayed Effects');
				same(screens.note, [], 'lines of text in Video');
			}],
			['every row sets its setting, and the game says so', async () => {
				await startGame();
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const names = ['audio.music_volume', 'audio.effects_volume', 'display.vsync', 'display.max_fps', 'display.resolution_scaling', 'display.fov', 'input.mouse_sensitivity',
					'input.mouse_vertical_sensitivity', 'input.invert_mouse', 'input.touch_controls', 'input.touch_aim_assist'];
				const before = {};
				for (const name of names) before[name] = await get(name);
				say(`the game's settings before: ${JSON.stringify(before)}`);
				try {
					await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
						await panelOpen();
						await enter('Sound'); slide('Music', 30); slide('Sound FX', 70); await wait(500); await leave();
						await enter('Video');
						await choose('Frame rate', '60'); await choose('Scale', '50%'); slide('Field of view', 100); await wait(500);
						await leave();
						await enter('Controls');
						await enter('Mouse controls'); slide('Mouse sensitivity', 2); slide('Vertical sensitivity', 1.5); await wait(500);
						flip('Invert mouse'); await wait(500); await leave();
						await enter('Touch controls'); await choose('Show controls', 'On'); flip('Aim assist'); await wait(500); await leave();
						await leave();
						document.querySelector('#b-settings').click();
					})()`);
					const after = {};
					for (const name of names) after[name] = await get(name);
					same(after['audio.music_volume'], '0.3', 'Music');
					same(after['audio.effects_volume'], '0.7', 'Sound FX');
					same([after['display.vsync'], after['display.max_fps']], ['false', '60'], 'Frame rate 60 (vsync, max_fps)');
					same(after['display.resolution_scaling'], '50%', 'Scale');
					same(after['display.fov'], '100', 'Field of view');
					same(after['input.mouse_sensitivity'], '2', 'Mouse sensitivity');
					same(after['input.mouse_vertical_sensitivity'], '1.5', 'Vertical sensitivity');
					same(after['input.invert_mouse'], before['input.invert_mouse'] === 'true' ? 'false' : 'true', 'Invert mouse');
					same(after['input.touch_controls'], 'on', 'Show controls');
					same(after['input.touch_aim_assist'], before['input.touch_aim_assist'] === 'true' ? 'false' : 'true', 'Aim assist');
				} finally {
					// (the profile of the check is its own, but the next run begins with what the game had)
					await chrome.evaluate(`(async () => { for (const [name, value] of Object.entries(${JSON.stringify(before)})) await window.emupediaHalo.link.set(name, value); })()`);
				}
			}],
			['keys-in-the-bar: the key screen has the game\'s 24 actions with the keys that the game has', async () => {
				await startGame();
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const shown = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
					await panelOpen(); await enter('Controls'); await enter('Keyboard controls'); await enter('Redefine keyboard keys');
					const rows = [...document.querySelectorAll('#bar-panel .prow')].filter((e) => !e.classList.contains('back')).map((e) => [e.querySelector('.rl')?.textContent.trim(), e.querySelector('.rv')?.textContent.trim()]);
					await leave(); await leave(); await leave();
					document.querySelector('#b-settings').click();
					return rows;
				})()`);
				const byLabel = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase());
				for (const action of ACTIONS) {
					const keys = splitKeys(await get(action.id)).map(engineName).map(keyLabel).sort(byLabel);
					const rows = shown.filter(([label]) => label === action.label || label.startsWith(`${action.label} (key `));
					const got = rows.map(([, value]) => value).filter((value) => value && value !== '—').sort(byLabel);
					same(got, keys, `the keys of ${action.label} on the screen, and the game's`);
					assert(rows.length >= 2, `${action.label} has no empty row to add a key: ${JSON.stringify(rows)}`);
				}
				same(shown.filter(([label]) => ACTIONS.some((action) => action.label === label)).length, ACTIONS.length, 'the actions on the screen');
			}],
			['keys-in-the-bar: a key given in the bar is the game\'s setting, and a key that another action has moves', async () => {
				await startGame();
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const before = {};
				for (const action of ACTIONS) before[action.id] = await get(action.id);
				const press = async (key, code, windowsVirtualKeyCode) => {
					await chrome.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode });
					await sleep(100);
					await chrome.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode });
					await sleep(1200);
				};
				const click = (label) => chrome.evaluate(`(async () => { ${PANEL} ${ROWS} rowOf(${JSON.stringify(label)}).click(); await wait(300); return rowOf(${JSON.stringify(label)})?.querySelector('.rv')?.textContent.trim(); })()`);
				try {
					await chrome.evaluate(`(async () => { ${PANEL} ${ROWS} await panelOpen(); await enter('Controls'); await enter('Keyboard controls'); await enter('Redefine keyboard keys'); })()`);
					// a key that nothing has, for the second place of Jump
					same(await click('Jump (key 2)'), 'Press a key…', 'the row, waiting');
					await press('b', 'KeyB', 66);
					same(await get('controls.jump'), 'Space, B', 'controls.jump after B');
					// the key that Crouch has, for the second place of Reload: Crouch loses it (a key does one thing)
					const crouch = splitKeys(before['controls.crouch']).map(engineName);
					assert(crouch.length >= 1 && /^[A-Z]$/.test(crouch.at(-1)), `Crouch starts with a letter key: ${before['controls.crouch']}`);
					const letter = crouch.at(-1);
					await click('Reload (key 2)');
					await press(letter.toLowerCase(), `Key${letter}`, letter.charCodeAt(0));
					same(splitKeys(await get('controls.reload')).map(engineName), [...splitKeys(before['controls.reload']).map(engineName), letter], 'controls.reload after the key of Crouch');
					same(splitKeys(await get('controls.crouch')).map(engineName), crouch.filter((name) => name !== letter), 'controls.crouch after it lost the key');
					// a key that the browser keeps is refused, and nothing is written
					await click('Jump (key 2)');
					await press('F5', 'F5', 116);
					same(await get('controls.jump'), 'Space, B', 'controls.jump after F5 (refused)');
					await chrome.evaluate(`(async () => { ${PANEL} ${ROWS} await leave(); await leave(); await leave(); document.querySelector('#b-settings').click(); })()`);
				} finally {
					// (the profile of the check is its own, but the next run begins with what the game had)
					await chrome.evaluate(`(async () => { for (const [name, value] of Object.entries(${JSON.stringify(before)})) await window.emupediaHalo.link.set(name, value); })()`);
				}
			}],
			['keys-in-the-bar: Reset the keys puts the game\'s own keys back', async () => {
				await startGame();
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const before = {};
				for (const action of ACTIONS) before[action.id] = await get(action.id);
				const set = (name, value) => chrome.evaluate(`window.emupediaHalo.link.set(${JSON.stringify(name)}, ${JSON.stringify(value)}).then((answer) => answer.status)`);
				try {
					same(await set('controls.jump', 'B'), 'done', 'set jump');
					same(await set('controls.fire', 'Mouse Right, Mouse Left'), 'done', 'set fire');
					same(await set('controls.chat', ''), 'done', 'set chat');
					await chrome.evaluate(`(async () => { ${PANEL} ${ROWS} await panelOpen(); await enter('Controls'); await enter('Keyboard controls'); await enter('Redefine keyboard keys'); rowOf('Reset the keys').click(); await wait(4000); await leave(); await leave(); await leave(); document.querySelector('#b-settings').click(); })()`);
					const names = (text) => splitKeys(text).map(engineName).sort();
					for (const action of ACTIONS) same(names(await get(action.id)), names(action.dflt), `${action.label} after Reset the keys`);
				} finally {
					await chrome.evaluate(`(async () => { for (const [name, value] of Object.entries(${JSON.stringify(before)})) await window.emupediaHalo.link.set(name, value); })()`);
				}
			}],
			['keys-in-the-bar: a key set another way is on the screen, and How to play has the keys now', async () => {
				await startGame();
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const before = await get('controls.jump');
				try {
					// as the game's own Controls Setup screen sets a binding: the game's setting, not a row of the bar
					same(await chrome.evaluate(`window.emupediaHalo.link.set('controls.jump', 'Left Shift').then((answer) => answer.status)`), 'done', 'set jump');
					await sleep(1500);
					const screens = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
						await panelOpen(); await enter('Controls'); await enter('Keyboard controls'); await enter('Redefine keyboard keys');
						const jump = rowOf('Jump')?.querySelector('.rv')?.textContent.trim();
						await leave(); await leave(); await leave();
						await enter('How to play');
						const how = document.getElementById('bar-panel').innerText.replace(/\\s+/g, ' ');
						// (the picture of the mouse: its left, right and middle buttons have the colour of what they do, as the dots of the list have)
						const mouse = [...document.querySelectorAll('#bar-panel svg.mouse .mbtn')].map((e) => e.getAttribute('class'));
						const dots = [...document.querySelectorAll('#bar-panel .how-list .dot')].map((e) => e.getAttribute('class'));
						await leave();
						document.querySelector('#b-settings').click();
						return { jump, how, mouse, dots };
					})()`);
					same(screens.jump, 'Left Shift', 'Jump on the key screen');
					// (Fire on the left button, Throw grenade on the right, Zoom on the middle one: the first three colours, in the order of the buttons; the picture has no side buttons)
					same(screens.mouse, ['mbtn a0', 'mbtn a1', 'mbtn a2'], 'the buttons of the picture of the mouse');
					assert(screens.dots.length >= 3 && screens.dots.slice(0, 3).join() === 'dot a0,dot a1,dot a2', `the dots of the list: ${screens.dots}`);
					for (const text of ['MOUSE', 'Left mouse button', 'Fire', 'KEYBOARD', 'Move forward and back, and strafe left and right', 'Jump and crouch', 'WEAPONS', 'COMMUNICATION', 'Pause menu', 'Touch screen']) {
						assert(new RegExp(text, 'i').test(screens.how), `How to play has no ${text}: ${screens.how.slice(0, 400)}`);
					}
				} finally {
					await chrome.evaluate(`window.emupediaHalo.link.set('controls.jump', ${JSON.stringify(before)})`);
				}
			}],
			['keys-in-the-bar: the mouse\'s and the gamepad\'s rows set the game\'s settings', async () => {
				await startGame();
				const names = ['input.mouse_aim_assist', 'display.direct_camera', 'input.controller_navigation', 'input.auto_button_detection', 'input.left_stick_dead_zone', 'input.right_stick_dead_zone'];
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const before = {};
				for (const name of names) before[name] = await get(name);
				const flipped = (name) => (before[name] === 'true' ? 'false' : 'true');
				try {
					await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
						await panelOpen(); await enter('Controls');
						await enter('Mouse controls'); flip('Aim assist'); flip('Instant aim'); await wait(500); await leave();
						await enter('Gamepad controls');
						flip('Controller navigation'); flip('Auto button detection'); await wait(500);
						await choose('Left stick dead zone', '25%'); await choose('Right stick dead zone', 'Default');
						await leave(); await leave();
						document.querySelector('#b-settings').click();
					})()`);
					same(await get('input.mouse_aim_assist'), flipped('input.mouse_aim_assist'), 'Aim assist (mouse)');
					same(await get('display.direct_camera'), flipped('display.direct_camera'), 'Instant aim');
					same(await get('input.controller_navigation'), flipped('input.controller_navigation'), 'Controller navigation');
					same(await get('input.auto_button_detection'), flipped('input.auto_button_detection'), 'Auto button detection');
					same(await get('input.left_stick_dead_zone'), '25', 'Left stick dead zone');
					same(await get('input.right_stick_dead_zone'), '-1', 'Right stick dead zone');
				} finally {
					await chrome.evaluate(`(async () => { for (const [name, value] of Object.entries(${JSON.stringify(before)})) await window.emupediaHalo.link.set(name, value); })()`);
				}
			}],
			['Frame rate sets the game\'s own count of frames, and Display rate its setting', async () => {
				await startGame();
				const setRate = (label) => chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
					await panelOpen(); await enter('Video'); await choose('Frame rate', ${JSON.stringify(label)}); await leave(); document.querySelector('#b-settings').click();
				})()`);
				const rate = async () => { const start = await frames(); await sleep(3000); return ((await frames()) - start) / 3; };
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const was = [await get('display.vsync'), await get('display.max_fps')];
				try {
					await setRate('60');
					const sixty = await rate();
					await setRate('30');
					const thirty = await rate();
					say(`Frame rate 60: ${sixty.toFixed(1)} frames a second by the game's count; 30: ${thirty.toFixed(1)}`);
					assert(sixty > 45 && sixty < 75, `Frame rate 60 gave ${sixty.toFixed(1)} frames a second`);
					assert(thirty > 25 && thirty < 35, `Frame rate 30 gave ${thirty.toFixed(1)} frames a second`);
					await setRate('Display rate');
					same(await get('display.vsync'), 'true', 'display.vsync with Display rate');
				} finally {
					await chrome.evaluate(`(async () => { await window.emupediaHalo.link.set('display.vsync', ${JSON.stringify(was[0])}); await window.emupediaHalo.link.set('display.max_fps', ${JSON.stringify(was[1])}); })()`);
				}
			}],
			['game-page: the Game page has the HUD and menu options that the engine offers, each writes the game\'s setting, the page keeps its title, and Saved Data lists, exports and forgets over the real storage while the game runs', async () => {
				await startGame();
				const got = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
					await panelOpen();
					const out = { title: document.title, top: rowsOf() };
					const read = async (name) => (await window.emupediaHalo.link.get(name)).value;
					await enter('Game');
					out.game = rowsOf();
					out.matchBefore = await read('display.match_timer');
					flip('Match timer'); await wait(700); out.matchAfter = await read('display.match_timer');
					flip('Match timer'); await wait(700); out.matchBack = await read('display.match_timer');
					await choose('Player names', 'None'); out.names = await read('display.player_names');
					await choose('Player names', 'All'); out.namesBack = await read('display.player_names');
					await choose('Player name size', '1.5x'); out.size = await read('display.player_name_scale');
					await choose('Player name size', '1x'); out.sizeBack = await read('display.player_name_scale');
					slide('Timer volume', 60); await wait(900); out.volume = await read('audio.timer_volume');
					slide('Timer volume', 80); await wait(900); out.volumeBack = await read('audio.timer_volume');
					await enter('Menu appearance');
					out.appearance = rowsOf();
					await choose('Menu style', 'Modern'); out.style = await read('display.map_selection_layout');
					await choose('Menu style', 'Default'); out.styleBack = await read('display.map_selection_layout');
					await leave();
					document.querySelector('#b-settings').click();
					return out;
				})()`);
				same(got.title, 'Halo: Combat Evolved', 'the title of the page while the game runs');
				assert(got.top.includes('Game'), `the panel has no Game section: ${got.top}`);
				same(got.game, ['High-res HUD', 'High-res text', 'Match timer', 'Time remaining', 'Text chat', 'Chat text', 'Player names', 'Player name size', 'Scoreboard layout', 'Scoreboard panel', 'Talking timer', 'Timer volume', 'Menu appearance', 'Saved Data'], 'the rows of Game');
				same([got.matchBefore, got.matchAfter, got.matchBack], ['false', 'true', 'false'], 'Match timer, written to the game and back');
				same([got.names, got.namesBack, got.size, got.sizeBack], ['none', 'all', '1.5', '1'], 'Player names and their size, written and back');
				same([got.volume, got.volumeBack], ['0.6', '0.8'], 'Timer volume');
				same(got.appearance, ['Menu style', 'Thumbnail style', 'Widescreen loading'], 'the rows of Menu appearance');
				same([got.style, got.styleBack], ['filmstrip', 'original'], 'Menu style');
				// the saved data, over the storage that the game is running on: a saved game made here is listed, exported with the settings, and forgotten with them and with the game's own files, which are put back after
				const saved = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
					const saved = window.emupediaHalo.saved, out = {};
					const backup = await saved.files();
					out.backedUp = backup.map((file) => file.name);
					out.backupNotes = backup.notes;
					await saved.refresh();
					try { await saved.apply([{ path: 'save/u/check/blam.sav', bytes: new TextEncoder().encode('a saved game of the check') }]); out.applied = ''; } catch (error) { out.applied = String(error.message); }
					await saved.refresh();
					out.listed = saved.list().map((entry) => entry.path).filter((path) => path.startsWith('save/u/'));
					out.groups = saved.groups().map((group) => group.label);
					await panelOpen();
					await enter('Game');
					await until(() => rowOf('Saved Data')?.querySelector('.rv')?.textContent.trim() === saved.summary(), 'the summary of the saved files on the Game page: ' + JSON.stringify([saved.summary(), rowOf('Saved Data')?.textContent]), 80);
					out.row = rowOf('Saved Data').querySelector('.rv').textContent.trim();
					await enter('Saved Data');
					const infos = () => [...document.querySelectorAll('#bar-panel .pinfo .rl')].map((e) => e.textContent.trim());
					await until(() => infos().includes('u/check'), 'the folder in the list: ' + JSON.stringify(infos()), 80);
					out.page = [...infos(), ...rowsOf()];
					await leave(); await leave();
					document.querySelector('#b-settings').click();
					const files = await saved.files();
					out.exported = files.map((file) => file.name);
					out.notes = files.notes;
					try { await saved.clear(); out.cleared = ''; } catch (error) { out.cleared = String(error.message); }
					await saved.refresh();
					out.after = saved.list().map((entry) => entry.path);
					out.pending = JSON.parse(localStorage.getItem('halo.saved-data.pending') || 'null');
					out.settingsAfter = (await saved.files()).some((file) => file.name === 'config.toml');
					try { await saved.apply(backup.map((file) => ({ path: file.name, bytes: file.bytes }))); out.putBack = ''; } catch (error) { out.putBack = String(error.message); }
					await saved.refresh();
					out.restored = saved.list().length;
					out.stage = JSON.parse(localStorage.getItem('halo.saved-data.pending') || 'null');
					// (what the page keeps to finish at its next load is not left behind: the game goes on with the files that it has)
					localStorage.removeItem('halo.saved-data.pending');
					await (await navigator.storage.getDirectory()).removeEntry('import-pending', { recursive: true }).catch(() => {});
					return out;
				})()`);
				assert(saved.backedUp.includes('config.toml'), `the game has no config.toml to export: ${saved.backedUp}`);
				same(saved.backupNotes, [], 'what could not be read of the game\'s files while it runs');
				same(saved.listed, ['save/u/check/blam.sav'], 'the saved file that was made here, listed');
				assert(saved.groups.includes('u/check'), `the folders of the saved files: ${saved.groups}`);
				assert(/^\d+ files?, /.test(saved.row), `what the Game page says of the saved files: ${saved.row}`);
				assert(saved.page.includes('u/check') && saved.page.slice(-3).join('|') === 'Export data|Import data…|Forget data', `the rows of Saved Data (the folders, then the rows of the shell): ${saved.page}`);
				assert(saved.exported.includes('save/u/check/blam.sav') && saved.exported.includes('config.toml'), `what Export data takes: ${saved.exported}`);
				same(saved.notes, [], 'what it could not read');
				// (the game has its saved game, save/z/savegame.bin, open while it runs: Forget cannot remove it now, and says that the page will, when it next loads and the game is not running)
				same([saved.cleared, saved.settingsAfter], ['', false], 'Forget: what went wrong, and whether the settings are left');
				assert(saved.after.every((path) => path === 'save/z/savegame.bin'), `what Forget left of the saved files: ${saved.after}`);
				same(saved.pending?.forget ?? [], saved.after, 'what the page will forget when it next loads');
				same((saved.stage?.import ?? []).every((path) => path === 'save/z/savegame.bin'), true, 'and what it will import (the game open file, waiting)');
				same(saved.restored, saved.backedUp.length - 1, 'the saved files that were put back (the settings are the other)');
			}],
			['a setting changed behind the bar moves its row', async () => {
				await startGame();
				const get = (name) => chrome.evaluate(`window.emupediaHalo.link.get(${JSON.stringify(name)}).then((answer) => answer.value)`);
				const fov = await get('display.fov'), music = await get('audio.music_volume');
				try {
					// (what the game's own Settings screens do: the setting is set in the game, not through the bar)
					const shown = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
						await panelOpen(); await enter('Video');
						await window.emupediaHalo.link.set('display.fov', '130');
						await until(() => rowOf('Field of view').querySelector('.rv').textContent === '130°', 'the row to say 130°');
						const video = rowOf('Field of view').querySelector('.rv').textContent;
						await leave(); await enter('Sound');
						await window.emupediaHalo.link.set('audio.music_volume', '0.1');
						await until(() => rowOf('Music').querySelector('.rv').textContent === '10%', 'the row to say 10%');
						const sound = rowOf('Music').querySelector('.rv').textContent;
						await leave(); document.querySelector('#b-settings').click();
						return [video, sound];
					})()`);
					same(shown, ['130°', '10%'], 'the rows after the game\'s own change');
				} finally {
					await chrome.evaluate(`(async () => { await window.emupediaHalo.link.set('display.fov', ${JSON.stringify(fov)}); await window.emupediaHalo.link.set('audio.music_volume', ${JSON.stringify(music)}); })()`);
				}
			}],
			['the panel has what the game has', async () => {
				await startGame();
				const sections = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS} await panelOpen(); return rowsOf(); })()`);
				say(`sections of the panel: ${sections.join(', ')}`);
				// (Game is Halo's own section, first in the list as Half-Life's is: the HUD, the menus' look and the saved data)
				for (const wanted of ['Game', 'Controls', 'Video', 'User Interface', 'About']) assert(sections.includes(wanted), `the panel has no ${wanted}: ${sections}`);
				same(sections[0], 'Game', 'the first section of the panel');
				const screen = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS} await enter('Video'); const rows = rowsOf(), grayed = [...document.querySelectorAll('#bar-panel [aria-disabled="true"]')].map((e) => e.querySelector('.rl').textContent.trim()); await leave(); return { rows, grayed }; })()`);
				const video = screen.rows;
				assert(video.includes('Brightness'), `Video has no Brightness: ${video}`);
				// (the game's picture cannot be copied: the rows for what needs that are there, grayed, and none of them works)
				for (const unwanted of ['Effects', 'Scaler']) assert(!video.includes(unwanted) || screen.grayed.includes(unwanted), `Video has ${unwanted} and it is not grayed: ${video}`);
				const mouse = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS} await enter('Controls'); await enter('Mouse controls'); const rows = rowsOf(); await leave(); await leave(); return rows; })()`);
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
			['quit-in-the-menus: the game\'s own Quit ends the game and the page starts again, and nothing asks', async () => {
				// the engine's own Quit, not the message that the case above sends in its place: the game opens on the menus' Quit screen ("Are you sure you wish to exit Halo?"), and Enter answers OK
				await load(site.url + 'version.json');
				await forgetInit();
				await load(`${site.url}${QUERY}${QUERY ? '&' : '?'}set=HALO_MENU_OPEN=main_menu/quit_select/quit_screen`);
				await chrome.waitFor(`window.crossOriginIsolated && /ready/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 90000, 'the page and its data');
				playing.on = false;
				playing.error = null;
				await startGame();
				await sleep(2000);
				await mouseClick('#canvas');
				dialogs.length = 0;
				await chrome.evaluate(`window.__before = true`);
				// (the screen starts with BACK chosen: Left chooses OK, and Enter answers it)
				const press = async (key, code, windowsVirtualKeyCode) => {
					await chrome.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode });
					await sleep(100);
					await chrome.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode });
					await sleep(400);
				};
				await press('ArrowLeft', 'ArrowLeft', 37);
				await press('Enter', 'Enter', 13);
				try {
					await chrome.waitFor(`window.__before === undefined && document.readyState === 'complete'`, 60000, 'the page to start again after the game quit');
				} catch (error) {
					// (what the page logged lately, for whoever reads the failure)
					throw new Error(`${error.message}: ${chrome.logs.slice(-40).filter((line) => /menu|quit|clos|exit|widget/i.test(line)).slice(-6).join(' | ').slice(0, 700)}`);
				}
				same(dialogs, [], 'questions before the page was left');
				same(await chrome.evaluate(`document.getElementById('launcher').hidden`), false, 'the launcher after the game quit');
				playing.on = false;
				await forgetInit();
			}],
			['a level played alone is paused while the page is hidden, and a click takes up that pause only', async () => {
				// the page's own way into a level, with no menus (?map=, app.js's init.txt): the campaign's first, which the maps have
				await load(site.url + 'version.json');
				await forgetInit();
				await load(`${site.url}${QUERY}&map=b30`);
				await chrome.waitFor(`window.crossOriginIsolated && /ready/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 90000, 'the page and its data');
				playing.on = false;
				playing.error = null;
				await startGame();
				const clock = () => chrome.evaluate(`window.emupediaHalo.link.pauseState()`);
				const until = (state, seconds, what) => chrome.waitFor(`window.emupediaHalo.link.pauseState() === ${state}`, seconds * 1000, what);
				// the clock says 0 before the game has asked, and again once the level is loaded and its opening cinematic is over (which is not a game played alone: 3); the page's pause is asked for when the level
				// has been loaded, according to the game's own log, and the clock has said 0 for 5 s running
				const loaded = () => chrome.logs.slice(shownPage).some((line) => /vehicle riding:/.test(line));
				for (let i = 0; i < 480 && !loaded(); i++) await sleep(500);
				assert(loaded(), 'the level to be loaded (the log of the game says what its map does about vehicle riding)');
				let steady = 0;
				for (let i = 0; i < 480 && steady < 10; i++) {
					steady = (await clock()) === 0 ? steady + 1 : 0;
					await sleep(500);
				}
				assert(steady >= 10, `the level to be played, with the clock at 0 for 5 s (it is ${await clock()})`);
				// (the browser stops the frames of a page that is hidden; here the page is told it is hidden and shown, as its own events say it, and the game keeps showing frames)
				const visible = (shown) => chrome.evaluate(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${!shown} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
				const toast = () => chrome.evaluate(`document.getElementById('toast').textContent`);
				await visible(false);
				await until(1, 5, 'the game to say that the page paused it (1)');
				await visible(true);
				await chrome.waitFor(`document.getElementById('toast').textContent === 'Paused: click to continue'`, 5000, 'the toast that says so');
				await mouseClick('#canvas');
				await until(0, 5, 'a click on the game to take the page\'s pause up (0)');
				// the player's own pause, the pause menu: the page does not undo it, whatever it is shown or clicked
				const key = (type) => chrome.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
				await chrome.evaluate(`document.getElementById('toast').textContent = ''`);
				await key('rawKeyDown'); await sleep(100); await key('keyUp');
				await until(2, 8, 'the pause menu to pause the game (2: not the page\'s)');
				await visible(false);
				await sleep(1500);
				same(await clock(), 2, 'the clock with the pause menu open while the page is hidden');
				await visible(true);
				await sleep(1500);
				same(await toast(), '', 'the toast with the player\'s own pause');
				await mouseClick('#canvas');
				await sleep(1200);
				same(await clock(), 2, 'the clock after a click on the game with the pause menu open');
				await key('rawKeyDown'); await sleep(100); await key('keyUp');
				await until(0, 8, 'Escape to close the pause menu (0)');
				await visible(true);
				await forgetInit();
			}],
			['a network game is not paused when the page is hidden', async () => {
				// (a game that this machine hosts is a game with other people in it, however few have joined: connection 2, not the local one)
				await load(site.url + 'version.json');
				await forgetInit();
				await load(`${site.url}${QUERY}&set=HALO_NETWORK_TEST=host:bloodgulch`);
				await chrome.waitFor(`window.crossOriginIsolated && /ready/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 90000, 'the page and its data');
				playing.on = false;
				playing.error = null;
				await startGame();
				// (the test's log line for each player says that the level is being played)
				const hosted = () => chrome.logs.some((line) => /network test: tick \d+ player/.test(line));
				for (let i = 0; i < 240 && !hosted(); i++) await sleep(500);
				assert(hosted(), 'the game did not host the test game in 120 s (no line of the network test for a player): the case would say nothing about a game with other people in it');
				say(`the page logged of the hosted game: ${chrome.logs.filter((line) => /network test|net test|network_test/i.test(line)).slice(-3).join(' | ').slice(0, 300)}`);
				const hide = (hidden) => chrome.evaluate(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
				await hide(true);
				await sleep(2000);
				same(await chrome.evaluate(`window.emupediaHalo.link.pauseState()`), 3, 'the clock of a game that this machine hosts, with the page hidden (3: not a game played alone)');
				await hide(false);
				await sleep(1500);
				same(await chrome.evaluate(`document.getElementById('toast').textContent`), '', 'the toast');
			}],
			['a link with ?play starts the game with the game bar around it, though the page comes from the service worker\'s cache', async () => {
				await load(site.url + 'version.json');
				await forgetInit();
				playing.on = false;
				playing.error = null;
				// (the worker has the site by now: from its cache app.js makes its checks before boot.js, with all its files, is in)
				await load(`${site.url}${QUERY}${QUERY ? '&' : '?'}play`);
				await chrome.waitFor(`document.getElementById('game').hidden === false && document.getElementById('starting').hidden`, START_SECONDS * 1000, 'the game that ?play asks for');
				await sleep(3000);
				assert(await chrome.evaluate(`!!navigator.serviceWorker.controller`), 'the page did not come from the worker: the case would say nothing about it');
				same(await chrome.evaluate(`[document.querySelectorAll('#stage').length, !!(window.emupediaHalo && window.emupediaHalo.shell)]`), [1, true], 'the stage of the game bar, and its shell');
				playing.on = true;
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
			['an engine without the mailbox has no rows of the game\'s settings, and the game plays', async () => {
				// OpenCE's own build (its release's site, packed with the page as any site is): the same page, the engine of the release put into the copy of the site that is served
				const release = path.resolve(option('release') ?? path.join(repository, 'dist', 'opence-534'));
				if (!fs.existsSync(path.join(release, 'halo.wasm'))) {
					extra.push(`the case of an engine without the mailbox was not run: no OpenCE release in ${release} (--release=<its site>)`);
					return;
				}
				for (const name of ['halo.js', 'halo.wasm', 'halo.data']) fs.copyFileSync(path.join(release, name), path.join(served, name));
				// (the browser has the engine it was given before under the same names, for the minutes that the server allows it)
				await chrome.send('Network.enable');
				await chrome.send('Network.clearBrowserCache');
				await chrome.send('Network.setCacheDisabled', { cacheDisabled: true });
				playing.on = false;
				playing.error = null;
				await firstVisit(site.url, QUERY);
				await chrome.waitFor(`window.crossOriginIsolated && /ready/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 60000, 'the data to be ready and Play enabled');
				await startGame();
				same(await chrome.evaluate(`window.emupediaHalo.link.available()`), false, 'the link to an engine that has no mailbox');
				const screens = await chrome.evaluate(`(async () => { ${PANEL} ${ROWS}
					await panelOpen();
					const screens = {};
					for (const section of ['Sound', 'Video']) { await enter(section); screens[section] = rowsOf(); await leave(); }
					await enter('Controls'); await enter('Mouse controls'); screens.Mouse = rowsOf(); await leave();
					if (rowOf('Touch controls')) { await enter('Touch controls'); screens.Touch = rowsOf(); await leave(); }
					await leave();
					document.querySelector('#b-settings').click();
					return screens;
				})()`);
				for (const label of ['Music', 'Sound FX', 'Renderer', 'Frame rate', 'Aspect ratio', 'Scale', 'Scaler', 'Effects', 'Performance mode', 'Field of view', 'Mouse sensitivity', 'Vertical sensitivity', 'Invert mouse', 'Show controls', 'Aim assist'])
					for (const [screen, rows] of Object.entries(screens)) assert(!rows.includes(label), `${screen} has ${label} with an engine that has no mailbox: ${rows}`);
				assert(screens.Video.includes('Brightness'), `Video has no Brightness: ${screens.Video}`);
				const before = await frames();
				await sleep(2000);
				assert((await frames()) > before, 'the game does not show frames');
			}],
			['downloads the maps a level needs, through the service worker, and the level plays', async () => {
				// a second origin of the same server: its storage is its own, so the maps that the other cases copied into the page's storage are not touched
				const origin = `http://127.0.0.1:${PORT}/`;
				const query = `?map=bloodgulch${FPS > 0 ? `&set=HALO_NO_VSYNC=1&set=HALO_MAX_FPS=${FPS}` : ''}`;
				for (const name of ['ui.map', 'bloodgulch.map']) assert(fs.existsSync(path.join(dataFolder, name)), `${dataFolder} has no ${name}: put the Xbox maps there first`);
				const logged = chrome.logs.length;                                   // (the exceptions of the cases before this one are theirs)
				try {
					// the two maps (Blood Gulch in parts of 8 MiB, ui.map whole), under the served site: the requests go to the page's own origin and through sw.js, as they will on a site that serves the maps
					const manifest = splitMaps({ from: dataFolder, names: ['ui.map', 'bloodgulch.map'], folder: path.join(served, 'data'), base: 'data/', partSize: 8 * 1024 * 1024, splitOver: 15e6 });
					fs.writeFileSync(path.join(served, 'maps.json'), formatManifest(manifest));
					same(manifest.maps['bloodgulch.map'].parts.length, 3, 'the parts of Blood Gulch');

					await load(`${origin}version.json`);
					await reset();
					await firstVisit(origin, query);
					await chrome.waitFor(`!document.getElementById('download-block').hidden`, 30000, 'the block of the map download');
					same(await chrome.evaluate(`[...document.querySelectorAll('#download-list li:not(.group)')].map((li) => li.className)`), ['missing', 'missing'], 'the list');
					// (no menus in the browser: Play fetches them and the map of the address, so the launcher does not say "needed first", does not offer a row of its own for it, and does not keep Play shut)
					const first = await chrome.evaluate(`[document.getElementById('download-needed').hidden, document.getElementById('summary-data-value').textContent, document.getElementById('summary-data').className, document.getElementById('play').disabled, document.getElementById('play-note').textContent]`);
					same(first.slice(0, 4), [true, 'Downloads on Play', 'row', false], 'the launcher with no maps: the row for what Play lacks (hidden), the Game data row, its class, and Play (not shut)');
					same(first[4], '', 'the note under the rows: neither "needed first" nor an explainer of Play (the row says what Play does)');
					same(await chrome.evaluate(`document.getElementById('data-status').textContent`), 'No maps in this browser yet.', 'the launcher\'s line about the data, said right while the maps are offered for download');

					await chrome.evaluate(`(() => { const text = document.getElementById('download-text'); window.__said = []; new MutationObserver(() => window.__said.push(text.textContent)).observe(text, { childList: true, characterData: true, subtree: true }); })()`);
					// (the list: Blood Gulch ticked, and ui.map comes with it, as the button says; Play is not pressed, since it would start the game, which the end of this case does)
					await click('#download-list input[value="bloodgulch.map"]');
					assert(/^Download 2 maps, \d+ MB$/.test(await chrome.evaluate(`document.getElementById('download-start').textContent`)), 'the button for the ticked map');
					await click('#download-start');
					// (the launcher enables Play whenever it looks at the data: a click on it while the maps come is stopped, with the reason, and does not start the game)
					const pressed = await chrome.evaluate(`(() => { const play = document.getElementById('play'); play.disabled = false; play.click(); return document.getElementById('download-text').textContent; })()`);
					assert(/still coming/.test(pressed), `Play pressed while the maps come: ${JSON.stringify(pressed)}`);
					await waitForDownload();
					same(await chrome.evaluate(`[document.getElementById('launcher').hidden, /busy/i.test(document.getElementById('play-note').textContent)]`), [false, false], 'the launcher and its note after Play was pressed while the maps came');
					const said = await chrome.evaluate(`window.__said`);
					assert(said.some((line) => /^Downloading ui\.map \(1 of 2\)/.test(line)) && said.some((line) => /^Downloading bloodgulch\.map \(2 of 2\)/.test(line)), `the progress lines (${said.length}): ${JSON.stringify(said.slice(0, 3))} ... ${JSON.stringify(said.slice(-3))}`);

					const stored = await storageOf(`const maps = await root.getDirectoryHandle('maps'); const found = {}; for await (const [name, handle] of maps.entries()) found[name] = handle.kind === 'file' ? (await handle.getFile()).size : -1; return found;`);
					same(Object.keys(stored).sort(), ['.complete', 'bloodgulch.map', 'ui.map'], 'the files in maps/ (no partial file is left)');
					for (const name of ['ui.map', 'bloodgulch.map']) {
						same(stored[name], fs.statSync(path.join(dataFolder, name)).size, `the length of ${name}`);
						const digest = await storageOf(`const file = await (await (await root.getDirectoryHandle('maps')).getFileHandle(${JSON.stringify(name)})).getFile(); return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join('');`);
						same(digest, crypto.createHash('sha256').update(fs.readFileSync(path.join(dataFolder, name))).digest('hex'), `the SHA-256 of ${name}`);
					}
					const sign = JSON.parse(await storageOf(`return await (await (await (await root.getDirectoryHandle('maps')).getFileHandle('.complete')).getFile()).text();`));
					same([sign.files.slice().sort(), sign.bytes], [['bloodgulch.map', 'ui.map'], stored['ui.map'] + stored['bloodgulch.map']], 'the sign');
					await chrome.waitFor(`/ready\.$/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 30000, 'the launcher to say ready, and Play to be enabled');
					same(await chrome.evaluate(`[document.getElementById('download-needed').hidden, document.getElementById('download-status').textContent]`), [true, 'All 2 maps are ready.'], 'the page after the download');
					same(await chrome.evaluate(`!!navigator.serviceWorker.controller`), true, 'the page is controlled by sw.js, and so is its worker');

					// Delete data (OpenCE's own button, which asks first) empties maps/, the list says so, and the maps come again
					dialogAnswer.accept = true;
					try {
						await click('#delete-data');
						await chrome.waitFor(`/^No maps are downloaded yet/.test(document.getElementById('download-status').textContent)`, 30000, 'the list to follow Delete data');
					} finally {
						dialogAnswer.accept = false;
					}
					const left = await storageOf(`const maps = await root.getDirectoryHandle('maps').catch(() => null); if (!maps) return null; const names = []; for await (const [name] of maps.entries()) names.push(name); return names;`);
					assert(left === null || left.length === 0, `maps/ after Delete data: ${JSON.stringify(left)}`);
					// (the launcher writes "No game data yet: choose your disc image ..." and the page, which offers the maps for download, says it right)
					same(await chrome.evaluate(`document.getElementById('data-status').textContent`), 'No maps in this browser yet.', "the launcher's line after Delete data");
					// no maps again: Play is the way to get them, as at first, and the game starts by itself when they are whole (the shell's modules are in before it is pressed, as startGame waits for)
					same(await chrome.evaluate(`[document.getElementById('summary-data-value').textContent, document.getElementById('play').disabled]`), ['Downloads on Play', false], 'the launcher after Delete data');
					await chrome.waitFor(`!!window.HaloP2P && String(window.HaloP2P.attach).includes('buildShell')`, 120000, 'boot.js to have put the shell in');
					await chrome.evaluate(`(() => { const text = document.getElementById('download-play-text'); window.__playSaid = []; new MutationObserver(() => window.__playSaid.push([document.getElementById('download-play-progress').hidden, document.getElementById('download-play-stop').hidden, text.textContent])).observe(text, { childList: true, characterData: true, subtree: true }); })()`);
					await click('#play');
					await chrome.waitFor(`!!(window.emupediaHalo && window.emupediaHalo.shell)`, 180000, 'the game to start by itself when the maps were whole').catch(async (error) => {
						throw new Error(`${error.message}; the Play screen said: ${JSON.stringify(await chrome.evaluate(`window.__playSaid.slice(-3)`))}`);
					});
					const playSaid = await chrome.evaluate(`window.__playSaid`);
					assert(playSaid.some(([hidden, stopHidden, line]) => !hidden && !stopHidden && /^Downloading ui\.map \(1 of 2\)/.test(line)), `the Play screen showed no progress of ui.map with a Stop (${playSaid.length} lines): ${JSON.stringify(playSaid.slice(0, 2))}`);
					assert(playSaid.some(([, , line]) => /^Downloading bloodgulch\.map \(2 of 2\)/.test(line)), 'the Play screen showed no progress of bloodgulch.map');
					assert(playSaid.some(([, , line]) => line === 'Starting the game...'), `the Play screen did not say that the game starts: ${JSON.stringify(playSaid.slice(-2))}`);
					await chrome.waitFor(`window.emupediaHalo.frames() > 60 && document.getElementById('starting').hidden`, START_SECONDS * 1000, `the game to show 60 frames on the maps that Play downloaded (${START_SECONDS} s)`);
					same(await chrome.evaluate(`document.getElementById('launcher').hidden`), true, 'the launcher once the game runs');
					same(Object.keys(await listing()).sort(), ['.complete', 'bloodgulch.map', 'ui.map'], 'the files in maps/ after Play downloaded them (no partial file is left)');
					for (const name of ['ui.map', 'bloodgulch.map']) {
						const digest = await storageOf(`const file = await (await (await root.getDirectoryHandle('maps')).getFileHandle(${JSON.stringify(name)})).getFile(); return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join('');`);
						same(digest, crypto.createHash('sha256').update(fs.readFileSync(path.join(dataFolder, name))).digest('hex'), `the SHA-256 of ${name} that Play downloaded`);
					}

					// a second visit asks for nothing, and the level plays on what came
					await load(origin + query);
					await chrome.waitFor(`window.crossOriginIsolated && /ready\.$/.test(document.getElementById('data-status').textContent) && !document.getElementById('play').disabled`, 60000, 'the data to be ready and Play enabled');
					// (the launcher says ready before the list has read the manifest and the storage: the list is waited for)
					await chrome.waitFor(`!document.getElementById('download-block').hidden && document.getElementById('download-status').textContent !== ''`, 30000, 'the list of the maps on a second visit');
					same(await chrome.evaluate(`[document.getElementById('download-needed').hidden, document.getElementById('download-status').textContent]`), [true, 'All 2 maps are ready.'], 'a second visit');
					await chrome.waitFor(`!!window.HaloP2P && String(window.HaloP2P.attach).includes('buildShell')`, 120000, 'boot.js to have put the shell in');
					await click('#play');
					await chrome.waitFor(`!!(window.emupediaHalo && window.emupediaHalo.shell)`, 120000, 'the shell to be built when the game starts');
					await chrome.waitFor(`window.emupediaHalo.frames() > 60 && document.getElementById('starting').hidden`, START_SECONDS * 1000, `the game to show 60 frames on the downloaded maps (${START_SECONDS} s)`);
					same(chrome.logs.slice(Math.max(logged, shownPage)).filter((line) => /^exception:/.test(line)), [], 'page errors of this case');
				} finally {
					// (the page of that origin is left, and what the case put in its storage is taken away)
					await load(`${origin}version.json`).catch(() => {});
					await reset().catch(() => {});
				}
			}],
			['downloads the map that a hosted game names, while the game runs', async () => {
				// (the test game starts on Carousel, the game's first map, and changes to Blood Gulch: the engine asks the page for both)
				const run = await hostedWithUiMapOnly(['ui.map', 'carousel.map', 'bloodgulch.map']);
				try {
					// the engine asked the page for the map that its test game is on, and the page showed it coming
					await chrome.waitFor(`window.__strip.some(([hidden, text]) => !hidden && /^Downloading bloodgulch\\.map/.test(text))`, 120000, 'the strip to show the map that the game asked for').catch(async (error) => {
						const shown = await chrome.evaluate(`[...new Set(window.__strip.map(([, text]) => text))].slice(0, 8)`).catch(() => null);
						throw new Error(`${error.message}; the page logged: ${run.said()}; the strip showed: ${JSON.stringify(shown)}`);
					});
					await run.levelStarts();
					same(await chrome.evaluate(`document.getElementById('map-progress').hidden`), true, 'the strip after the download');
					const stored = await run.stored();
					same(Object.keys(stored).filter((name) => name !== 'carousel.map').sort(), ['.complete', 'bloodgulch.map', 'ui.map'], 'the files in maps/ but the first map (no partial file is left)');
					same(stored['bloodgulch.map'], fs.statSync(path.join(dataFolder, 'bloodgulch.map')).size, 'the length of bloodgulch.map');
					same(await run.digest('bloodgulch.map'), crypto.createHash('sha256').update(fs.readFileSync(path.join(dataFolder, 'bloodgulch.map'))).digest('hex'), 'the SHA-256 of bloodgulch.map');
					const sign = JSON.parse(await storageOf(`return await (await (await (await root.getDirectoryHandle('maps')).getFileHandle('.complete')).getFile()).text();`));
					same(sign.files.filter((name) => name !== 'carousel.map').sort(), ['bloodgulch.map', 'ui.map'], 'the sign');
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
			['finishes the partial file of an earlier try for a map that a hosted game names', async () => {
				// (what a tab closed in the middle leaves: the first 8 MiB, which is two chunks and the first part)
				const run = await hostedWithUiMapOnly(['ui.map', 'carousel.map', 'bloodgulch.map'], { partial: 8 * 1024 * 1024 });
				try {
					await run.levelStarts();
					const stored = await run.stored();
					same(Object.keys(stored).filter((name) => name !== 'carousel.map').sort(), ['.complete', 'bloodgulch.map', 'ui.map'], 'the files in maps/ but the first map (the partial file is finished and gone)');
					// (a download from the start would have a line with a few MB in it before the partial file's 8: the first line with any is at the partial file's length or after it; the line before it is the panel's first, which has none)
					const first = await chrome.evaluate(`(() => { const found = window.__strip.map(([, text]) => /^Downloading bloodgulch\\.map\\s+\\d+%\\s+(\\d+) of/.exec(text)).filter(Boolean).map((match) => Number(match[1])).find((megabytes) => megabytes > 0); return found ?? null; })()`);
					assert(first !== null && first >= 8, `the first progress line of the map, in MB: ${first} (the partial file of 8 MiB was not continued); the strip showed: ${JSON.stringify(await chrome.evaluate(`[...new Set(window.__strip.map(([, text]) => text))].slice(0, 12)`))}`);
					same(await run.digest('bloodgulch.map'), crypto.createHash('sha256').update(fs.readFileSync(path.join(dataFolder, 'bloodgulch.map'))).digest('hex'), 'the SHA-256 of bloodgulch.map, finished from the partial file');
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
			['leaves a hosted game on a map that the manifest does not have with the game\'s own message', async () => {
				const run = await hostedWithUiMapOnly(['ui.map']);
				try {
					await sleep(15000);
					same(await chrome.evaluate(`window.__strip.filter(([hidden]) => !hidden).length`), 0, 'the strip was shown for a map that the page does not download');
					same(Object.keys(await run.stored()).sort(), ['.complete', 'ui.map'], 'the files in maps/');
					assert(!run.started(), 'the test game started without its map');
					// (the page declined the map: the game leaves with the message of a game that has no page, and does not go on to the precache, which ends in the damaged disc error and a loop that never returns)
					const said = chrome.logs.slice(run.logged);
					assert(said.some((line) => /map download: leaving the game, no map .*\(not downloaded\)/.test(line)), `the game did not say that it left: ${said.filter((line) => /map|network/i.test(line)).slice(-6).join(' | ').slice(0, 600)}`);
					assert(!said.some((line) => /damaged|media/i.test(line)), 'the game went to the damaged disc error');
					say(`the page logged of the game: ${said.filter((line) => /map download|map missing|network test/i.test(line)).slice(-3).join(' | ').slice(0, 300)}`);
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
			['tells the player why a map that the game asked for could not be downloaded, and leaves the game', async () => {
				const run = await hostedWithUiMapOnly(['ui.map', 'carousel.map', 'bloodgulch.map'], { broken: ['carousel.map', 'bloodgulch.map'] });
				try {
					await sleep(20000);
					same(await chrome.evaluate(`document.getElementById('map-progress').hidden`), true, 'the strip after the failure');
					assert(!run.started(), 'the test game started without its map');
					const said = chrome.logs.slice(run.logged);
					// (the game's dialog has two short lines, so the reason in the game's line is the sentence for a failed connection; what the server answered is in the page's own line)
					assert(said.some((line) => /map download: leaving the game, no map [\s\S]*The connection failed\./.test(line)), `the game did not say why it left: ${said.filter((line) => /map|network/i.test(line)).slice(-6).join(' | ').slice(0, 600)}`);
					assert(said.some((line) => /the map \w+\.map could not be downloaded for the game: .*404/.test(line)), `the page did not log what the server answered: ${said.filter((line) => /could not be downloaded/i.test(line)).slice(-3).join(' | ').slice(0, 400)}`);
					assert(!said.some((line) => /damaged|media/i.test(line)), 'the game went to the damaged disc error');
					same(Object.keys(await run.stored()).filter((name) => name.endsWith('.map') && name !== 'ui.map'), [], 'a map that was not downloaded is not in maps/');
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
			['a level whose map is not in the storage waits at the menu with a progress bar, and starts when the map is whole', async () => {
				// (?map= is read at start-up, so this case reaches main_setup_connection's look and the menu's own begin-again; the maps come at 3 MB a second, so that the bar can be seen moving)
				const run = await hostedWithUiMapOnly(['ui.map', 'bloodgulch.map'], { query: '?map=bloodgulch', slow: 3e6 });
				try {
					await chrome.waitFor(`window.__strip.some(([hidden, text]) => !hidden && /^Downloading bloodgulch\\.map {3}\\d+% {3}\\d+ of \\d+ MB/.test(text))`, 120000, 'the panel to show the map that the level needs').catch(async (error) => {
						const manifestNow = await chrome.evaluate(`fetch('maps.json', { cache: 'no-cache' }).then((r) => r.json()).then((json) => Object.keys(json.maps).join(','))`).catch((e) => String(e));
												throw new Error(`${error.message}; the maps in maps.json now: ${manifestNow}; the page logged: ${run.logged_since(/level map|map download|couldn't find map|damaged|maps cannot|could not be|exception|error:/i).slice(-8).join(' | ').slice(0, 900)}`);
					});
					assert(run.logged_since(/level map: waiting for the page to download .*bloodgulch/).length === 1, 'the game did not say once that it waits for the page');
					// the menu is waiting, not stopped: frames go on while the map comes
					const before = await chrome.evaluate(`window.emupediaHalo.frames()`);
					await chrome.waitFor(`window.__strip.some(([hidden, text]) => !hidden && / {3}\\d+(\\.\\d)? (MB|KB)\\/s {3}(\\d+ s|\\d+ min( \\d+ s)?) left$/.test(text))`, 60000, 'the panel to show the speed and the time left');
					assert((await chrome.evaluate(`window.emupediaHalo.frames()`)) > before, 'the game does not show frames while the map comes');
					await chrome.waitFor(`window.__strip.some(([hidden, , value]) => !hidden && value > 0 && value < 100)`, 30000, 'the bar to be seen between nothing and whole');
					for (let i = 0; i < 240 && !run.loaded('bloodgulch'); i++) await sleep(500);
					assert(run.loaded('bloodgulch'), `the level did not start when the map was whole; the page logged: ${run.logged_since(/level map|map download|couldn't find map|damaged|precaching/i).slice(-6).join(' | ').slice(0, 700)}`);
					const lines = await run.lines();
					const values = lines.map(([, value]) => value);
					assert(values.every((value, at) => at === 0 || value >= values[at - 1]), `the bar went back: ${JSON.stringify(values)}`);
					assert(lines.every(([text]) => /^Downloading bloodgulch\.map {3}\d+% {3}\d+ of \d+ MB/.test(text)), `a line of the panel that is not the map's: ${JSON.stringify(lines.filter(([text]) => !/^Downloading bloodgulch/.test(text)).slice(0, 3))}`);
					same(await chrome.evaluate(`document.getElementById('map-progress').hidden`), true, 'the panel after the download');
					assert(!run.logged_since(/couldn't find map|damaged|media/i).length, 'the game went to the damaged disc error');
					const stored = await run.stored();
					same(Object.keys(stored).sort(), ['.complete', 'bloodgulch.map', 'ui.map'], 'the files in maps/ (no partial file is left)');
					same(await run.digest('bloodgulch.map'), crypto.createHash('sha256').update(fs.readFileSync(path.join(dataFolder, 'bloodgulch.map'))).digest('hex'), 'the SHA-256 of bloodgulch.map');
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
			['Cancel on the panel returns to the menu with no message, and the level goes on from the same file when it is asked for again', async () => {
				const run = await hostedWithUiMapOnly(['ui.map', 'bloodgulch.map'], { query: '?map=bloodgulch', slow: 3e6 });
				try {
					await chrome.waitFor(`window.__strip.some(([hidden, , value]) => !hidden && value >= 25)`, 120000, 'the bar to be a quarter of the way (past the first checked chunk)');
					await run.cancel();
					await chrome.waitFor(`document.getElementById('map-progress').hidden`, 10000, 'the panel to go when Cancel is pressed');
					const back = () => run.logged_since(/level map: back to the menu, the download of .*bloodgulch.* was cancelled/);
					for (let i = 0; i < 40 && !back().length; i++) await sleep(250);
					assert(back().length === 1, `the game did not say once that the download was cancelled: ${run.logged_since(/level map|map download/i).slice(-6).join(' | ').slice(0, 600)}`);
					// (what was checked stays in the partial file, and no whole map is there)
					await sleep(4000);
					const stored = await run.stored();
					assert(!('bloodgulch.map' in stored), `a whole map after a Cancel: ${JSON.stringify(stored)}`);
					assert((stored['bloodgulch.map.partial'] ?? 0) > 0, `the partial file after a Cancel: ${JSON.stringify(stored)}`);
					same(await chrome.evaluate(`document.getElementById('map-progress').hidden`), true, 'the panel stays gone');
					assert(!run.loaded('bloodgulch') && !run.logged_since(/couldn't find map|damaged|media/i).length, 'the level started or the game went to the damaged disc error');
					// the menu is let go and the game shows frames
					const before = await chrome.evaluate(`window.emupediaHalo.frames()`);
					await sleep(2000);
					assert((await chrome.evaluate(`window.emupediaHalo.frames()`)) > before, 'the game does not show frames after Cancel');
					same(run.errors(), [], 'page errors of this case');
					// asked for again (the page is loaded once more): the download goes on from the partial file, and the level starts
					const mark = chrome.logs.length;
					await run.again();
					await chrome.waitFor(`window.__strip.some(([hidden, text]) => !hidden && /^Downloading bloodgulch\\.map/.test(text))`, 120000, 'the panel to show the map again');
					const first = await chrome.evaluate(`window.__strip.map(([, text]) => /^Downloading bloodgulch\\.map {3}\\d+% {3}(\\d+) of/.exec(text)).filter(Boolean).map((match) => Number(match[1])).find((megabytes) => megabytes > 0) ?? null`);
					assert(first === null || first >= 4, `the first line of the map with any MB in it, after Cancel: ${first} (the partial file was not continued)`);
					for (let i = 0; i < 240 && !run.loaded('bloodgulch', mark); i++) await sleep(500);
					assert(run.loaded('bloodgulch', mark), 'the level did not start on the map that came the second time');
					same(await run.digest('bloodgulch.map'), crypto.createHash('sha256').update(fs.readFileSync(path.join(dataFolder, 'bloodgulch.map'))).digest('hex'), 'the SHA-256 of bloodgulch.map');
				} finally {
					await run.end();
				}
			}],
			['a level whose map cannot be downloaded goes back to the menu and says why', async () => {
				const run = await hostedWithUiMapOnly(['ui.map', 'bloodgulch.map'], { query: '?map=bloodgulch', broken: ['bloodgulch.map'] });
				try {
					// (the game's line has the page's sentence for the dialog, two short lines; the 404 is in the page's own line)
					const back = () => run.logged_since(/level map: back to the menu, the page could not download [\s\S]*bloodgulch[\s\S]*The connection failed\./);
					for (let i = 0; i < 480 && !back().length; i++) await sleep(500);
					assert(back().length === 1, `the game did not say once why it went back: ${run.logged_since(/level map|map download/i).slice(-6).join(' | ').slice(0, 600)}`);
					assert(run.logged_since(/the map bloodgulch\.map could not be downloaded for the game: .*404/).length === 1, 'the page did not log what the server answered');
					await sleep(3000);
					assert(!run.loaded('bloodgulch') && !run.logged_since(/couldn't find map|damaged|media/i).length, 'the level started or the game went to the damaged disc error');
					same(await chrome.evaluate(`document.getElementById('map-progress').hidden`), true, 'the panel after the failure');
					same(Object.keys(await run.stored()).filter((name) => name.endsWith('.map')), ['ui.map'], 'maps/');
					const before = await chrome.evaluate(`window.emupediaHalo.frames()`);
					await sleep(2000);
					assert((await chrome.evaluate(`window.emupediaHalo.frames()`)) > before, 'the game does not show frames');
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
			['a level whose map the page does not have goes back to the menu with the game\'s own message', async () => {
				// (ui.map is there and the level's map is not, and the manifest does not have it either)
				const run = await hostedWithUiMapOnly(['ui.map'], { query: '?map=a10' });
				try {
					for (let i = 0; i < 480 && !run.logged_since(/level map: back to the menu, no map .*a10/).length; i++) await sleep(500);
					await sleep(3000);
					assert(run.logged_since(/level map: back to the menu, no map .*a10/).length === 1, `the game did not say once that the map is missing: ${run.logged_since(/level map|map download/i).slice(-6).join(' | ').slice(0, 600)}`);
					// (the precache is never begun: it is what ends in the damaged disc error and the loop that never returns, a black screen)
					assert(!run.logged_since(/couldn't find map|damaged|media/i).length, 'the game went on to the precache');
					same(await chrome.evaluate(`document.getElementById('map-progress').hidden`), true, 'the panel: the page does not download a map that its manifest lacks');
					same(Object.keys(await run.stored()).sort(), ['.complete', 'ui.map'], 'the files in maps/');
					const before = await chrome.evaluate(`window.emupediaHalo.frames()`);
					await sleep(2000);
					assert((await chrome.evaluate(`window.emupediaHalo.frames()`)) > before, 'the game does not show frames');
					same(run.errors(), [], 'page errors of this case');
				} finally {
					await run.end();
				}
			}],
		];

		for (const [name, run] of cases) {
			if (only && !only.split('|').some((text) => name.includes(text))) continue;
			const at = Date.now();
			try {
				await run();
				say(`ok    ${name} (${((Date.now() - at) / 1000).toFixed(1)} s)`);
			} catch (error) {
				failed++;
				say(`FAIL  ${name}: ${error.message}`);
				await chrome.evaluate(`(() => { const panel = document.getElementById('bar-panel'); if (panel && !panel.hidden && !panel.classList.contains('closing') && panel.getBoundingClientRect().height > 20) document.getElementById('b-settings').click(); })()`).catch(() => {});
			}
		}
		for (const note of extra) say(`note  ${note}`);
		if (failed) {
			const problems = chrome.logs.filter((line) => /^exception:|error|failed to|refused|not found| 404|blocked/i.test(line) && !/ERROR no DirectSound|bink/i.test(line));
			if (problems.length) {
				say('the page logged these errors:');
				for (const line of problems.slice(0, 12)) console.log(`        ${line.slice(0, 260)}`);
			}
			say('the page logged:');
			for (const line of chrome.logs.slice(-25)) console.log(`        ${line.slice(0, 220)}`);
		}
	} finally {
		await chrome.close();
		site.stop();
		fs.rmSync(served, { recursive: true, force: true });
		data.stop();
	}
	say(failed ? `${failed} failed` : 'all passed');
	process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(error.stack || error.message); process.exit(1); });
