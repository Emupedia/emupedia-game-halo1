#!/usr/bin/env node
// A ONE-TIME check, not a routine test: does the game run as fast inside the shell as it does on OpenCE's own page?  The same build, the same maps, a level of the campaign, in a Chrome with a
// window (on a desktop object of its own on Windows, as the shell's checks do: it is not on the screen of the person running the check and does not take their keyboard) and so on the real
// graphics card, not SwiftShader.  The frames that the game itself counts (word 0 of web_state(), what its FPS counter shows) over some seconds, for each page, alternating (theirs, ours, theirs,
// ours: a slow minute of the machine does not fall on one of them), and the ratio of the means.  The exit code is 1 when ours is below 0.95 of theirs.
//
//   node wasm/speed-check.mjs --theirs=dist/opence-534 --ours=dist/emupedia-halo [--seconds=30] [--rounds=2] [--map=a10] [--port=8731]
//
// The maps are the ones that wasm/shell-check.mjs copied into the profile dist/shell-check-profile (the same port, so the same storage): run that check first.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './shell/tools/lib/chrome.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, fallback) => process.argv.slice(2).find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const theirs = path.resolve(option('theirs', path.join(repository, 'dist', 'opence-534')));
const ours = path.resolve(option('ours', path.join(repository, 'dist', 'emupedia-halo')));
const SECONDS = Number(option('seconds', 30)), ROUNDS = Number(option('rounds', 2)), MAP = option('map', 'a10'), PORT = Number(option('port', 8731));
const started = Date.now();
const say = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s] ${text}`);

// the game's module, which both pages keep to themselves (app.js in a variable of its script, boot.js in its own): HaloNet.attach is given it by both, so it is taken there
const HOOK = `(() => {
  let value;
  Object.defineProperty(window, 'HaloNet', { configurable: true, get: () => value, set(v) { value = v; if (v && typeof v.attach === 'function') { const attach = v.attach; v.attach = function (module) { window.__game = module; return attach.call(this, module); }; } } });
})();`;
const FRAMES = `(() => { const g = window.__game; return g && g._web_state ? g.HEAPU32[g._web_state() >> 2] : -1; })()`;

async function measure(folder, label) {
	const server = spawn(process.platform === 'win32' ? 'python' : 'python3', [path.join(repository, 'tools', 'web_serve.py'), folder, '--port', String(PORT), '--as-github-pages'],
		{ stdio: 'ignore', env: { ...process.env, WEB_SERVE_QUIET: '1' } });
	const url = `http://localhost:${PORT}/`;
	for (let i = 0; i < 50; i++) { try { if ((await fetch(`${url}version.json`)).ok) break; } catch { /* not up yet */ } await sleep(200); }
	// (the three switches keep Chrome from installing the Windows user's extensions into the Temp folder, where a Chrome that is killed leaves them: test/temp-leftovers.test.mjs)
	const chrome = await launchChrome({ port: 9700 + Math.floor(Math.random() * 90), profile: path.join(repository, 'dist', 'shell-check-profile'), headless: false,
		args: ['--disable-extensions', '--disable-component-update', '--disable-background-networking'] });
	try {
		await chrome.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
		await chrome.navigate(`${url}version.json`);
		await sleep(800);
		await chrome.evaluate(`(async () => { sessionStorage.clear(); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); })()`);
		await chrome.navigate(`${url}?map=${MAP}`);
		await chrome.waitFor(`window.crossOriginIsolated && !document.getElementById('play').disabled`, 90000, 'Play to be enabled');
		await chrome.evaluate(`document.getElementById('play').click()`, { userGesture: true });
		await chrome.waitFor(`(${FRAMES}) > 600`, 300000, 'the game to show 600 frames');
		const before = await chrome.evaluate(`({ frames: ${FRAMES}, at: performance.now() })`);
		await sleep(SECONDS * 1000);
		const after = await chrome.evaluate(`({ frames: ${FRAMES}, at: performance.now() })`);
		const fps = (after.frames - before.frames) / ((after.at - before.at) / 1000);
		const gpu = await chrome.evaluate(`(() => { const gl = document.createElement('canvas').getContext('webgl2'); const e = gl && gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()`);
		say(`${label}: ${fps.toFixed(1)} frames a second over ${SECONDS} s (${gpu})`);
		return fps;
	} finally {
		await chrome.close();
		server.kill();
		await sleep(1500);
	}
}

const results = { theirs: [], ours: [] };
for (let round = 0; round < ROUNDS; round++) {
	results.theirs.push(await measure(theirs, `OpenCE's own page, round ${round + 1}`));
	results.ours.push(await measure(ours, `the page with the shell, round ${round + 1}`));
}
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const ratio = mean(results.ours) / mean(results.theirs);
say(`OpenCE's page ${mean(results.theirs).toFixed(1)}, the page with the shell ${mean(results.ours).toFixed(1)} frames a second: the ratio is ${ratio.toFixed(3)} (rounds: ${results.theirs.map((value, i) => `${(results.ours[i] / value).toFixed(3)}`).join(', ')})`);
process.exit(ratio >= 0.95 ? 0 : 1);
