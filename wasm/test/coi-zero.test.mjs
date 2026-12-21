// ?coi=0 starts the game's build with no threads, in a page that is not cross-origin isolated (wasm/web/coi-zero.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../web/coi-zero.js', import.meta.url), 'utf8');

/**
 * The page as the script reads it, and runs the script in it: a window with an address, a crossOriginIsolated that is `isolated` (a property of the window, which a page may not set), a WebAssembly.Memory
 * that records what it is asked for, and a document whose script elements have a src that records what it is given.
 */
function pageAt(search, { isolated = false } = {}) {
	const made = { memories: [], sources: [], addresses: [], timers: [], listeners: {} };
	const button = { disabled: true, clicks: 0, click() { this.clicks++; } };
	class Memory {
		constructor(descriptor) { this.descriptor = descriptor; made.memories.push(descriptor); }
	}
	class HTMLScriptElement {}
	Object.defineProperty(HTMLScriptElement.prototype, 'src', { configurable: true, get() { return this.address; }, set(value) { this.address = value; made.sources.push(value); } });
	const document = {
		createElement(name) { return name === 'script' ? new HTMLScriptElement() : { name }; },
		getElementById: (id) => (id === 'play' ? button : null),
	};
	const context = vm.createContext({
		URLSearchParams, document, HTMLScriptElement, WebAssembly: { Memory },
		location: { search, pathname: '/emupedia-game-halo1/', hash: '#play-panel' },
		history: { state: null, replaceState: (state, title, address) => made.addresses.push(address) },
		addEventListener: (name, listener) => { (made.listeners[name] ||= []).push(listener); },
		setTimeout: (listener) => { made.timers.push(listener); },
	});
	Object.defineProperty(context, 'crossOriginIsolated', { configurable: true, get: () => isolated });
	vm.runInContext(SOURCE, context);
	/** the page's loading ends, and each timer that is waiting runs once */
	const settle = () => {
		for (const listener of made.listeners.DOMContentLoaded || []) listener();
		made.listeners.DOMContentLoaded = [];
		for (const listener of made.timers.splice(0)) listener();
	};
	return { context, made, Memory, document, button, settle };
}

test('a page without ?coi=0 is not touched', () => {
	for (const search of ['', '?map=bloodgulch', '?coi=1', '?coi=']) {
		const { context, Memory, document } = pageAt(search);
		assert.equal(context.crossOriginIsolated, false, search);
		assert.equal(context.WebAssembly.Memory, Memory, search);
		assert.equal(context.haloNoThreads, undefined, search);
		const script = document.createElement('script');
		script.src = 'halo.js';
		assert.equal(script.src, 'halo.js', search);
	}
});

test('?coi=0 makes the page say that it is isolated, so that the launcher goes on and does not reload', () => {
	const { context } = pageAt('?coi=0');
	assert.equal(context.crossOriginIsolated, true);
	assert.equal(context.haloNoThreads, true);
});

test('?coi=0 on a page that is isolated leaves what it says alone, and still takes the build with no threads', () => {
	const { context, document } = pageAt('?coi=0&play', { isolated: true });
	assert.equal(context.crossOriginIsolated, true);
	assert.equal(context.haloNoThreads, true);
	const script = document.createElement('script');
	script.src = 'halo.js';
	assert.equal(script.src, 'halo-st.js');
});

test('the launcher\'s question about a shared memory of the game\'s size is answered with a memory that is not shared', () => {
	const { context, made } = pageAt('?coi=0');
	const memory = new context.WebAssembly.Memory({ initial: 34816, maximum: 34816, shared: true });
	assert.equal(JSON.stringify(made.memories), JSON.stringify([{ initial: 34816, maximum: 34816, shared: false }]));
	assert.ok(memory instanceof context.WebAssembly.Memory);
	new context.WebAssembly.Memory({ initial: 1 });
	assert.equal(JSON.stringify(made.memories[1]), JSON.stringify({ initial: 1 }), 'a memory that was not asked to be shared is made as it was asked for');
});

test('the script that loads halo.js is made to load halo-st.js, and no other is changed', () => {
	const { document, made } = pageAt('?coi=0');
	const load = (name, address) => {
		const script = document.createElement(name);
		script.src = address;
		return script.src;
	};
	assert.equal(load('script', 'halo.js'), 'halo-st.js');
	assert.equal(load('script', './halo.js'), './halo-st.js');
	assert.equal(load('script', '/emupedia-game-halo1/halo.js?v=3'), '/emupedia-game-halo1/halo-st.js?v=3');
	assert.equal(load('SCRIPT', 'halo.js'), 'halo-st.js');
	assert.equal(load('script', 'app.js'), 'app.js');
	assert.equal(load('script', 'halo.json.js'), 'halo.json.js');
	assert.equal(load('script', 'xhalo.js'), 'xhalo.js');
	assert.equal(document.createElement('div').src, undefined);
	assert.equal(made.sources.length, 7);
});

test('?play is kept from app.js, and the button starts the game once boot.js is in and the launcher has enabled it, once', () => {
	const { context, made, button, settle } = pageAt('?coi=0&play&set=HALO_NO_VSYNC%3D1');
	assert.deepEqual(made.addresses, ['/emupedia-game-halo1/?coi=0&set=HALO_NO_VSYNC%3D1#play-panel']);
	settle();
	assert.equal(button.clicks, 0, 'boot.js is not in, and the button is disabled');
	button.disabled = false;
	settle();
	assert.equal(button.clicks, 0, 'the button is enabled, and boot.js is not in');
	context.haloBootReady = true;
	settle();
	assert.equal(button.clicks, 1);
	settle();
	assert.equal(button.clicks, 1, 'once');
});

test('a button that is not enabled yet is waited for, and the wait ends', () => {
	const { context, made, button, settle } = pageAt('?coi=0&play');
	context.haloBootReady = true;
	for (let step = 0; step < 1300; step++) settle();
	assert.equal(button.clicks, 0);
	assert.equal(made.timers.length, 0, 'the page stops asking after two minutes');
});

test('the address of a page without ?play, or without ?coi=0, is left as it is', () => {
	for (const search of ['?coi=0', '?coi=0&map=bloodgulch', '?play', '?coi=1&play']) {
		const { made, button, settle } = pageAt(search);
		assert.deepEqual(made.listeners, {}, search);
		settle();
		assert.deepEqual(made.addresses, [], search);
		assert.equal(button.clicks, 0, search);
	}
});
