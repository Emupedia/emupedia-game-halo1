// The engine's files are asked for by their hash.  A CDN in front of the site (Cloudflare) keeps a .js file for minutes after a deployment and not a .wasm, so that a visitor could get the last
// build's halo.js with this build's halo.wasm, which do not start together and say nothing.  When a game starts, version.json is asked for from the network, and halo.js and the files that it
// loads (halo.wasm and halo.data, or halo-st's in a page with no threads) get the hash that it gives as their query: a CDN has no copy at such an address and asks the site, which takes no
// notice of the query.  sw.js answers from its cache whatever the query is.  A version.json that cannot be had leaves the names as they are.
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

	// '?v=' and the start of the file's hash, or nothing for a file that has none
	function query(file) {
		return hashes[file] ? '?v=' + hashes[file].slice(0, 16) : '';
	}

	function readStamp() {
		var options = { cache: 'no-store' };
		if (global.AbortSignal && global.AbortSignal.timeout) options.signal = global.AbortSignal.timeout(TIMEOUT_MS);
		// (?latest: sw.js asks the network for it, not its cache)
		return global.fetch('version.json?latest', options).then(function (response) {
			if (!response.ok) throw new Error('version.json: HTTP ' + response.status);
			return response.json();
		}).then(function (stamp) {
			hashes = Object.assign({}, stamp.sha256, stamp.single);
		}).catch(function () {
			hashes = {};
		});
	}

	global.loadScript = function (src) {
		if (src !== 'halo.js') return load.apply(this, arguments);
		var self = this;
		return readStamp().then(function () {
			// (in a page with no threads, coi-zero.js puts halo-st.js in halo.js's place and keeps the query)
			return load.call(self, src + query(global.haloNoThreads ? 'halo-st.js' : 'halo.js'));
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
