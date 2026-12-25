// The game waits for the game bar (wasm/web/game-after-bar.js): a link with ?play starts the game as soon as OpenCE's app.js has made its checks, which can be before boot.js, a module with many
// files, is in.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../web/game-after-bar.js', import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));

// a page as the scripts see it: the document's events, and the scripts run one after the other in one global scope, as classic scripts are
function page() {
	const listeners = [];
	const window = vm.createContext({ asked: [], console, Promise });
	window.addEventListener = (type, listener) => listeners.push({ type, listener });
	const run = (source) => vm.runInContext(source, window);
	// (what app.js has: loadScript is its own function, and play() calls it by its name)
	const app = () => run(`
		function loadScript(src) { asked.push({ src, barIn: !!globalThis.haloBootReady }); return Promise.resolve('loaded ' + src); }
		async function play() { return loadScript('halo.js'); }`);
	// the document is parsed: the modules run, then DOMContentLoaded
	const parsed = ({ boot = true } = {}) => {
		if (boot) run('globalThis.haloBootReady = true;');
		for (const { type, listener } of listeners) if (type === 'DOMContentLoaded') listener();
	};
	return { window, run, app, parsed };
}

test('a game that starts before the modules have run waits for them, and is then loaded as app.js asked', async () => {
	const { window, run, app, parsed } = page();
	app();
	run(SOURCE);
	const started = run('play()');
	await settle();
	assert.equal(window.asked.length, 0, 'the game was asked for before boot.js was in');
	parsed();
	assert.equal(await started, 'loaded halo.js');
	assert.deepEqual(window.asked.map(({ src, barIn }) => [src, barIn]), [['halo.js', true]]);
});

test('a game started once the page is parsed is loaded at once', async () => {
	const { window, run, app, parsed } = page();
	app();
	run(SOURCE);
	parsed();
	await run('play()');
	assert.equal(window.asked.length, 1);
});

test('a page whose boot.js could not run starts the game all the same, as OpenCE\'s page does', async () => {
	const { window, run, app, parsed } = page();
	app();
	run(SOURCE);
	const started = run('play()');
	parsed({ boot: false });
	await started;
	assert.deepEqual(window.asked.map(({ barIn }) => barIn), [false]);
});

test('a page whose app.js has no loadScript is left as it is', () => {
	const { window, run } = page();
	run(SOURCE);
	assert.equal(window.loadScript, undefined);
});
