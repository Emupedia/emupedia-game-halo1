// The engine's files are asked for by their hash.  A CDN in front of the site (Cloudflare) keeps a .js file for minutes after a deployment and not a .wasm, so that a visitor could get the last
// build's halo.js with this build's halo.wasm, which do not start together and say nothing.  When a game starts, version.json is asked for, and halo.js and the files that it loads (halo.wasm and
// halo.data, or halo-st's in a page with no threads) get the hash that it gives as their query: a CDN has no copy at such an address and asks the site, which takes no notice of the query.
// version.json is that of the build whose files the page is given: where sw.js serves the page, the build that it keeps, whose files it answers with whatever the query is; else the site's.  The
// hash at an address is then always of what is answered there.  It has to be: a browser keeps what it got at an address for a while, so that the kept build's halo.js, once asked for by the newest
// build's hash, would still be what runs after an update.  A version.json that cannot be had leaves the names as they are.
//
// A page with no threads asks sw.js for the game of the build that it keeps, which sw.js cannot give when the site has a newer build and this game was not played before: that page is told to update.
//
// OpenCE's app.js is not changed: this classic script runs after it (index.html, after game-after-bar.js), and app.js calls loadScript by its name, so it gets this one.  The game's options
// get a locateFile at HaloP2P.attach, which app.js hands them to before the game is made from them.
(function (global) {
	'use strict';
	var load = global.loadScript;
	var p2p = global.HaloP2P;
	if (typeof load !== 'function' || !p2p || typeof p2p.attach !== 'function') return;
	var TIMEOUT_MS = 8000;        // a network that does not answer must not hold the game back
	var hashes = {};
	var served;                   // the version of the build whose files the page is given

	// '?v=' and the start of the file's hash, or nothing for a file that has none
	function query(file) {
		return hashes[file] ? '?v=' + hashes[file].slice(0, 16) : '';
	}

	function stampOf(url) {
		var options = { cache: 'no-store' };
		if (global.AbortSignal && global.AbortSignal.timeout) options.signal = global.AbortSignal.timeout(TIMEOUT_MS);
		return global.fetch(url, options).then(function (response) {
			if (!response.ok) throw new Error(url + ': HTTP ' + response.status);
			return response.json();
		});
	}

	function readStamp() {
		return stampOf('version.json').then(function (stamp) {
			hashes = Object.assign({}, stamp.sha256, stamp.single);
			served = stamp.version;
		}).catch(function () {
			hashes = {};
			served = undefined;
		});
	}

	// throws the error of a game's script that did not load: its own, unless the build that sw.js keeps is not the site's newest
	function explained(error) {
		if (!global.haloNoThreads || !served) throw error;
		// (?latest: sw.js asks the network for it, not its cache)
		return stampOf('version.json?latest').then(function (latest) {
			if (!latest.version || latest.version === served) throw error;
			throw new Error('This build of the game is no longer on the site. Reload the page, press Update, then Play.');
		}, function () {
			throw error;
		});
	}

	global.loadScript = function (src) {
		if (src !== 'halo.js') return load.apply(this, arguments);
		var self = this;
		return readStamp().then(function () {
			// (in a page with no threads, coi-zero.js puts halo-st.js in halo.js's place and keeps the query)
			return load.call(self, src + query(global.haloNoThreads ? 'halo-st.js' : 'halo.js')).catch(explained);
		});
	};

	var attach = p2p.attach;
	p2p.attach = function (options) {
		options.locateFile = function (file, directory) {
			return (directory || '') + file + query(file);
		};
		return attach.apply(p2p, arguments);
	};
}(globalThis));
