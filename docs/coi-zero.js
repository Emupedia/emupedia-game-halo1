// The launcher starts the game's build that has no threads (halo-st.js; port/web/src/web_fibers.c) in two cases, and only these:
//
//   - the address has ?coi=0 (the page's owner asks for it: a game window of a desktop that is a page of its own, say);
//   - the page cannot have threads, which is found without trying anything the player would see: its threads need it to be cross-origin isolated, and it is isolated by OpenCE's service worker (sw.js),
//     which the page loads once more for (app.js's isolate()).  It cannot be when the page is not a secure page or has no service worker, when its worker has been registered and is not allowed
//     to (a private window of Firefox), and when the worker serves it and it still is not isolated: a page inside a page that is not isolated never is.  A page in that case first has its one
//     reload, as before, and then the build with no threads.  ?coi=1 keeps it from that: the page stays as OpenCE wrote it.
//
// A page that is isolated, or that may become so by its reload, runs the game with its threads, as OpenCE's own does; so does a site that was packed without the build with no threads (it has no
// <meta name="halo-no-threads">, which pack-web.mjs --st-site puts in index.html), where only ?coi=0 asks for it.
//
// OpenCE's app.js is not changed: this classic script runs before it (index.html) and gives it what it asks for.
//
//   - app.js's isolate() reloads the page once so that its service worker can isolate it, which a frame of a page that is not isolated never is; isolate() and the checks ask for
//     crossOriginIsolated, which says yes here, and memoryAvailable() asks for a shared memory, which the game does not need, so it is made one that is not shared;
//   - app.js loads halo.js, and the script that is asked for is halo-st.js (the build with threads is not fetched at all);
//   - ?play is kept from app.js and done here, after boot.js (see below).
//
// The page has window.haloNoThreads set, and window.haloNoThreadsReason ('asked' or 'unavailable'), for what else on the page should know.

(function (global) {
	'use strict';
	var params = new global.URLSearchParams(global.location.search);
	var asked = params.get('coi');
	var navigator = global.navigator;
	var worker = navigator && navigator.serviceWorker;
	var FAILED = 'halo-no-threads';

	function remembered() {
		try {
			return !!global.sessionStorage.getItem(FAILED);
		} catch (error) {
			return false;
		}
	}

	// whether the page is known not to be able to become isolated: nothing it can still try would do it
	function cannotBeIsolated() {
		if (!global.isSecureContext || !worker) return true;
		// (served by the worker, whose answers all say to isolate the page, and not isolated: the page above it is not)
		if (worker.controller) return true;
		return remembered();
	}

	var reason = null;
	if (asked === '0') {
		reason = 'asked';
	} else if (asked !== '1' && !global.crossOriginIsolated && global.document.querySelector('meta[name="halo-no-threads"]') && cannotBeIsolated()) {
		reason = 'unavailable';
	}

	if (!reason) {
		// a page that may still be isolated by its reload: when its worker cannot even be registered, the next load takes the build with no threads
		if (asked !== '1' && !global.crossOriginIsolated && worker && global.isSecureContext && global.document.querySelector('meta[name="halo-no-threads"]')) {
			var register = worker.register;
			worker.register = function () {
				return register.apply(worker, arguments).catch(function (error) {
					try {
						global.sessionStorage.setItem(FAILED, '1');
					} catch (ignored) {
						return Promise.reject(error);
					}
					global.location.reload();
					return Promise.reject(error);
				});
			};
		}
		return;
	}
	global.haloNoThreads = true;
	global.haloNoThreadsReason = reason;

	// a page that is isolated says so itself; one that is not is told to say so, for the launcher's checks and for isolate()
	if (!global.crossOriginIsolated) {
		Object.defineProperty(global, 'crossOriginIsolated', { configurable: true, get: function () { return true; } });
	}

	// (the memory of the game is the page's own, so the size it asks about is made without sharing it)
	var OriginalMemory = global.WebAssembly.Memory;
	global.WebAssembly.Memory = class Memory extends OriginalMemory {
		constructor(descriptor) {
			super(descriptor && descriptor.shared ? Object.assign({}, descriptor, { shared: false }) : descriptor);
		}
	};

	// ?play: app.js starts the game by itself as soon as its checks are done, which can be before boot.js (a module with many files to load, which puts the game bar around the game) has run, and
	// the game that starts first has OpenCE's own bar. A page that no service worker serves, as a frame is not, loses that race now and then. app.js is given an address without ?play, and the
	// button starts the game once boot.js says it is in (window.haloBootReady) and the launcher has enabled it.
	if (params.has('play')) {
		params.delete('play');
		var query = params.toString();
		global.history.replaceState(global.history.state, '', global.location.pathname + (query ? '?' + query : '') + global.location.hash);
		var waited = 0;
		var start = function () {
			var button = global.document.getElementById('play');
			if (global.haloBootReady && button && !button.disabled) {
				button.click();
			} else if ((waited += 100) < 120000) {
				global.setTimeout(start, 100);
			}
		};
		global.addEventListener('DOMContentLoaded', start);
	}

	// the script that loadScript('halo.js') makes is the one of the build with no threads
	var create = global.document.createElement.bind(global.document);
	global.document.createElement = function (name) {
		var element = create.apply(null, arguments);
		if (String(name).toLowerCase() === 'script') {
			var source = Object.getOwnPropertyDescriptor(global.HTMLScriptElement.prototype, 'src');
			Object.defineProperty(element, 'src', {
				configurable: true,
				get: function () { return source.get.call(this); },
				set: function (value) { source.set.call(this, String(value).replace(/(^|\/)halo\.js(\?.*)?$/, '$1halo-st.js$2')); },
			});
		}
		return element;
	};
}(globalThis));
