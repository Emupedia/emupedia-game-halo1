// ?coi=0: the launcher starts the game's build that has no threads (halo-st.js; port/web/src/web_fibers.c), which a page that is not cross-origin isolated can run: a page inside another page is
// not, and GitHub Pages cannot send the headers that would make it so.  OpenCE's app.js is not changed: this classic script runs before it (index.html) and gives it what it asks for.
//
//   - app.js's isolate() reloads the page once so that its service worker can isolate it, which a frame of a page that is not isolated never is; isolate() and the checks ask for
//     crossOriginIsolated, which says yes here, and memoryAvailable() asks for a shared memory, which the game does not need, so it is made one that is not shared;
//   - app.js loads halo.js, and the script that is asked for is halo-st.js (the build with threads is not fetched at all);
//   - ?play is kept from app.js and done here, after boot.js (see below).
//
// The page has window.haloNoThreads set, for what else on the page should know.  A page without ?coi=0 is not touched.

(function (global) {
	'use strict';
	var params = new global.URLSearchParams(global.location.search);
	if (params.get('coi') !== '0') return;
	global.haloNoThreads = true;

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
