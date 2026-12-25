// The game waits for the game bar.  boot.js puts EmuShell around the game at HaloP2P.attach, and is a module with many files; app.js starts the game of a link with ?play as soon as its own checks
// are done, which can be first: from the service worker's cache it is, every time, and the game then has OpenCE's own toolbar.  app.js asks for the game's script with its loadScript before it
// attaches anything, so that function waits here until the page's modules have run, which DOMContentLoaded follows.  A boot.js that could not load holds nothing up: DOMContentLoaded comes all
// the same, and the game starts as on OpenCE's own page.
//
// OpenCE's app.js is not changed: this classic script runs right after it (index.html), and app.js calls loadScript by its name, so it gets this one.
(function (global) {
	'use strict';
	var load = global.loadScript;
	if (typeof load !== 'function') return;
	var parsed = new Promise(function (resolve) {
		global.addEventListener('DOMContentLoaded', resolve);
	});
	global.loadScript = function () {
		var self = this, given = arguments;
		return parsed.then(function () {
			return load.apply(self, given);
		});
	};
}(globalThis));
