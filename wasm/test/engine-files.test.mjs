// The engine's files are asked for by their hash (wasm/web/engine-files.js), so that a CDN's copy of the last build's halo.js is never run with this build's halo.wasm.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../web/engine-files.js', import.meta.url), 'utf8');
const hash = (letter) => letter.repeat(64);
const STAMP = {
	sha256: { 'halo.js': hash('a'), 'halo.wasm': hash('b'), 'halo.data': hash('c') },
	single: { 'halo-st.js': hash('d'), 'halo-st.wasm': hash('e'), 'halo-st.data': hash('f') },
};

// a page as the script sees it: app.js's loadScript, p2p.js's HaloP2P, and a network that answers version.json with `stamp` (none: it cannot be had)
function page({ stamp = STAMP, status = 200, noThreads = false } = {}) {
	const loaded = [], fetched = [], attached = [];
	const window = vm.createContext({ console, Promise, AbortSignal });
	window.haloNoThreads = noThreads || undefined;
	window.loadScript = (src) => { loaded.push(src); return Promise.resolve(); };
	window.HaloP2P = { attach: (options) => attached.push(options) };
	window.fetch = (url, options) => {
		fetched.push({ url, cache: options?.cache });
		if (!stamp) return Promise.reject(new TypeError('offline'));
		return Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(stamp) });
	};
	vm.runInContext(SOURCE, window);
	// what app.js's play() does: the script, then the options that the game is made from
	const start = async () => {
		await window.loadScript('halo.js');
		const options = {};
		window.HaloP2P.attach(options);
		return options;
	};
	return { window, loaded, fetched, attached, start };
}

test('a game asks for halo.js, and for what it loads, by the hash that the network\'s version.json gives', async () => {
	const { loaded, fetched, attached, start } = page();
	const options = await start();
	assert.deepEqual(fetched, [{ url: 'version.json?latest', cache: 'no-store' }]);
	assert.deepEqual(loaded, [`halo.js?v=${'a'.repeat(16)}`]);
	assert.equal(attached[0], options, 'p2p.js gets the game\'s options as before');
	assert.equal(options.locateFile('halo.wasm', 'https://site/halo/'), `https://site/halo/halo.wasm?v=${'b'.repeat(16)}`);
	assert.equal(options.locateFile('halo.data', ''), `halo.data?v=${'c'.repeat(16)}`);
	assert.equal(options.locateFile('other.bin', 'https://site/halo/'), 'https://site/halo/other.bin', 'a file with no hash keeps its name');
});

test('a page with no threads asks by the hashes of the build with no threads, whose script coi-zero.js puts in halo.js\'s place', async () => {
	const { loaded, start } = page({ noThreads: true });
	const options = await start();
	assert.deepEqual(loaded, [`halo.js?v=${'d'.repeat(16)}`]);
	assert.equal(options.locateFile('halo-st.wasm', ''), `halo-st.wasm?v=${'e'.repeat(16)}`);
	assert.equal(options.locateFile('halo-st.data', ''), `halo-st.data?v=${'f'.repeat(16)}`);
});

for (const [name, given] of [['cannot be had', { stamp: null }], ['is not there', { status: 404 }]]) {
	test(`a version.json that ${name} leaves the names as they are, and the game starts`, async () => {
		const { loaded, start } = page(given);
		const options = await start();
		assert.deepEqual(loaded, ['halo.js']);
		assert.equal(options.locateFile('halo.wasm', 'https://site/'), 'https://site/halo.wasm');
	});
}

test('every start reads version.json again, so that a tab left open over a deployment asks for the new files', async () => {
	const stamp = { sha256: { ...STAMP.sha256 } };
	const { loaded, start } = page({ stamp });
	await start();
	stamp.sha256['halo.js'] = hash('9');
	await start();
	assert.deepEqual(loaded, [`halo.js?v=${'a'.repeat(16)}`, `halo.js?v=${'9'.repeat(16)}`]);
});

test('another script is loaded as it was asked for, without version.json', async () => {
	const { window, loaded, fetched } = page();
	await window.loadScript('other.js');
	assert.deepEqual(loaded, ['other.js']);
	assert.equal(fetched.length, 0);
});

test('a page whose launcher has no loadScript is left as it is', () => {
	const window = vm.createContext({ console });
	vm.runInContext(SOURCE, window);
	assert.equal(window.loadScript, undefined);
});
