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

// a page as the script sees it: app.js's loadScript, which fails where `fails` says so, p2p.js's HaloP2P, a network that answers version.json?latest with `stamp` (none: it cannot be had), and
// version.json as the service worker answers it, with the build that it keeps (`kept`)
function page({ stamp = STAMP, status = 200, noThreads = false, kept = stamp, fails = false } = {}) {
	const loaded = [], fetched = [], attached = [];
	const window = vm.createContext({ console, Promise, AbortSignal });
	window.haloNoThreads = noThreads || undefined;
	window.loadScript = (src) => { loaded.push(src); return fails ? Promise.reject(new Error('could not load ' + src)) : Promise.resolve(); };
	window.HaloP2P = { attach: (options) => attached.push(options) };
	window.fetch = (url, options) => {
		fetched.push({ url, cache: options?.cache });
		const answer = url === 'version.json' ? kept : stamp;
		if (!answer) return Promise.reject(new TypeError('offline'));
		return Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(answer) });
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

test('a game asks for halo.js, and for what it loads, by the hash that version.json gives', async () => {
	const { loaded, fetched, attached, start } = page();
	const options = await start();
	assert.deepEqual(fetched, [{ url: 'version.json', cache: 'no-store' }]);
	assert.deepEqual(loaded, [`halo.js?v=${'a'.repeat(16)}`]);
	assert.equal(attached[0], options, 'p2p.js gets the game\'s options as before');
	assert.equal(options.locateFile('halo.wasm', 'https://site/halo/'), `https://site/halo/halo.wasm?v=${'b'.repeat(16)}`);
	assert.equal(options.locateFile('halo.data', ''), `halo.data?v=${'c'.repeat(16)}`);
	assert.equal(options.locateFile('other.bin', 'https://site/halo/'), 'https://site/halo/other.bin', 'a file with no hash keeps its name');
});

test('where a service worker serves a kept build, its files are asked for by its hashes and not the newest build\'s: the browser keeps what it gets at an address, and after an update would run it', async () => {
	const kept = { version: 'old', sha256: { 'halo.js': hash('1'), 'halo.wasm': hash('2') } };
	const { loaded, start } = page({ stamp: { version: 'new', ...STAMP }, kept });
	const options = await start();
	assert.deepEqual(loaded, [`halo.js?v=${'1'.repeat(16)}`]);
	assert.equal(options.locateFile('halo.wasm', ''), `halo.wasm?v=${'2'.repeat(16)}`);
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

const OLD = { version: 'old', ...STAMP }, NEW = { version: 'new', ...STAMP };

test('a page with no threads whose build\'s game the site no longer has is told to reload and press Update', async () => {
	const { start } = page({ noThreads: true, fails: true, stamp: NEW, kept: OLD });
	await assert.rejects(start(), /Reload the page, press Update/);
});

for (const [name, given] of [['the build kept is the newest', { noThreads: true, stamp: NEW, kept: NEW }], ['the page has threads', { stamp: NEW, kept: OLD }],
	['there is no network', { noThreads: true, stamp: null, kept: OLD }], ['the version.json that serves the page cannot be had', { noThreads: true, stamp: NEW, kept: null }]]) {
	test(`a script that does not load keeps its own error where ${name}`, async () => {
		const { start } = page({ fails: true, ...given });
		await assert.rejects(start(), /could not load halo\.js/);
	});
}

test('a page whose launcher has no loadScript is left as it is', () => {
	const window = vm.createContext({ console });
	vm.runInContext(SOURCE, window);
	assert.equal(window.loadScript, undefined);
});
