// The game's build with no threads starts with ?coi=0, and when the page cannot have threads, in a page that is not cross-origin isolated (wasm/web/coi-zero.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../web/coi-zero.js', import.meta.url), 'utf8');

/**
 * The page as the script reads it, and runs the script in it: a window with an address, a crossOriginIsolated that is `isolated` (a property of the window, which a page may not set), a WebAssembly.Memory
 * that records what it is asked for, and a document whose script elements have a src that records what it is given.
 */
function pageAt(search, { isolated = false, secure = true, worker = 'none', build = false, remembered = false, registers = 'ok' } = {}) {
	const made = { memories: [], sources: [], addresses: [], timers: [], listeners: {}, reloads: 0, stored: remembered ? { 'halo-no-threads': '1' } : {}, registrations: [] };
	// the service worker of the page: none (the browser has none), fresh (registered by nobody yet: the page is not served by it) or serving (it serves this page)
	const serviceWorker = worker === 'none' ? undefined : {
		controller: worker === 'serving' ? { state: 'activated' } : null,
		register: (...asked) => { made.registrations.push(asked); return registers === 'ok' ? Promise.resolve('registration') : Promise.reject(new Error('The operation is insecure.')); },
	};
	const button = { disabled: true, clicks: 0, click() { this.clicks++; } };
	class Memory {
		constructor(descriptor) { this.descriptor = descriptor; made.memories.push(descriptor); }
	}
	class HTMLScriptElement {}
	Object.defineProperty(HTMLScriptElement.prototype, 'src', { configurable: true, get() { return this.address; }, set(value) { this.address = value; made.sources.push(value); } });
	const document = {
		createElement(name) { return name === 'script' ? new HTMLScriptElement() : { name }; },
		getElementById: (id) => (id === 'play' ? button : null),
		querySelector: (selector) => (build && selector === 'meta[name="halo-no-threads"]' ? { content: 'halo-st.js' } : null),
	};
	const context = vm.createContext({
		URLSearchParams, document, HTMLScriptElement, WebAssembly: { Memory },
		location: { search, pathname: '/emupedia-game-halo1/', hash: '#play-panel', reload: () => { made.reloads++; } },
		isSecureContext: secure,
		navigator: { serviceWorker },
		sessionStorage: { getItem: (key) => made.stored[key] ?? null, setItem: (key, value) => { made.stored[key] = value; } },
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
	return { context, made, Memory, document, button, settle, serviceWorker };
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

// ---------- the fallback: a page that cannot have threads

/** the page asks for the script that loads halo.js, and says which it was given */
const loads = (page) => {
	const script = page.document.createElement('script');
	script.src = 'halo.js';
	return script.src;
};
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a page that its worker serves and does not isolate, in a site that has the build with no threads, runs it: nothing it can still try would give it threads', () => {
	const page = pageAt('', { worker: 'serving', build: true });
	assert.equal(page.context.haloNoThreads, true);
	assert.equal(page.context.haloNoThreadsReason, 'unavailable');
	assert.equal(page.context.crossOriginIsolated, true, 'the launcher goes on, and does not reload');
	assert.equal(loads(page), 'halo-st.js');
});

test('a page that is not a secure page, or whose browser has no service worker, cannot be isolated, and runs it at once', () => {
	for (const options of [{ secure: false, worker: 'fresh' }, { worker: 'none' }]) {
		const page = pageAt('?map=bloodgulch', { ...options, build: true });
		assert.equal(page.context.haloNoThreadsReason, 'unavailable', JSON.stringify(options));
		assert.equal(loads(page), 'halo-st.js', JSON.stringify(options));
	}
});

test('a page that may still be isolated by its reload keeps its threads: the first visit, which the worker is about to isolate', () => {
	const page = pageAt('', { worker: 'fresh', build: true });
	assert.equal(page.context.haloNoThreads, undefined);
	assert.equal(page.context.crossOriginIsolated, false, 'OpenCE\'s isolate() is left to do what it does');
	assert.equal(loads(page), 'halo.js');
});

test('a page that is isolated is not touched, whatever serves it', () => {
	for (const worker of ['none', 'fresh', 'serving']) {
		const page = pageAt('', { isolated: true, worker, build: true });
		assert.equal(page.context.haloNoThreads, undefined, worker);
		assert.equal(loads(page), 'halo.js', worker);
	}
});

test('a site that was packed without the build with no threads never falls back to it: only ?coi=0 asks for it', () => {
	const page = pageAt('', { worker: 'serving', build: false });
	assert.equal(page.context.haloNoThreads, undefined);
	assert.equal(loads(page), 'halo.js');
	assert.equal(pageAt('?coi=0', { worker: 'serving', build: false }).context.haloNoThreadsReason, 'asked');
});

test('?coi=1 keeps the threads: the page is as OpenCE wrote it, whether or not it can have them', () => {
	const page = pageAt('?coi=1', { worker: 'none', build: true });
	assert.equal(page.context.haloNoThreads, undefined);
	assert.equal(page.context.crossOriginIsolated, false);
	assert.equal(loads(page), 'halo.js');
	assert.equal(page.serviceWorker, undefined);
});

test('a worker that cannot be registered (a private window) is the page\'s last word: it loads once more, and then runs the build with no threads', async () => {
	const page = pageAt('', { worker: 'fresh', build: true, registers: 'refused' });
	assert.equal(page.context.haloNoThreads, undefined, 'not yet: the page has not asked the worker');
	await assert.rejects(page.serviceWorker.register('sw.js'), /insecure/, 'what app.js is told is as it was');
	await tick();
	assert.equal(page.made.reloads, 1);
	assert.equal(page.made.stored['halo-no-threads'], '1');
	const again = pageAt('', { worker: 'fresh', build: true, registers: 'refused', remembered: true });
	assert.equal(again.context.haloNoThreadsReason, 'unavailable');
	assert.equal(loads(again), 'halo-st.js');
});

test('a worker that is registered is told what OpenCE\'s page asked, answers what it answered, and does not make the page load again', async () => {
	const page = pageAt('', { worker: 'fresh', build: true });
	assert.equal(await page.serviceWorker.register('sw.js', { scope: './' }), 'registration');
	await tick();
	assert.equal(page.made.reloads, 0);
	assert.equal(JSON.stringify(page.made.registrations), JSON.stringify([['sw.js', { scope: './' }]]));
	assert.deepEqual(page.made.stored, {});
});
