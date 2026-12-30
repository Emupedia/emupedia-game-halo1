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

test('the page loads coi-zero.js, then OpenCE\'s scripts in OpenCE\'s order, game-after-bar.js and engine-files.js, then boot.js as a module', () => {
	const theirs = scripts(opence).filter((script) => script.src && !/^https?:/.test(script.src)).map((script) => script.src);
	const ours = scripts(page);
	// (the first runs before the others, which it gives what they ask for when the address has ?coi=0: wasm/web/coi-zero.js; the ones after them hold app.js's game back until boot.js is in, and ask for the engine's files by their hash)
	assert.deepEqual(ours.slice(0, -1).map((script) => script.src), ['coi-zero.js', ...theirs, 'game-after-bar.js', 'engine-files.js']);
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

test('boot.js starts the menu that follows the scroll, which has a screen for each of its links, and a failure there leaves the menu as it is', () => {
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ menuSpy \} from '\.\/menu-spy\.js';/);
	assert.match(boot, /try \{\s*menuSpy\(document\);\s*\} catch/);
	const menu = /<nav class="menu"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? '';
	const targets = [...menu.matchAll(/<a href="#([\w-]+)"/g)].map((match) => match[1]);
	assert.ok(targets.length >= 5, targets.join(' '));
	for (const id of targets) assert.ok(idsOf(page).has(id), `#${id}`);
	assert.match(menu, /class="menu-current"/);
});

test('the title of the page is the game\'s name, with nothing after it', () => {
	assert.match(page, /<title>Halo: Combat Evolved<\/title>/);
});

test('the menu has one Multiplayer item right after Play, for Play together and Servers, which are in one screen with their own ids and buttons', () => {
	const menu = /<nav class="menu"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? '';
	const items = [...menu.matchAll(/<a href="#([\w-]+)"[^>]*>([^<]*)<\/a>/g)].map((match) => [match[1], match[2]]);
	assert.deepEqual(items.map(([, label]) => label), ['Play', 'Multiplayer', 'Game data', 'Custom maps', 'Mods', 'About']);
	assert.equal(items[1][0], 'multiplayer-panel');
	assert.doesNotMatch(menu, /Play together|Servers|room-panel|servers-panel/);
	// (OpenCE's ids stay: its scripts and the pack look for them, in one screen now)
	const inside = idsInside(page, 'multiplayer-panel');
	for (const id of ['room-panel', 'room-title', 'room-status', 'room-create', 'room-copy', 'room-leave', 'servers-panel', 'servers-title', 'servers-status', 'servers-list', 'servers-refresh']) assert.ok(inside.includes(id), `#${id} is in the Multiplayer screen`);
	assert.ok(page.indexOf('id="play-panel"') < page.indexOf('id="multiplayer-panel"') && page.indexOf('id="multiplayer-panel"') < page.indexOf('id="data-panel"'), 'the screen is after Play and before Game data');
	assert.match(page, /<h2 id="multiplayer-title">Multiplayer<\/h2>/);
	assert.match(page, /<h3 id="servers-title">Servers<\/h3>/);
});

test('Create server is at the right end of the Servers title, with the buttons that OpenCE\'s script shows once a room is made, and Play here stays at the right of each server', () => {
	// (the row of the title: Servers at the left and, at the right, the one button that the page shows at a time: Create server, then the room's link and Leave)
	const head = /<div class="part-head" id="servers-head">([\s\S]*?)<\/div>\s*<\/div>\s*<p id="room-status"/.exec(page)?.[1] ?? '';
	assert.ok(head.indexOf('id="servers-title"') >= 0 && head.indexOf('id="servers-title"') < head.indexOf('id="room-create"'), 'the title comes first');
	assert.match(head, /<button id="room-create"[^>]*>Create server<\/button>/);
	assert.match(head, /<button id="room-copy"[^>]* hidden>/);
	assert.match(head, /<button id="room-leave"[^>]* hidden>/);
	// (Refresh list is at the right of them, in the title's row: not in a bar of its own under the list)
	assert.match(head, /<button id="servers-refresh"[^>]*>Refresh list<\/button>/);
	assert.ok(head.indexOf('id="room-create"') < head.indexOf('id="servers-refresh"') && head.indexOf('id="room-leave"') < head.indexOf('id="servers-refresh"'), 'after the room\'s buttons');
	assert.doesNotMatch(/<div class="part" id="servers-panel"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '', /class="button-bar"/, 'no bar of buttons under the list');
	const shown = page.replace(/<!--[\s\S]*?-->/g, '');
	assert.doesNotMatch(shown, /Play together|Create a room|Play here/, 'nothing that is shown is called by the old names');
	assert.match(shown, /Join server starts the game and joins the one you choose/);
	// (OpenCE's servers.js writes Play here on each button it makes, and it stays as OpenCE wrote it: servers-labels.js says Join server instead, as the list is drawn)
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ serverLabels \} from '\.\/servers-labels\.js';/);
	// (and the title of a button that cannot join a server of another network version says the versions: those of the build, which are in version.json, and the list says it again when they arrive)
	assert.match(boot, /try \{\s*labels = serverLabels\(document, undefined, \{ versions: networkVersions \}\);\s*\} catch/);
	assert.match(boot, /network_version_min/);
	assert.match(boot, /stamp = json;\s*labels\?\.update\(\);/);
	const inside = idsInside(page, 'servers-head');
	for (const id of ['servers-title', 'room-panel', 'room-title', 'room-create', 'room-copy', 'room-leave', 'servers-refresh']) assert.ok(inside.includes(id), `#${id} is in the title row`);
	assert.match(page, /<p id="room-status" class="help">[^<]*create a server/);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#:>*]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	assert.match(rule('#launcher .part-head'), /display:\s*flex[^;]*;[^}]*justify-content:\s*space-between/);
	assert.match(rule('#launcher .servers li'), /flex-wrap:\s*nowrap/, 'the button does not wrap under the words');
	assert.match(rule('#launcher .servers li > span'), /flex:\s*1 1 0/);
	assert.match(rule('#launcher .servers button'), /flex:\s*none[^;]*;[^}]*margin-left:\s*auto/);
});

test('Game data has the controls for a disc image or a folder of maps in a block of their own, which the page hides when the site offers the maps for download, and nothing it says is untrue then', () => {
	const shown = page.replace(/<!--[\s\S]*?-->/g, '');
	const inside = idsInside(page, 'import-block');
	for (const id of ['image-label', 'image-input', 'folder-label', 'folder-input']) assert.ok(inside.includes(id), `#${id} is in the block of the import (OpenCE's script looks for it)`);
	assert.ok(page.indexOf('id="import-block"') < page.indexOf('id="download-block"'));
	// (what is in the block is true where it is shown, a site that offers no maps; the words that stay beside the downloads are true beside them)
	assert.doesNotMatch(shown, /No disc image\?/);
	assert.match(shown, /<p class="help">The maps are downloaded one map at a time\./);
	assert.doesNotMatch(/<meta name="description"[^>]*>/.exec(page)?.[0] ?? '', /disc image/);
	const module = fs.readFileSync(path.join(repository, 'wasm', 'web', 'map-download.js'), 'utf8');
	assert.match(module, /reveal\(\) \{ \$\('download-block'\)\.hidden = false; \$\('import-block'\)\.hidden = true; \}/);
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ launcherWords \} from '\.\/launcher-words\.js';/);
	assert.match(boot, /try \{\s*launcherWords\(document\);\s*\} catch/);
	assert.match(boot, /remedy: \(\) => \(document\.getElementById\('download-block'\)\?\.hidden === false/);
});

test('a launcher that another page frames says that the game needs a tab of its own: the note and its link are in Ready to play, hidden until framed-page.js shows them', () => {
	assert.match(page, /<p id="frame-note" class="help note" hidden>[^<]*inside another page[^<]*<a id="frame-link" href="[^"]*" target="_blank" rel="noopener">[^<]*tab of its own[^<]*<\/a>[^<]*<\/p>/);
	assert.ok(idsInside(page, 'play-panel').includes('frame-note'), 'it is under the rows of Ready to play');
	assert.ok(page.indexOf('id="play-note"') < page.indexOf('id="frame-note"') && page.indexOf('id="frame-note"') < page.indexOf('id="download-needed"'), 'after the note of the launcher, before what Play needs');
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ framedPage \} from '\.\/framed-page\.js';/);
	assert.match(boot, /try \{\s*framedPage\(document\);\s*\} catch/);
	assert.ok(boot.indexOf('launcherWords(document)') < boot.indexOf('framedPage(document)'), 'its note comes after the launcher\'s words are put right: the one it rewrites is the one that they leave');
});

test('Settings and data is a part of the Game data screen, after the maps, with its ids and buttons, and has no item in the menu', () => {
	const menu = /<nav class="menu"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? '';
	assert.doesNotMatch(menu, /Settings and data|settings-panel/);
	assert.doesNotMatch(page, /<section[^>]*id="settings-panel"/, 'it is not a screen of its own');
	const inside = idsInside(page, 'data-panel');
	for (const id of ['download-block', 'settings-panel', 'settings-title', 'storage-status', 'persist', 'export-saves', 'download-log', 'delete-data']) assert.ok(inside.includes(id), `#${id} is in Game data`);
	assert.ok(idsInside(page, 'settings-panel').includes('delete-data'), 'its buttons are in its part');
	assert.ok(page.indexOf('id="download-block"') < page.indexOf('id="settings-panel"'), 'after the maps and their download');
	assert.ok(page.indexOf('id="settings-panel"') < page.indexOf('id="maps-panel"'), 'before the screen of the custom maps');
	assert.match(page, /<h3 id="settings-title">Settings and data<\/h3>/);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.match(css, /#launcher \.part\.later \{[^}]*border-top:/, 'a rule between it and what is above it');
});

test('This browser is a row of Ready to play with an arrow, which opens the browser\'s checks under it; it has no item in the menu, and the checks keep OpenCE\'s ids', () => {
	const menu = /<nav class="menu"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? '';
	assert.doesNotMatch(menu, /This browser|checks-panel/);
	assert.match(page, /<details class="fold" id="browser-fold">\s*<summary class="row" id="summary-browser"[^>]*>\s*<span class="row-label">This browser<\/span>\s*<span class="row-value" id="summary-browser-value">/);
	const inside = idsInside(page, 'browser-fold');
	for (const id of ['summary-browser', 'summary-browser-value', 'checks-panel', 'checks-title', 'checks', 'checks-note']) assert.ok(inside.includes(id), `#${id} is in the fold`);
	assert.ok(idsInside(page, 'play-panel').includes('browser-fold'), 'the fold is in Ready to play, with the other summary rows');
	assert.ok(page.indexOf('id="summary-browser"') < page.indexOf('id="summary-data"'), 'above Game data');
	assert.match(page, /<ul id="checks" class="checks"><\/ul>/);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.match(css, /#launcher \.fold > summary::after(?:, #launcher a\.row::after)?\s*\{[^}]*rotate\(45deg\)/, 'a right arrow at the end of the row');
	assert.match(css, /#launcher \.fold\[open\] > summary::after\s*\{[^}]*rotate\(135deg\)/, 'and a down arrow while it is open');
	// (the row's padding is uneven, to put its words in the middle, so the arrow is raised by the same 0.11em; and a chevron that points down has its two strokes below the middle of its square, so it is raised
	// by their distance from it, 2.83px for a square of 8: the arrow is in the middle of the row in both places)
	assert.match(css, /#launcher \.fold > summary::after(?:, #launcher a\.row::after)?\s*\{[^}]*position:\s*relative;[^}]*top:\s*-0\.11em/);
	assert.match(css, /#launcher \.fold\[open\] > summary::after\s*\{[^}]*transform:\s*translateY\(-2\.83px\) rotate\(135deg\)/);
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ browserFold \} from '\.\/browser-fold\.js';/);
	assert.match(boot, /try \{\s*browserFold\(document\);\s*\} catch/);
});

test('the launcher has no long explainers: not under the menu, and not in About', () => {
	const shown = page.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
	assert.doesNotMatch(shown, /crouch is C|Ctrl would close the tab/, 'the note under the menu about the keyboard');
	assert.doesNotMatch(shown, /inside Emupedia's EmuShell|as OpenCE made it/, 'the paragraph of About about EmuShell');
	// (what stays: the menu's one note, the link to Discord, and the notice that the project is not affiliated with Microsoft or Bungie)
	assert.equal((shown.match(/class="menu-note"/g) ?? []).length, 1);
	assert.match(shown, /<p class="menu-note"><a href="https:\/\/discord\.gg\/[^"]+" rel="noopener">(?:<svg\b[\s\S]*?<\/svg>)?Join us on Discord<\/a><\/p>/);
	assert.match(shown, /not affiliated with Microsoft or Bungie/);
});

test('the link to Discord is right under About, the last item of the menu: nothing between them, and the menu\'s own gap is taken off the note\'s, so that 4 px are left', () => {
	const shown = page.replace(/<!--[\s\S]*?-->/g, '');
	assert.match(shown, /<a href="#about-panel"[^>]*>About<\/a>\s*<p class="menu-note">/, 'the note follows the About item at once, in the menu\'s own list');
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.match(css, /#launcher \.menu-note \{ margin: calc\(4px - var\(--menu-gap\)\) 22px 0;/, 'a flex list puts its gap before the note: the margin is what is left of 4 px');
	assert.doesNotMatch(css, /#launcher \.menu-note \{[^}]*margin:\s*1[0-9]px/, 'no margin of its own on top of the gap, which put it a whole item away');
});

test('the link to Discord under the menu has the Discord icon before its words: 18 px, in the colour of the link, and hidden from a screen reader (the words are its name)', () => {
	const link = /<p class="menu-note"><a href="https:\/\/discord\.gg\/[^"]+"[^>]*>([\s\S]*?)<\/a><\/p>/.exec(page)?.[1] ?? '';
	const svg = /^<svg\b([^>]*)>([\s\S]*?)<\/svg>Join us on Discord$/.exec(link.trim());
	assert.ok(svg, `the link is the icon and its words: ${link.slice(0, 80)}`);
	assert.match(svg[1], /width="18"/);
	assert.match(svg[1], /height="18"/);
	assert.match(svg[1], /viewBox="0 0 24 24"/);
	assert.match(svg[1], /fill="currentColor"/);
	assert.match(svg[1], /aria-hidden="true"/);
	assert.match(svg[2], /<path d="M19\.54 5\.34A16\.3 16\.3 0 0 0 15\.44 4/);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.match(css, /#launcher \.menu-note a \{[^}]*display:\s*inline-flex[^}]*align-items:\s*center[^}]*gap:/, 'the icon is beside the words, in their middle');
	assert.match(css, /#launcher \.menu-note svg \{[^}]*flex:\s*none/, 'and keeps its size');
});

test('every button of the page has an icon before its words, drawn by the style so that the words can change under it, in the colour of the words', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	// the icon of each button, by its id (or the selector of the ones that the page's scripts make: a server's button, the Delete of a map, the Remove of a mod)
	const icons = {
		'#launcher #play': 'play', '#launcher #download-play-stop': 'stop', '#launcher #download-stop': 'stop', '#launcher #download-needed-start': 'download', '#launcher #download-start': 'download',
		'#launcher #room-create': 'server', '#launcher #room-copy': 'link', '#launcher #room-leave': 'leave', '#launcher #servers-refresh': 'refresh', '#launcher .servers button': 'join',
		'#launcher #image-label': 'disc', '#launcher #folder-label': 'folder', '#launcher #persist': 'save', '#launcher #export-saves': 'upload', '#launcher #download-log': 'download', '#launcher #delete-data': 'trash',
		'#launcher #ce-files-label': 'file', '#launcher #ce-folder-label': 'folder', '#launcher #mcc-folder-label': 'layers', '#launcher #map-import-cancel': 'close', '#launcher #mod-label': 'folder',
		'#launcher .downloads button': 'trash', '#launcher .mods button': 'trash',
		'.invite #invite-copy': 'copy', '.invite #invite-close': 'close', '#map-progress #map-progress-cancel': 'close', '.toolbar #fullscreen': 'expand', '.toolbar #leave': 'power', '.toolbar #discord': 'discord',
		'.sheet #fatal-log-download': 'download', '.sheet #fatal-reload': 'refresh', '.banner #update-button': 'download',
	};
	// (all the rules of a selector, as a button that a script makes has its look from several)
	const marks = (selector) => [...css.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/[.#>*[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g'))].map((found) => found[1]).join(' ');
	for (const [selector, name] of Object.entries(icons)) {
		const declared = marks(selector);
		assert.match(declared, /--ic:\s*""/, `${selector} has an icon`);
		assert.ok(declared.includes(`--icon: var(--i-${name})`), `${selector} has the ${name} icon: ${declared}`);
		assert.ok(declared.includes(`--icon-w: var(--i-${name}-w)`), `${selector} has the width of the ${name} icon`);
	}
	// (each drawing is cropped across to its own width, so that the drawing and the words are centred as they are seen: a play triangle has blank room on its left that a square box would keep, and
	// the icon's width is a length of the same scale as its height, in em, kept with it)
	for (const name of new Set(Object.values(icons))) {
		const width = new RegExp(`--i-${name}-w:\\s*(\\d+(?:\\.\\d+)?)em;`).exec(css);
		assert.ok(width, `the ${name} icon has its width`);
		assert.ok(Number(width[1]) > 0.3 && Number(width[1]) <= 1.2, `the width of the ${name} icon is ${width[1]}em`);
		const box = new RegExp(`--i-${name}:\\s*url\\("data:image/svg\\+xml,([^"]*)"`).exec(css)?.[1] ?? '';
		assert.match(decodeURIComponent(box), /viewBox='-?[\d.]+ 0 [\d.]+ 24'/, `the ${name} icon is cropped across and whole down`);
	}
	assert.match(/#launcher button::before[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '', /width:\s*var\(--icon-w, 1\.2em\)/);
	// (each icon is defined once, as a mask in the shape of a drawing that is as plain as the shell's: strokes of the colour of the words)
	for (const name of new Set(Object.values(icons))) assert.equal([...css.matchAll(new RegExp(`--i-${name}:\\s*url\\("data:image/svg\\+xml,`, 'g'))].length, 1, `the ${name} icon is defined once`);
	// the pseudo-element of every button is drawn only when the button has an icon, as a box of the colour of the words with the drawing as its mask
	const base = /#launcher button::before[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '';
	assert.match(base, /content:\s*var\(--ic\)/);
	assert.match(base, /background:\s*currentColor/);
	assert.match(base, /mask:\s*var\(--icon\) center \/ contain no-repeat/);
	assert.match(base, /flex:\s*none/);
	assert.doesNotMatch(css, /--ic:\s*""[^}]*--ic:/, 'one declaration each');
});

test('what needs a word of explanation has a title, which the page\'s own tooltips show: every button, the menu\'s items, the rows of Ready to play and of About, and the links', () => {
	const tagOf = (id) => new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`).exec(page)?.[0] ?? '';
	const titleOf = (tag) => /\btitle="([^"]*)"/.exec(tag)?.[1] ?? '';
	const ids = ['summary-browser', 'summary-data', 'summary-mods', 'play', 'download-play-stop', 'download-needed-start', 'room-create', 'room-copy', 'room-leave', 'servers-refresh', 'data-status', 'download-start',
		'download-stop', 'storage-status', 'persist', 'export-saves', 'download-log', 'delete-data', 'ce-files-label', 'ce-folder-label', 'mcc-folder-label', 'map-import-cancel', 'mod-label'];
	for (const id of ids) {
		const title = titleOf(tagOf(id));
		assert.ok(title.length >= 20 && title.length <= 150, `#${id} has a title of a sentence or two: ${JSON.stringify(title)}`);
		assert.match(title, /[.]$/, `#${id}: a title is a sentence`);
	}
	const menu = /<nav class="menu"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? '';
	for (const [, tag] of menu.matchAll(/(<a href="#[^>]*>)(?:Play|Multiplayer|Game data|Custom maps|Mods|About)<\/a>/g)) assert.ok(titleOf(tag).length >= 20, `a menu item has a title: ${tag}`);
	for (const row of ['Version', 'Commit', 'Network version']) assert.match(page, new RegExp(`<div class="row" title="[^"]{20,}"><dt class="row-label">${row}</dt>`), `the ${row} row has a title`);
	for (const link of ['discord.gg/emupedia', 'emupedia-game-halo1"', 'licenses.txt']) assert.match(page, new RegExp(`<a href="[^"]*${link}[^>]*title="[^"]{10,}"`), `the link to ${link} has a title`);
	// (what a script makes: the Delete of a map is made by map-download.js, which gives it one; a server's button has OpenCE's own, and the Remove of a mod has none)
	assert.match(fs.readFileSync(path.join(repository, 'wasm', 'web', 'map-download.js'), 'utf8'), /className: 'danger delete', textContent: 'Delete', title: 'Delete this map from this browser\. It can be downloaded again\.'/);
	// (a title is plain words: no markup, and no quote that would end it)
	for (const [, title] of page.matchAll(/\btitle="([^"]*)"/g)) assert.doesNotMatch(title, /[<>]/, title);
});

test('About has no link to EmuShell, and the links that stay are the Discord, the source and the licences', () => {
	const bar = /<div class="button-bar links">([\s\S]*?)<\/div>/.exec(page)?.[1] ?? '';
	assert.deepEqual([...bar.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((match) => match[1]), ['Discord', 'Source', 'Licences']);
	assert.doesNotMatch(page, /emupedia-shell/);
});

test('the rows Game data and Mods of Ready to play are links to their screens, with the arrow that This browser has, as the page\'s own jump: the page\'s ids and classes stay', () => {
	assert.match(page, /<a class="row" id="summary-data" href="#data-panel" title="[^"]{20,}">\s*<span class="row-label">Game data<\/span>\s*<span class="row-value" id="summary-data-value">/);
	assert.match(page, /<a class="row" id="summary-mods" href="#mods-panel" title="[^"]{20,}">\s*<span class="row-label">Mods<\/span>\s*<span class="row-value" id="summary-mods-value">/);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	assert.match(css, /#launcher \.fold > summary, #launcher a\.row \{[^}]*cursor:\s*pointer/, 'a row that is a link is pressed like the one that opens the checks');
	assert.match(css, /#launcher a\.row \{[^}]*color:\s*inherit[^}]*text-decoration:\s*none|#launcher a\.row \{[^}]*text-decoration:\s*none[^}]*color:\s*inherit/, 'and is not drawn as a link');
	assert.match(css, /#launcher \.fold > summary::after, #launcher a\.row::after \{[^}]*rotate\(45deg\)/, 'with the arrow at its end');
	assert.match(css, /#launcher \.fold > summary \.row-value, #launcher a\.row \.row-value \{[^}]*margin-left:\s*auto/);
});

test('the page has tooltips of its own in the theme, for what has a title, and boot.js starts them; a disabled button with a title lets the pointer through to what is under it', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#:>*[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	// (the shell's own tooltips are spans of the class tip: the page's own are another class, so that its rule never reaches them)
	assert.doesNotMatch(css, /(?:^|\n)\.tip\b/, 'no rule for the shell\'s class');
	const tip = rule('.page-tip');
	assert.match(tip, /position:\s*fixed/);
	assert.match(tip, /border:\s*var\(--edge-width\) solid var\(--edge\)/);
	assert.match(tip, /border-radius:\s*10px/);
	assert.match(tip, /background:\s*rgba\(0, 14, 35/);
	assert.match(tip, /font:\s*750 14px\/1\.45 var\(--label-font\)/);
	assert.match(tip, /pointer-events:\s*none/);
	assert.doesNotMatch(tip, /box-shadow:[^;]*(?:rgba\(\s*(?:5\d|3\d|34)|#36afff|#2299ff)/, 'a neutral shadow, not a glow');
	assert.match(rule('#launcher button:disabled[title]'), /pointer-events:\s*none/);
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ tooltips \} from '\.\/tooltips\.js';/);
	assert.match(boot, /try \{\s*tooltips\(document\);\s*\} catch/);
});

test('the links of the launcher are in the theme\'s blues, visited or not, and not in the browser\'s lavender', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const where = '#launcher \\.button-bar\\.links a, #launcher \\.menu-note a, #launcher \\.help a, #launcher \\.note a';
	const rule = (state) => new RegExp(`(?:^|\\n)${where.replace(/, /g, `${state}, `)}${state}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	assert.match(rule(''), /color:\s*var\(--edge-bright\)/, 'the bright blue');
	assert.match(rule(':visited'), /color:\s*var\(--soft\)/, 'a paler blue once visited, not a purple');
	assert.match(rule(':hover'), /color:\s*var\(--text\)/);
	assert.ok(css.indexOf(`:visited, #launcher .menu-note a:visited`) < css.indexOf(`:hover, #launcher .menu-note a:hover`), 'hover comes after visited, so that it wins');
	assert.doesNotMatch(css, /#9e9eff|rgb\(158,\s*158,\s*255\)|purple|violet/i);
	// (the menu's items are its own: they are links too, in the label blue, and are not changed here)
	assert.doesNotMatch(css, /#launcher a(?:\s*[{,]|:)/, 'no rule for every link, which would take the menu\'s from it (a row that is a link, a.row, has its own)');
});

test('a screen is outlined as the game\'s panel is: a line of the edge colour all round, rounded at every corner, the left ones no rounder than the edge above (or below) the chosen item is long', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#>*:[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	assert.match(rule('#launcher'), /--screen-radius:\s*18px/);
	const screen = rule('#launcher .screen');
	assert.match(screen, /position:\s*relative/);
	assert.match(screen, /border:\s*var\(--edge-width\) solid var\(--edge\)/, 'a plain border, which the browser draws rounded at every corner, with the same width and colour all round');
	assert.match(screen, /border-radius:\s*var\(--round-top\) var\(--screen-radius\) var\(--screen-radius\) var\(--round-bottom\)/, 'rounded at every corner');
	// (a left corner is no rounder than the edge above (or below) the item is long: menu-spy.js says how far the item is from the ends of the screen, --clear-top and --clear-bottom; with no item all four are the radius)
	assert.match(screen, /--round-top:\s*min\(var\(--screen-radius\), max\(0px, var\(--clear-top, var\(--screen-radius\)\)\)\)/);
	assert.match(screen, /--round-bottom:\s*min\(var\(--screen-radius\), max\(0px, var\(--clear-bottom, var\(--screen-radius\)\)\)\)/);
	assert.doesNotMatch(css, /#launcher \.screen::before/, 'no ring, mask or gradient on the screen: the chosen item draws its own connection');
	assert.doesNotMatch(css, /--gap-top|--gap-bottom/, 'and nothing says where the opening is in the window');
	assert.doesNotMatch(css, /\.button-bar:last-child[^{]*\{[^}]*border-bottom-right-radius/, 'a band of buttons has no fill of its own that would need the corner');
});

test('a screen is as tall as its own item needs, where the menu is beside the screens: a screen that a link takes to the top of the menu would otherwise end above the bottom of its item, and the item that is chosen would be that of the screen after it', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const wide = /@media \(min-width: 939px\) \{([^@]*)\}/.exec(css)?.[1] ?? '';
	assert.match(wide, /#launcher \.screens > \.screen \{ min-height: var\(--item-reach, 0px\); \}/, 'the screens that are beside their items (the last has its box, which makes room for it below)');
	assert.doesNotMatch(css.replace(wide, ''), /--item-reach/, 'and not where the menu is above the screens');
	const module = fs.readFileSync(path.join(repository, 'wasm', 'web', 'menu-spy.js'), 'utf8');
	assert.match(module, /'--item-reach'/, 'menu-spy.js says how far each item reaches');
});

test('the chosen item draws its own connection to the edge of its screen: a bar in its own box, between its top and bottom lines, over the edge, in the colour that the screen is there (the page behind it, with the fill of the screen on it), so that it is where the lines of the item are at every pixel ratio and as the page scrolls', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const wide = /@media \(min-width: 939px\) \{([^@]*)\}/.exec(css)?.[1] ?? '';
	const bar = /#launcher \.menu > a\.menu-current::after \{([^}]*)\}/.exec(wide)?.[1] ?? '';
	assert.ok(bar, 'a bar, where the menu is beside the screens (a menu above them has no edge to join)');
	assert.doesNotMatch(css.replace(wide, ''), /a\.menu-current::after/);
	assert.match(bar, /content:\s*""/);
	assert.match(bar, /position:\s*absolute/);
	assert.match(bar, /top:\s*0;/, 'under the top line of the item: the padding box of the item is between its lines');
	assert.match(bar, /bottom:\s*0;/);
	// (over the edge of the screen, which is the width of the line, and a pixel more on each side, in the item and in the screen, where it is their own colour, so that no pixel of the edge is left at the sides of it)
	assert.match(bar, /right:\s*calc\(-1 \* \(var\(--edge-width\) \+ 1px\)\)/);
	assert.match(bar, /width:\s*calc\(var\(--edge-width\) \+ 2px\)/);
	assert.match(bar, /pointer-events:\s*none/);
	assert.match(bar, /background-attachment:\s*fixed/);
	assert.match(/#launcher \.menu > a \{([^}]*)\}/.exec(css)?.[1] ?? '', /position:\s*relative/, 'the bar is in the box of the item');
	assert.match(wide, /#launcher \.menu \{[^}]*z-index:\s*1/, 'over the screens, which come after it');
	// (the stops of the page's own gradient, #launcher::before, each with the screen's fill on it: the same colours at the same lengths)
	const stops = (text, pattern) => [...text.matchAll(pattern)].map((found) => found.slice(1).join(' '));
	const page = stops(/#launcher::before \{([^}]*)\}/.exec(css)?.[1] ?? '', /(#[0-9a-f]{6}|var\(--ground\)) ((?:calc\()?var\(--masthead-h\)(?: \+ \d+px\))?)/g);
	const mixed = stops(bar, /color-mix\(in srgb, var\(--panel-tint\) 55%, (#[0-9a-f]{6}|var\(--ground\))\) ((?:calc\()?var\(--masthead-h\)(?: \+ \d+px\))?)/g);
	assert.equal(page.length, 4);
	assert.deepEqual(mixed, page);
	assert.match(css, /--panel-tint:\s*#000a18;/, 'the screen\'s fill without its alpha: rgb(0, 10, 24)');
});

test('a screen and the chosen item of the menu are one shape: the same fill, and the same colour of line on every edge, so that there is no seam where they join', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#>*:[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	assert.equal([...css.matchAll(/--panel-fill:\s*rgba\(0, 10, 24, 0\.55\);/g)].length, 1, 'the fill is kept once');
	const screen = rule('#launcher .screen');
	assert.match(screen, /background:\s*var\(--panel-fill\)/);
	assert.match(screen, /border:\s*var\(--edge-width\) solid var\(--edge\)/, 'the same line as the item\'s, all round');
	const chosen = /#launcher \.menu > a\.menu-current \{([^}]*)\}/.exec(css)?.[1] ?? '';
	assert.match(chosen, /border-color:\s*var\(--edge\)/);
	assert.match(chosen, /background:\s*var\(--panel-fill\)/);
	// (an item that the pointer is on, or that has the keyboard, is not the chosen one and does not look joined to a screen: no border, no fill at all; its words are white, and it has an outline for the keyboard)
	const hover = /#launcher \.menu > a:hover \{([^}]*)\}/.exec(css)?.[1] ?? '';
	assert.match(hover, /color:\s*var\(--text\)/);
	assert.doesNotMatch(hover, /background/, 'the white words are enough');
	assert.doesNotMatch(hover, /border-color|--panel-fill|--edge\b/, 'no border, and not the screen\'s fill');
	const focus = /#launcher \.menu > a:focus-visible \{([^}]*)\}/.exec(css)?.[1] ?? '';
	assert.match(focus, /outline:\s*var\(--edge-width\) solid var\(--edge-bright\)/);
	assert.doesNotMatch(focus, /border-color|--panel-fill/);
	assert.doesNotMatch(css, /#launcher \.menu > a:hover, #launcher \.menu > a:focus-visible, #launcher \.menu > a\.menu-current/, 'the three states are not one rule');
	// (the lines that meet the edges of a screen are the same colour: the band of buttons at its end, and the masthead above it; the band has no fill of its own: it is the screen's, like the rest of it)
	assert.match(rule('#launcher .button-bar'), /border-top:\s*var\(--edge-width\) solid var\(--edge\)/);
	assert.doesNotMatch(rule('#launcher .button-bar'), /background/);
	assert.match(rule('#launcher .masthead'), /border-bottom:\s*var\(--edge-width\) solid var\(--edge\)/);
});

test('the lines of the launcher are as thick as the border of the chosen item of its menu: one width, kept once, used by every rule that draws a line or a border', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
	assert.equal([...bare.matchAll(/--edge-width:\s*2px;/g)].length, 1, 'the width is kept once, as the chosen item of the menu has it');
	assert.match(/#launcher \.menu > a \{([^}]*)\}/.exec(bare)?.[1] ?? '', /border:\s*var\(--edge-width\) solid transparent/, 'the menu\'s items');
	// (the lines that were 1 px: the masthead's, the screens', the parts', the button bars' and the sheets', and the borders of 2 px of the rest, which are the same width)
	for (const selector of ['#launcher .masthead', '#launcher .screen', '#launcher .part.later', '#launcher .button-bar', '.sheet h2', '.sheet .actions']) {
		const declared = new RegExp(`(?:^|\\n)${selector.replace(/[.#>*:[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(bare)?.[1] ?? '';
		assert.match(declared, /border(?:-top|-bottom)?: var\(--edge-width\) solid/, `${selector} draws its line with the width`);
	}
	assert.doesNotMatch(bare, /border[a-z-]*:\s*1px solid/, 'no border of 1 px is left');
	const literal = [...bare.matchAll(/(?:^|\n)([^{}\n]+)\{[^}]*\bborder:\s*2px solid/g)].map((found) => found[1].trim()).filter((selector) => !/\.touch/.test(selector));
	assert.deepEqual(literal, [], 'a border of 2 px that is written as a length, not as the width');
});

test('the menu of the launcher touches the content beside it, with no gap between them: its chosen item is open at the right, into the screen; where they wrap, one above the other, there is a gap between them as before', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.match(css, /#launcher \.layout \{[^}]*\bgap:\s*40px 0;/, 'no space between the columns, 40 px between the rows when they wrap');
	assert.match(css, /@media \(max-width: 938px\) \{[\s\S]*?#launcher \.layout \{ display: block; padding: 0 16px 48px; \}/, 'and where the menu is a list that opens over the screens (938 px and less), the layout is a block, with no gap to keep');
	assert.doesNotMatch(css, /#launcher \.layout \{[^}]*\bgap:\s*(?:40|24)px;/, 'no gap of one length, which is the columns\' too');
});

test('the masthead stays at the top of the window and the background stays where it is as the launcher scrolls, and the screens and the menu keep clear of the masthead', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#:]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	assert.match(rule('#launcher .masthead'), /position:\s*sticky[^;]*;[^}]*top:\s*0\b/);
	assert.match(rule('#launcher::before'), /position:\s*fixed/);
	assert.match(rule('#launcher::before'), /linear-gradient/);
	// (the colours and the lengths of the stage's own gradient in OpenCE's page, which begins under the masthead and has lost nothing of its blue by the first screenful: the fixed one is the same at the top of the window)
	assert.match(rule('#launcher::before'), /linear-gradient\(180deg, #072852 var\(--masthead-h\), #062247 calc\(var\(--masthead-h\) \+ 320px\), #031122 calc\(var\(--masthead-h\) \+ 960px\), var\(--ground\) calc\(var\(--masthead-h\) \+ 1500px\)\)/);
	assert.doesNotMatch(rule('#launcher .stage'), /gradient/, 'a gradient on the stage would scroll with the page');
	// (a screen that a link has taken to the top stops level with the top of the menu, as the game's panel is level with its first item)
	assert.match(rule('#launcher .screen'), /scroll-margin-top:\s*calc\(var\(--masthead-h\) \+ var\(--layout-top\)\)/);
	assert.match(css, /#launcher \.menu \{ position: sticky; top: calc\(var\(--masthead-h\)/);
	// (the menu sticks where it already is: under the masthead by the layout's own top padding, so it never moves before it sticks)
	assert.match(css, /#launcher \.menu \{ position: sticky; top: calc\(var\(--masthead-h\) \+ var\(--layout-top\)\); z-index: 1; \}/);
	assert.match(rule('#launcher .layout'), /padding:\s*var\(--layout-top\) 32px var\(--layout-bottom\)/);
	assert.match(rule('#launcher'), /--layout-top:\s*40px/);
	assert.match(rule('#launcher'), /--layout-bottom:\s*64px/);
	assert.match(rule('#launcher'), /--masthead-h:\s*\d+px/, 'a height for it until the page has measured the masthead');
});

test('the items of the menu are a whole number of pixels tall, so that they and the lines that they draw are on the same device pixels wherever they are, and their words are in the middle of them', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const item = /#launcher \.menu > a \{([^}]*)\}/.exec(css)?.[1] ?? '';
	// (the height is the line, 28, and the padding, 24, and the two lines of the border, 4: 56, which with the gap of 6 between the items is 62, and every item is on the same fraction of a pixel)
	assert.match(item, /font:\s*900 22px\/28px /);
	const padding = /padding:\s*([\d.]+)px 22px ([\d.]+)px;/.exec(item);
	assert.ok(padding, 'a padding in pixels');
	assert.equal(Number(padding[1]) + Number(padding[2]), 24, 'the padding adds up to a whole 24');
	// (the words are drawn on whole pixels, and the padding that is above them puts the middle of their capitals within half a pixel of the middle of the item, a little below it: measured on the real engine at 1, 2 and 4 device pixels to the pixel)
	assert.equal(padding[1], '14.5');
	assert.doesNotMatch(item, /0\.11em/, 'the lengths do not depend on the size of the words');
});

test('every length that places the menu and its screens is a whole number of pixels and a multiple of 4, so that the lines of the menu and of the screens are on whole device pixels at every pixel ratio that is a multiple of a quarter (1.25, 1.5, 1.75, 2, 3, 4), and the opening of the edge meets them', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#>*:[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	const multipleOf4 = (text) => Number(text) % 4 === 0;
	assert.ok(multipleOf4(/--menu-gap:\s*(\d+)px/.exec(rule('#launcher'))?.[1]), 'the gap between the items and the screens');
	assert.ok(multipleOf4(/--layout-top:\s*(\d+)px/.exec(rule('#launcher'))?.[1]), 'the top of the layout, under the masthead');
	assert.ok(multipleOf4(/--masthead-h:\s*(\d+)px/.exec(rule('#launcher'))?.[1]), 'the height of the masthead until the page has measured it');
	// (the masthead is as tall as its words and its padding make it: 88 of title and line under it, 29 and 25 of padding, 2 of line: 144)
	const inner = /padding:\s*(\d+)px 32px (\d+)px/.exec(rule('#launcher .masthead-inner'));
	assert.equal(Number(inner[1]) + Number(inner[2]) + 88 + 2, Number(/--masthead-h:\s*(\d+)px/.exec(rule('#launcher'))[1]), 'the masthead is the height that is said');
	const item = rule('#launcher .menu > a');
	const line = Number(/font:\s*900 22px\/(\d+)px /.exec(item)?.[1]), padding = /padding:\s*([\d.]+)px 22px ([\d.]+)px;/.exec(item);
	assert.ok(multipleOf4(line + Number(padding[1]) + Number(padding[2]) + 4), 'an item: its line, its padding and the two lines of its border');
});

test('the first screen starts with the corner that its item has before menu-spy.js has run: Play is the chosen item and is level with the top of its screen, so that corner is square from the first frame', () => {
	assert.match(page, /<a href="#play-panel" class="menu-current"/, 'Play is the chosen item in the markup');
	assert.match(page, /<section class="screen" id="play-panel"[^>]*\sstyle="--clear-top: 0px"/, 'and its screen says it is level with it');
	assert.equal([...page.matchAll(/\sstyle="--clear-top/g)].length, 1, 'no other screen does');
});

// ---- the launcher on a narrow window: a phone, and a tablet that is upright (style.css: 938 px and less is where the menu stops being a column beside the screens and is a list that a button opens, 640 px and less is a phone)

const narrowCss = () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const block = (query) => new RegExp(`@media \\(${query}\\) \\{\\n([\\s\\S]*?)\\n\\}`).exec(css)?.[1] ?? '';
	const rule = (text, selector) => new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.#>*:[\]()"=+~]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(text)?.[1] ?? '';
	return { css, narrow: block('max-width: 938px'), phone: block('max-width: 640px'), rule };
};

test('on a narrow window the menu is a list that the button in the masthead opens, under the masthead and over a dimmed page, and the screens go one under another', () => {
	const { css, narrow, rule } = narrowCss();
	assert.ok(narrow, 'a block of rules for 938 px and less, where the menu is no longer beside the screens (939 px and more)');
	assert.match(rule(narrow, '#launcher'), /--masthead-h:\s*60px/, 'what it is until menu-spy.js has measured it: the menu opens at the bottom of the masthead, which does not move when the page has');
	assert.match(rule(narrow, '#launcher'), /-webkit-tap-highlight-color:\s*transparent/, 'a tap is the item or the button lighting, not the browser\'s grey over it');
	const layout = rule(narrow, '#launcher .layout');
	assert.match(layout, /display:\s*block/);
	assert.match(layout, /padding:\s*0 16px 48px/);
	// (shut, the menu is not there, and its links are not for the keyboard; open, it is a list under the masthead as wide as the window, and it scrolls when the window is too short for it)
	const menu = rule(narrow, '#launcher .menu');
	assert.match(menu, /display:\s*none/);
	assert.match(menu, /position:\s*fixed/);
	assert.match(menu, /top:\s*var\(--masthead-h\)/, 'under the masthead, which stays at the top');
	assert.match(menu, /left:\s*0;\s*right:\s*0/);
	assert.match(menu, /max-height:\s*calc\(100vh - var\(--masthead-h\)\)/);
	assert.match(menu, /overflow-y:\s*auto/);
	assert.match(menu, /overscroll-behavior:\s*contain/, 'the end of the list is not the page behind it scrolling');
	assert.match(menu, /z-index:\s*4/, 'over the screens, under the masthead (5)');
	assert.match(menu, /padding:\s*16px/);
	assert.match(menu, /background:\s*#[0-9a-f]{6}/i, 'a fill that hides what is under it');
	assert.match(menu, /border-bottom:\s*var\(--edge-width\) solid var\(--edge\)/);
	const open = rule(narrow, '#launcher.menu-open .menu');
	assert.match(open, /display:\s*flex/);
	assert.match(open, /flex-direction:\s*column/);
	assert.match(open, /gap:\s*var\(--menu-gap\)/);
	// (its items are the original ones: the same words, a line all round, with the chosen one outlined and filled, as in the column)
	const item = rule(narrow, '#launcher .menu > a');
	assert.match(item, /border:\s*var\(--edge-width\) solid transparent/, 'a line all round, not open at the right as it is beside a screen');
	assert.match(item, /border-radius:\s*12px/);
	assert.doesNotMatch(narrow, /\.menu-note \{[^}]*display:\s*none/, 'the link to Discord is in the list');
	// (the dimmed page under it: a tap on it shuts the menu, and a swipe on it does not scroll the page)
	assert.match(rule(css, '#launcher .menu-toggle, #launcher .menu-backdrop'), /display:\s*none/, 'a wide window has neither');
	const veil = rule(narrow, '#launcher.menu-open .menu-backdrop');
	assert.match(veil, /display:\s*block/);
	assert.match(veil, /position:\s*fixed/);
	assert.match(veil, /inset:\s*var\(--masthead-h\) 0 0 0/);
	assert.match(veil, /z-index:\s*3/);
	assert.match(veil, /background:\s*rgba\(/);
	assert.match(veil, /touch-action:\s*none/);
	// (a screen that a link has taken to the top stops under the masthead.  No item is beside a screen here, so every corner is round, from the first frame, whatever menu-spy.js has not yet said)
	const screen = rule(narrow, '#launcher .screen');
	assert.match(screen, /scroll-margin-top:\s*calc\(var\(--masthead-h\) \+ 12px\)/);
	assert.match(screen, /--round-top:\s*var\(--screen-radius\)/);
	assert.match(screen, /--round-bottom:\s*var\(--screen-radius\)/);
	const screens = rule(narrow, '#launcher .screens');
	assert.match(screens, /padding-top:\s*16px/, 'room between the masthead and the first screen');
	assert.match(screens, /gap:\s*16px/, 'and between the screens: a thumb is wider than a pointer');
	// (a touch has no pointer to leave: the item that was touched stays lit while the chosen item moves on)
	const touch = /@media \(max-width: 938px\) and \(hover: none\) \{\n([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
	assert.match(rule(touch, '#launcher .menu > a:hover:not(.menu-current)'), /color:\s*var\(--label\)/);
});

test('the button of the menu is an outline of three lines, at the right of the masthead, 44 px, and a cross while the menu is open; a wide window does not have it', () => {
	const { css, narrow, rule } = narrowCss();
	const button = rule(narrow, '#launcher .menu-toggle');
	assert.match(button, /display:\s*inline-flex/);
	assert.match(button, /flex:\s*none/);
	assert.match(button, /margin-left:\s*auto/, 'at the right');
	assert.match(button, /width:\s*44px;\s*height:\s*44px/);
	assert.match(button, /padding:\s*0/, 'the buttons\' own padding is for words');
	assert.match(rule(css, '#launcher #menu-toggle'), /--ic:\s*"";\s*--icon:\s*var\(--i-menu\)/);
	assert.match(rule(css, '#launcher #menu-toggle[aria-expanded="true"]'), /--icon:\s*var\(--i-cross\)/);
	assert.match(rule(narrow, '#launcher #menu-toggle::before'), /margin:\s*0;[^}]*top:\s*0;[^}]*width:\s*1\.6em;\s*height:\s*1\.6em/, 'the drawing alone: no room for words, in the middle');
	assert.match(css, /--i-menu: url\("data:image\/svg\+xml[^"]*stroke%3D'black'/, 'a drawing in the colour of the words, as the others');
	assert.match(css, /--i-cross: url\("data:image\/svg\+xml[^"]*stroke%3D'black'/);
	assert.doesNotMatch(css, /--i-(?:menu|cross): url\([^)]*fill%3D'black'/, 'a line drawing: nothing of it is filled');
});

test('the masthead has the button that opens the menu and the page has the dimmed page that shuts it, and boot.js starts the one that works them; the width where the menu stops being a column is the same in the style and in the scripts', async () => {
	assert.match(page, /<button id="menu-toggle" class="menu-toggle" type="button" aria-controls="launcher-menu" aria-expanded="false" aria-label="Open the menu"><\/button>/);
	assert.match(page, /<nav class="menu" id="launcher-menu" aria-label="Launcher">/);
	assert.match(page, /<div class="menu-backdrop" id="menu-backdrop"[^>]*><\/div>/);
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ menuToggle \} from '\.\/menu-toggle\.js';/);
	assert.match(boot, /try \{\s*menuToggle\(document\);\s*\} catch/, 'and a failure of it leaves the menu as it is');
	assert.ok(fs.existsSync(path.join(repository, 'wasm', 'web', 'menu-toggle.js')));
	const { NARROW } = await import('../web/menu-spy.js');
	const { WIDE } = await import('../web/menu-toggle.js');
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	assert.ok(css.includes(`@media ${NARROW} {`), 'the style turns the menu into a list at the width that menu-spy.js asks about');
	assert.ok(css.includes(`@media (min-width: ${WIDE}px) {`), 'and into a column at the width that menu-toggle.js knows');
});

test('the masthead is one line in a wide window too: the title does not go under the icon where it is too wide for the room that the icon and the padding leave (939 to 1000 px), it is a size smaller there, in a line of the same height so that the masthead is as tall as before', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rule = (text, selector) => new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.#>*:[\]()"=+~]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(text)?.[1] ?? '';
	assert.match(rule(css, '#launcher .masthead-inner'), /flex-wrap:\s*nowrap/, 'the icon and the title never go on two lines');
	assert.match(rule(css, '#launcher .masthead h1'), /white-space:\s*nowrap/);
	const band = /@media \(min-width: 939px\) and \(max-width: 1000px\) \{\n([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
	assert.match(rule(band, '#launcher .masthead h1'), /font-size:\s*52px;\s*line-height:\s*60px/, 'the title at 60 px is 823 px wide, the icon 68 and the gap 20, and the padding 64: 975 px, and a scrollbar is 15 more');
});

test('on a narrow window the masthead is one line, 60 px: the icon, the name, which is sized to the width that they and the button leave, and the line under it is gone', () => {
	const { narrow, rule } = narrowCss();
	const inner = rule(narrow, '#launcher .masthead-inner');
	assert.match(inner, /padding:\s*7px 12px/, '7 and 44 (the button) and 7 and the 2 of the line under it are 60');
	assert.match(inner, /gap:\s*10px/);
	assert.match(rule(narrow, '#launcher .masthead img'), /width:\s*36px;\s*height:\s*36px/);
	const title = rule(narrow, '#launcher .masthead h1');
	assert.match(title, /font-size:\s*clamp\(13px, calc\(\(100vw - 124px\) \/ 14\.2\), 28px\)/, 'the name is about 14 times as wide as its type is tall: it fits the width that the icon, the button and the padding leave');
	assert.match(title, /white-space:\s*nowrap/);
	assert.match(rule(narrow, '#launcher .tagline'), /display:\s*none/);
});

test('on a phone the rows that open another place are two lines, the name over what they say, with the arrow at the right, and the servers, the downloads and the buttons are made for a thumb', () => {
	const { phone, rule } = narrowCss();
	const row = rule(phone, '#launcher .fold > summary.row, #launcher a.row');
	assert.match(row, /display:\s*grid/);
	assert.match(row, /grid-template-columns:\s*1fr auto/);
	assert.match(row, /grid-template-areas:\s*"label arrow" "value arrow"/);
	assert.match(rule(phone, '#launcher .fold > summary.row .row-value, #launcher a.row .row-value'), /grid-area:\s*value[^}]*text-align:\s*left/);
	assert.match(rule(phone, '#launcher .fold > summary.row::after, #launcher a.row::after'), /grid-area:\s*arrow/);
	assert.match(rule(phone, '#launcher .row-value'), /text-align:\s*left/, 'a value that does not fit beside its name goes under it, and is then where the name is, not at the other edge');
	const server = rule(phone, '#launcher .servers li');
	assert.match(server, /flex-wrap:\s*wrap/, 'the name and the details over the button');
	assert.match(rule(phone, '#launcher .servers li > span'), /flex:\s*1 1 100%/);
	assert.match(rule(phone, '#launcher .servers li button'), /flex:\s*1 1 100%[^}]*min-height:\s*44px/);
	const list = rule(phone, '#launcher .downloads');
	assert.match(list, /max-height:\s*none/, 'the page scrolls, not a box in it');
	assert.match(list, /overflow:\s*visible/);
	assert.match(rule(phone, '#launcher .downloads button'), /min-height:\s*44px/);
	assert.match(rule(phone, '#launcher .button-bar'), /flex-direction:\s*column[^}]*align-items:\s*stretch/);
	assert.match(rule(phone, '#launcher .button-bar > button, #launcher .button-bar > .button'), /width:\s*100%[^}]*min-height:\s*48px/);
	assert.match(rule(phone, '#launcher .button-bar.links'), /flex-direction:\s*row/, 'the links of About stay in a row');
	assert.match(rule(phone, '#launcher .button-bar.links a'), /padding:\s*12px 6px/, 'and are tall enough to touch');
	assert.match(rule(phone, '#launcher button.play'), /min-width:\s*0/);
	assert.match(rule(phone, '#launcher .part h3'), /padding-left:\s*16px/, 'the title of a part (Settings and data) is where the rows and the words of its screen are, 16 px in');
	assert.match(rule(phone, '#launcher .part-head h3'), /padding-left:\s*0/, 'but in the head, which has the 16 px itself, with the buttons under it that are as far in');
	assert.match(rule(phone, '#launcher .part-head'), /flex-direction:\s*column[^}]*align-items:\s*stretch/, 'the title over its buttons');
	assert.match(rule(phone, '#launcher .part-actions, #launcher .part-actions > #room-panel'), /flex-direction:\s*column[^}]*align-items:\s*stretch/);
	assert.match(rule(phone, '#launcher .part-actions button'), /width:\s*100%[^}]*min-height:\s*48px/);
	assert.match(rule(phone, '#launcher .mods button'), /min-height:\s*44px/);
	assert.match(rule(phone, '#launcher input[type="text"]'), /width:\s*calc\(100% - 32px\)/);
	assert.match(rule(phone, '#launcher .map-state'), /min-width:\s*0/, 'the room for the name of a map is not taken by a column that says Ready for the maps that are');
	assert.match(rule(phone, '#launcher .map-state:empty'), /display:\s*none/);
	assert.match(rule(phone, '#launcher .servers li'), /padding:\s*12px 18px 14px/, 'the same at both sides, for the button under the words');
});

test('on a narrow window a label that is a help text is a block, so that its second line starts where its first does, not at the edge of the screen (a wide one has one line and is as it was)', () => {
	const { css, narrow, rule } = narrowCss();
	assert.match(rule(narrow, '#launcher label.help'), /display:\s*block/);
	assert.equal(rule(css.replace(/@media \(max-width: 938px\) \{[\s\S]*?\n\}/, ''), '#launcher label.help'), '');
});

test('the rules of the narrow window are the old small-screen rules, not beside them: nothing of the menu as a column is left for 640 px and less', () => {
	const { phone } = narrowCss();
	assert.doesNotMatch(phone, /#launcher \.layout \{ padding: 24px 16px 48px; gap: 24px 0; \}/);
	assert.doesNotMatch(phone, /#launcher \.menu > a \{ font-size: 19px/);
});

test('the page keeps its own title while the game runs: boot.js starts the title keeper, and its files are in the page', () => {
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ titleKeeper \} from '\.\/title-keeper\.js';/);
	assert.match(boot, /try \{\s*titleKeeper\(document\);\s*\} catch/, 'and a failure of it leaves the title as the game makes it');
	assert.ok(fs.existsSync(path.join(repository, 'wasm', 'web', 'title-keeper.js')));
	assert.match(page, /<title>Halo: Combat Evolved<\/title>/, 'the title that it keeps is the one of the page itself');
});

test('the screens are as far apart as the items of the menu are (one length, --menu-gap), so that the chosen item is always beside the whole of a screen, and the box that the last screen is in is as tall as its item needs', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#:]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	assert.match(rule('#launcher'), /--menu-gap:\s*8px/, 'a multiple of 4 px, like every length that the menu and its screens are placed by (see the test of the lengths below)');
	assert.match(rule('#launcher .menu'), /\bgap:\s*var\(--menu-gap\)/, 'the items');
	assert.match(rule('#launcher .screens'), /\bgap:\s*var\(--menu-gap\)/, 'the screens: not further apart than the items, or there are places of the page where the chosen item is half in a gap');
	// (not on a narrow window, where the items are chips above the screens and none is beside one: they have a gap of their own there, which its own test has)
	assert.doesNotMatch(css.replace(/@media \(max-width: 938px\) \{[\s\S]*?\n\}/, ''), /#launcher \.screens \{[^}]*\bgap:\s*\d/, 'no length of its own');
	// (the menu sticks and stands beside the screens from 939 px: there the box of the last screen reaches down far enough for the screen to reach its own item at the end of the page, in a window taller
	// than the page needs; the screen is as tall as its words and the room is below it, outside it; menu-spy.js says how far the last item is below the top of the menu)
	const wide = /@media \(min-width: 939px\) \{([^@]*)\}/.exec(css)?.[1] ?? '';
	assert.match(wide, /#launcher \.screen-end \{ min-height: calc\(100vh - var\(--masthead-h\) - var\(--layout-top\) - var\(--menu-last-top, 0px\) - var\(--layout-bottom\) \+ 4px\); \}/);
	assert.doesNotMatch(css.replace(wide, ''), /\.screen-end[^{]*\{[^}]*min-height/, 'not on a narrow window, where the menu is above the screens and the last screen needs no more than its words');
	assert.doesNotMatch(css, /\.screen:last-child[^{]*\{[^}]*min-height/, 'and no minimum height on a screen, which would be an empty part of it');
	assert.match(page, /<div class="screen-end">\s*<section class="screen" id="about-panel"[\s\S]*?<\/section>\s*<\/div>/, 'the last screen is in the box');
	assert.equal([...page.matchAll(/class="screen-end"/g)].length, 1);
	const module = fs.readFileSync(path.join(repository, 'wasm', 'web', 'menu-spy.js'), 'utf8');
	assert.match(module, /'--menu-last-top'/, 'the page says the distance that the minimum height uses');
});

test('the checkboxes are the page\'s own, not the browser\'s: a square in the edge colour that is filled, with a tick, when it is ticked, lit under the pointer and outlined for the keyboard', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.#>*:[\]()"=]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
	const box = rule('#launcher input[type="checkbox"]');
	assert.match(box, /appearance:\s*none/);
	assert.match(box, /border:\s*var\(--edge-width\) solid var\(--edge\)/);
	assert.match(box, /border-radius:\s*\d+px/);
	assert.match(box, /width:\s*18px/);
	assert.match(box, /height:\s*18px/);
	assert.doesNotMatch(css, /accent-color/, 'the colour of the browser\'s box is not tuned: the box is drawn');
	assert.match(rule('#launcher input[type="checkbox"]::before'), /mask:\s*url\("data:image\/svg\+xml,/, 'the tick is a drawing, in the colour of the words');
	assert.match(rule('#launcher input[type="checkbox"]:checked'), /background:\s*var\(--edge\)/);
	assert.match(rule('#launcher input[type="checkbox"]:checked::before'), /transform:\s*scale\(1\)/);
	assert.match(rule('#launcher input[type="checkbox"]:hover:not(:disabled)'), /border-color:\s*var\(--edge-bright\)/);
	assert.match(rule('#launcher input[type="checkbox"]:focus-visible'), /outline:\s*2px solid var\(--edge-bright\)/);
	assert.match(rule('#launcher input[type="checkbox"]:disabled'), /opacity:/);
});

test('the Play button has a hover state of its own, brighter than the glow that it has at rest: a lighter fill, a brighter line and a wider glow', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const hover = /#launcher button\.primary:hover:not\(:disabled\) \{([^}]*)\}/.exec(css)?.[1] ?? '';
	assert.match(hover, /background:\s*#[0-9a-f]{6}/i);
	assert.match(hover, /border-color:\s*#[0-9a-f]{6}/i);
	assert.match(hover, /box-shadow:\s*0 0 2[2-9]px var\(--glow\)/);
	const rest = /#launcher button\.primary \{([^}]*)\}/.exec(css)?.[1] ?? '';
	assert.match(rest, /box-shadow:\s*0 0 14px var\(--glow\)/, 'a glow at rest, which the plain hover (12 px) did not exceed');
});

test('the icon of a button is close to its words and leans a little to the left of the middle: the words weigh more, and look centred when the pair is a little left of centre', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	const base = /#launcher button::before[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '';
	// (the margin at the right is the space between the icon and the words; the one at the left is twice the lean, which moves the pair, centred as a pair, by the lean)
	assert.match(base, /margin:\s*0 0\.4em 0 -0\.6em/);
	assert.doesNotMatch(base, /margin-right/);
});

test('the notice that the project is unofficial is kept: in the launcher\'s About, and in full in the game bar\'s About block (the launcher has no footer of its own)', () => {
	assert.match(page.replace(/\s+/g, ' '), /not affiliated with Microsoft or Bungie/);
	assert.doesNotMatch(page, /<footer\b/);
	const config = fs.readFileSync(path.join(repository, 'wasm', 'web', 'shell-config.js'), 'utf8').replace(/\s+/g, ' ');
	assert.match(config, /unofficial fan project\. It is not endorsed by or affiliated with Microsoft, Xbox Game Studios, Halo Studios or Bungie\. Halo and Halo: Combat Evolved are trademarks of Microsoft Corporation/);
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

test('the Ready to play panel shows the progress of what Play downloads, with a Stop beside Play, both hidden until Play starts a download, with every id that map-download.js looks up there', () => {
	const inside = idsInside(page, 'play-panel');
	for (const id of ['download-play-progress', 'download-play-bar', 'download-play-text', 'download-play-stop']) assert.ok(inside.includes(id), `#${id} is in the panel`);
	assert.match(page, /id="download-play-progress"[^>]*\shidden/);
	assert.match(page, /<button\b(?=[^>]*\bid="download-play-stop")(?=[^>]*\shidden)(?=[^>]*type="button")[^>]*>\s*Stop\s*<\/button>/);
	assert.ok(idsInside(page, 'download-play-progress').includes('download-play-text'));
	// (the launcher's own Play button is the one Play-first takes over: it keeps its id, and the Stop is not before it)
	assert.ok(page.indexOf('id="play"') < page.indexOf('id="download-play-stop"'));
	const module = fs.readFileSync(path.join(repository, 'wasm', 'web', 'map-download.js'), 'utf8');
	for (const id of ['summary-data', 'summary-data-value', 'summary-browser', 'play', 'play-note', 'launcher']) assert.ok(module.includes(`'${id}'`) || module.includes(`$('${id}')`), `${id} is used by the adapter`);
	for (const id of ['summary-data', 'summary-data-value', 'summary-browser', 'play', 'play-note', 'launcher']) assert.ok(idsOf(page).has(id), `#${id} is in the page`);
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
	const rules = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((match) => match[1].trim()).filter((selector) => /download|\.map-(?:name|size|state)|\.group/.test(selector) && !/fatal-log-download/.test(selector));    // (the fatal sheet's own button has Download in its id: it is not of the map download)
	assert.ok(rules.length >= 5, rules.join(' | '));
	for (const selector of rules) for (const part of selector.split(',')) assert.match(part.trim(), /^#launcher\b/, part);
});

test('the game has a panel for the progress of a map that it asked for: a group inside #game that is hidden until map-download-game.js has a line, with a progress bar, the line and a Cancel button, and carried into the shell\'s frame', () => {
	assert.ok(idsInside(page, 'game').includes('map-progress'));
	const tag = /<div\b[^>]*\bid="map-progress"[^>]*>/.exec(page)?.[0];
	assert.ok(tag, '#map-progress');
	assert.match(tag, /role="group"/);
	assert.match(tag, /\shidden(?:\s|>|=)/);
	const bar = /<div\b[^>]*\bid="map-progress-bar"[^>]*>/.exec(page)?.[0];
	assert.ok(bar, '#map-progress-bar');
	for (const attribute of ['role="progressbar"', 'aria-valuemin="0"', 'aria-valuemax="100"', 'aria-valuenow="0"']) assert.ok(bar.includes(attribute), attribute);
	assert.match(page, /<button\b[^>]*\bid="map-progress-cancel"[^>]*type="button"[^>]*>\s*Cancel\s*<\/button>/);
	for (const id of ['map-progress-bar', 'map-progress-fill', 'map-progress-text', 'map-progress-cancel']) assert.ok(idsInside(page, 'map-progress').includes(id), id);
	const module = fs.readFileSync(path.join(repository, 'wasm', 'web', 'map-download-game.js'), 'utf8');
	for (const [, id] of module.matchAll(/\$\('(map-progress[a-z-]*)'\)/g)) assert.ok(idsOf(page).has(id), `#${id}`);
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	assert.match(css, /#map-progress\s*\{[^}]*pointer-events:\s*none/);
	assert.match(css, /#map-progress button\s*\{[^}]*pointer-events:\s*auto/);
	const config = fs.readFileSync(path.join(repository, 'wasm', 'web', 'shell-config.js'), 'utf8');
	assert.match(config, /const LAYERS = \[[^\]]*'map-progress'/);
});

test('boot.js gives the game\'s module the handler for the maps that the game asks for, with a lock of its own, and a failure there leaves the game as it is', () => {
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ domPanel, gameMapDownload \} from '\.\/map-download-game\.js';/);
	assert.match(boot, /HaloMapStorage\.lock\('opence-map-download'\)/);
	assert.match(boot, /panel: domPanel\(document\)/);
	assert.match(boot, /the maps that the game asks for could not be downloaded/);
	// A level named at start-up asks for its map from the game's first moments, which can be before createHalo has answered and HaloNet.attach has run (app.js attaches after it): the handler is on the
	// options that become the module, which HaloP2P.attach is given before the game is made, and not only on the module that comes back.
	const wrapper = /p2p\.attach = \(options\) => \{[\s\S]*?\n\t\};/.exec(boot)?.[0] ?? '';
	assert.match(wrapper, /options\.haloMapDownload = \(name, report, ahead\) => mapsForGame\.request\(name, report, ahead\);[\s\S]*return attach\(options\);/);
	assert.doesNotMatch(boot, /module\.haloMapDownload/);
});

test('boot.js gives the shell the game\'s key provider, made on the link that the rows use, and says when a key could not be saved', () => {
	const boot = fs.readFileSync(path.join(repository, 'wasm', 'web', 'boot.js'), 'utf8');
	assert.match(boot, /import \{ haloKeys \} from '\.\/halo-keys\.js';/);
	const build = /function buildShell\(options\) \{[\s\S]*?\n\}/.exec(boot)?.[0] ?? '';
	assert.match(build, /const link = settingsLink\(\(\) => game\);[\s\S]*const keys = haloKeys\(\{ link, onNotKept: [^}]*could not be saved[^}]*\}\);/);
	assert.match(build, /createCanvasShell\(haloShell\(\{ canvas, mount: document\.getElementById\('game'\), frames, stamp, rows, keys, saved \}\)\)/);
	// (and the saved data, which the Saved Data page lists, exports, imports and forgets, is the same one for the rows and for the shell, listed when the game starts and now and then while it runs)
	assert.match(boot, /import \{ savedData \} from '\.\/saved-data\.js';/);
	assert.match(boot, /^const saved = savedData\(\);/m, 'one for the page, made when it loads');
	assert.match(boot, /saved\.finishPending\(\)\.catch\(/, 'what the game had open when the page last was used is finished before the game can start');
	assert.ok(boot.indexOf('saved.finishPending()') < boot.indexOf('function buildShell'), 'at the load, not at the start of the game');
	assert.match(build, /const rows = haloRows\(link, \{[^}]*, saved \}\);/);
	assert.match(build, /saved\.refresh\(\)/);
	assert.match(build, /setInterval\(list, SAVED_LISTING_MS\)/);
	assert.match(build, /\(\) => clearInterval\(listing\)/, 'and the listing stops when the game ends');
});

test('game-after-bar.js runs right after OpenCE\'s app.js, whose loadScript it holds back until the game bar\'s module has run', () => {
	const ours = scripts(page).map((script) => script.src);
	assert.equal(ours[ours.indexOf('app.js') + 1], 'game-after-bar.js');
	// (OpenCE's app.js as it is: its own function, which its play() calls by its name before it gives the game's options to the bar)
	const app = fs.readFileSync(path.join(repository, 'port', 'web', 'site', 'app.js'), 'utf8');
	assert.match(app, /^function loadScript\(src\)/m);
	assert.match(app, /await loadScript\('halo\.js'\);[\s\S]*window\.HaloP2P\.attach\(options\);/);
});

test('what scrolls in a dialog, such as the log of "The game stopped", has the launcher\'s scrollbar, in Chromium and in Firefox', () => {
	const css = fs.readFileSync(path.join(repository, 'wasm', 'web', 'style.css'), 'utf8');
	// (the dialogs are beside #launcher, not in it, and are over the game too: the launcher's rules do not reach them by themselves)
	assert.match(page, /<div id="fatal" class="sheet"/);
	for (const part of ['', '-track', '-thumb', '-thumb:hover', '-button', '-corner']) {
		assert.match(css, new RegExp(`^#launcher \\*::-webkit-scrollbar${part}, \\.sheet \\*::-webkit-scrollbar${part} \\{`, 'm'), `::-webkit-scrollbar${part}`);
	}
	// (the standard colours that the page sets while the launcher is shown would be inherited, and Chromium then leaves the rules above aside)
	assert.match(css, /^#launcher \*, \.sheet \* \{ scrollbar-color: auto; \}/m);
	assert.match(css, /@supports not selector\(::-webkit-scrollbar\) \{\s*#launcher \*, \.sheet \* \{ scrollbar-width: thin; scrollbar-color: var\(--edge\) var\(--navy-deep\); \}/);
});
