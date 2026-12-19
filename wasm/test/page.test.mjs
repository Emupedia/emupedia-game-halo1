// The page (wasm/web/index.html) against OpenCE's own index.html, whose app.js it runs.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { idsOf, missingIds } from '../pack/ids.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const opence = fs.readFileSync(path.join(repository, 'port', 'web', 'site', 'index.html'), 'utf8');
const page = fs.readFileSync(path.join(repository, 'wasm', 'web', 'index.html'), 'utf8');

// the <script> tags of a page, in order: { src, module, async }
const scripts = (html) => [...html.matchAll(/<script\b([^>]*)>/g)].map(([, attributes]) => ({
	src: /\bsrc="([^"]*)"/.exec(attributes)?.[1], module: /\btype="module"/.test(attributes), async: /\basync\b/.test(attributes),
}));

// the ids of the elements inside the element with the given id: a small walk over the tags, which knows the elements that have no end tag
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
function idsInside(html, id) {
	const found = [], stack = [];
	let depth = null;
	for (const [, closing, name, attributes] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
		const tag = name.toLowerCase();
		if (closing) {
			stack.pop();
			if (depth !== null && stack.length < depth) depth = null;
			continue;
		}
		const own = /(?<![\w-])id="([^"]*)"/.exec(attributes)?.[1];
		if (depth !== null && own) found.push(own);
		if (VOID.has(tag) || /\/\s*$/.test(attributes)) continue;
		stack.push(tag);
		if (depth === null && own === id) depth = stack.length;
	}
	return found;
}

test('the page has every id of OpenCE\'s index.html', () => {
	assert.deepEqual(missingIds(opence, page), []);
});

test('the page loads OpenCE\'s scripts in OpenCE\'s order, then boot.js as a module', () => {
	const theirs = scripts(opence).filter((script) => script.src && !/^https?:/.test(script.src)).map((script) => script.src);
	const ours = scripts(page);
	assert.deepEqual(ours.slice(0, -1).map((script) => script.src), theirs);
	assert.ok(ours.slice(0, -1).every((script) => !script.module));
	assert.deepEqual(ours.at(-1), { src: 'boot.js', module: true, async: false });
});

test('the favicon and the touch icon are Halo\'s own files of the page: an ICO with a 16 and a 32 pixel size, and a PNG', () => {
	const href = (rel) => new RegExp(`<link rel="${rel}" href="([^"]+)"`).exec(page)?.[1];
	const ico = fs.readFileSync(path.join(repository, 'wasm', 'web', href('icon')));
	assert.deepEqual([...ico.subarray(0, 4)], [0, 0, 1, 0], 'an ICO has type 1');
	const entries = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => ico[6 + 16 * index] || 256);
	assert.ok(entries.includes(16) && entries.includes(32), entries.join(' '));
	const png = fs.readFileSync(path.join(repository, 'wasm', 'web', href('apple-touch-icon')));
	assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
	assert.ok(png.readUInt32BE(16) >= 180 && png.readUInt32BE(20) >= 180, 'at least 180 pixels, the size iOS asks for');
});

test('the page loads nothing from another origin and has no analytics tag', () => {
	for (const [, tag] of page.matchAll(/<(?:script|link)\b[^>]*>/g).map((match) => [match[0], match[0]])) assert.doesNotMatch(tag, /(?:src|href)="(?:https?:)?\/\//, tag);
	assert.doesNotMatch(page, /nexus\.mrbruh\.com|umami|data-website-id/i);
});

test('#canvas, #touch, #starting, #invite and #toolbar are inside #game', () => {
	const inside = idsInside(page, 'game');
	for (const id of ['canvas', 'touch', 'starting', 'invite', 'toolbar']) assert.ok(inside.includes(id), id);
	assert.ok(idsOf(opence).has('game'));
});

test('the notice that the project is unofficial is kept', () => {
	assert.match(page.replace(/\s+/g, ' '), /not endorsed by or affiliated with/);
});

test('the page\'s own style sizes the canvas to the window, so that the game has a size with or without the shell', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.match(css, /(?:^|\n)#canvas\s*\{[^}]*\bwidth:\s*100%[^}]*\bheight:\s*100%/);
});

test('the Game data panel has the map download block and the Ready to play panel the row for what Play lacks, both hidden until map-download.js finds a manifest, with every id that module looks up', () => {
	const module = fs.readFileSync(path.join(repository, 'wasm', 'web', 'map-download.js'), 'utf8');
	const looked = [...module.matchAll(/\$\('(download-[a-z-]+)'\)/g)].map((match) => match[1]);
	assert.ok(looked.length >= 10, looked.join(' '));
	for (const id of looked) assert.ok(idsOf(page).has(id), `#${id}`);
	assert.match(page, /id="download-block"[^>]*\shidden/);
	assert.match(page, /id="download-needed"[^>]*\shidden/);
	assert.match(page, /id="download-progress"[^>]*\shidden/);
	assert.ok(idsInside(page, 'data-panel').includes('download-block'));
	assert.ok(idsInside(page, 'play-panel').includes('download-needed'));
	assert.ok(idsInside(page, 'download-block').includes('download-list'));
});

test('boot.js starts the map download beside the data guard, with the launcher\'s own refreshData and storage lock, and a failure there leaves the launcher as it is', () => {
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ domUi, mapDownload \} from '\.\/map-download\.js';/);
	assert.match(boot, /new Worker\('map-download-worker\.js', \{ type: 'module' \}\)/);
	assert.match(boot, /HaloMapStorage\.lock\(window\.HaloMapStorage\.GUARD\)/);
	assert.match(boot, /fetch\('maps\.json'/);
	assert.match(boot, /the map download could not be started/);
	for (const part of ['watch: (fn) => {', 'new MutationObserver(fn)', "getElementById('data-status')"]) assert.ok(boot.includes(part), part);
});

test('every rule of the page\'s style for the map download is under #launcher, so that nothing of it reaches the game bar', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rules = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((match) => match[1].trim()).filter((selector) => /download|\.map-(?:name|size|state)|\.group/.test(selector));
	assert.ok(rules.length >= 5, rules.join(' | '));
	for (const selector of rules) for (const part of selector.split(',')) assert.match(part.trim(), /^#launcher\b/, part);
});

test('the game has a strip for the progress of a map that it asked for: a status inside #game that is hidden until map-download-game.js has a line, and carried into the shell\'s frame', () => {
	assert.ok(idsInside(page, 'game').includes('map-progress'));
	const tag = /<div\b[^>]*\bid="map-progress"[^>]*>/.exec(page)?.[0];
	assert.ok(tag, '#map-progress');
	assert.match(tag, /role="status"/);
	assert.match(tag, /\shidden(?:\s|>|=)/);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	assert.match(css, /#map-progress\s*\{[^}]*pointer-events:\s*none/);
	const config = fs.readFileSync(path.join(repository, 'wasm', 'web', 'shell-config.js'), 'utf8');
	assert.match(config, /const LAYERS = \[[^\]]*'map-progress'/);
});

test('boot.js gives the game\'s module the handler for the maps that the game asks for, with a lock of its own, and a failure there leaves the game as it is', () => {
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ gameMapDownload \} from '\.\/map-download-game\.js';/);
	assert.match(boot, /\.haloMapDownload = \(name, report\) => /);
	assert.match(boot, /HaloMapStorage\.lock\('opence-map-download'\)/);
	assert.match(boot, /getElementById\('map-progress'\)/);
	assert.match(boot, /the maps that the game asks for could not be downloaded/);
	// (it is the module that HaloNet.attach is given, where the page keeps it for its other uses)
	assert.match(boot, /game = module;[\s\S]*haloMapDownload/);
});
