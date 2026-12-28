#!/usr/bin/env node
// Turns a site that OpenCE built (ninja web, or the release's zip) into this page's site, in dist/emupedia-halo: OpenCE's files as they are, except its index.html, style.css and manifest, which
// are the page's, and the page's own modules, and the files of the shell that the page needs (shell/), and a version.json for all of it.  The one other change is in halo.js: the folders of the
// machine that built it are taken out of the comment lines that name a temporary file (pack/build-folders.mjs).
//
//   node wasm/pack-web.mjs --site=<OpenCE's site folder> [--out=dist/emupedia-halo] [--st-site=<the build with no threads' folder>] [--accept-upstream] [--record-upstream]
//
// OpenCE's app.js and the other scripts of its launcher are not copied into the page's folder and not changed: the page reuses them, so that its launcher follows OpenCE's.  What the page then
// depends on is recorded in upstream.json (the hash of each file of OpenCE's site but the ones each build has its own of), and a pack stops when a file differs: --accept-upstream goes on after
// the change has been read, --record-upstream writes the record for the site it is given.  It also stops when the page lacks an id of OpenCE's index.html, which app.js looks up.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withoutBuildFolders } from './pack/build-folders.mjs';
import { missingIds } from './pack/ids.mjs';
import { notFoundPage } from './pack/not-found.mjs';
import { shellFiles } from './pack/shell-files.mjs';
import { checkSite, filesUnder } from './pack/site.mjs';
import { compareUpstream, sha256Of } from './pack/upstream.mjs';

const wasm = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(wasm, '..');

// OpenCE's files that the page does not take: its page, its style and its manifest are the page's own, and version.json is made again
const REPLACED = ['index.html', 'style.css', 'manifest.webmanifest', 'version.json'];
// the files each build of OpenCE has its own of, which the record of OpenCE's files leaves out
const BUILD_OUTPUTS = ['halo.js', 'halo.wasm', 'halo.data', 'licenses.txt', 'version.json'];
// the build with no threads (ninja web_st; port/web/src/web_fibers.c), for a page that is not cross-origin isolated (?coi=0, wasm/web/coi-zero.js): its files go beside OpenCE's, and the ones that
// are the game itself stay out of the files that version.json names, which sw.js keeps for every visitor (a second game of 30 MB is not for a visitor who has threads)
const SINGLE_GAME = ['halo-st.js', 'halo-st.wasm', 'halo-st.data'];
// what tells the page (wasm/web/coi-zero.js) that the site has the build with no threads, to fall back to when the page cannot have threads: a site packed without it has none, and its page does not ask for it
const SINGLE_MARKER = '<meta name="halo-no-threads" content="halo-st.js">';
// 404.html is what GitHub Pages sends for an address that does not exist: the page, with the lines that find the site's root first in its head (pack/not-found.mjs).  Only Pages asks for it, so it is
// not one of the build's files that version.json names and sw.js keeps.
const NOT_FOUND = '404.html';

const KEY_DRAWINGS = `The keyboard key drawings of How to play (shell/keys/) are from Kai Noack's Free Keyboard Graphics and Key Icons for Screencasts
(https://github.com/q2apro/keyboard-keys-speedflips; speedflips, 2014, public domain), who cut them from Computer keyboard US.svg on Wikimedia Commons (Incnis Mrsi, after Oona Räisänen's
Computer keyboard Danish layout), public domain.`;

const inside = (folder, other) => {
	const relative = path.relative(path.resolve(folder), path.resolve(other));
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

const copy = (from, to) => {
	fs.mkdirSync(path.dirname(to), { recursive: true });
	fs.copyFileSync(from, to);
};

/**
 * OpenCE's own stamp_version.py over the output: the version is a hash of every file, the build and flavor stay OpenCE's (the site's own), and `files` is what sw.js caches.  The script reads the
 * network version from this checkout's source, and takes the commit from its git when the site gives none, so those two are put back as the site has them (they do not go into the version's hash):
 * the network version is what the page's server list is filtered by, and the About block says both.
 */
function pythonStamp({ out, files, flavor, build, commit, networkVersion }) {
	const python = process.platform === 'win32' ? 'python' : 'python3';
	const stampFile = path.join(out, 'version.json');
	const run = spawnSync(python, [path.join(repository, 'port', 'web', 'stamp_version.py'), '--flavor', flavor, stampFile, ...files.map((name) => path.join(out, name))], {
		env: { ...process.env, HALO_BUILD_NUMBER: String(build ?? 0), GITHUB_SHA: commit ?? '' }, encoding: 'utf8',
	});
	if (run.status !== 0) throw new Error(`stamp_version.py failed: ${run.stderr || run.error}`);
	const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
	if (networkVersion !== undefined) stamp.network_version = networkVersion;
	stamp.commit = commit ?? '';
	fs.writeFileSync(stampFile, `${JSON.stringify(stamp, null, 1)}\n`);
}

// version.json gives the SHA-256 of each file that it names, so that sw.js takes a file that a new build did not change from the one that it has, and does not download it again (the game's
// pictures, halo.data, seldom change).  The build with no threads is not named there (SINGLE_GAME), and its hashes are apart, for the page to ask for its files by (wasm/web/engine-files.js) and for sw.js to keep them for who plays it
function addHashes(out) {
	const stampFile = path.join(out, 'version.json');
	const stamped = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
	const hashesOf = (names) => Object.fromEntries(names.map((name) => [name, sha256Of(path.join(out, name))]));
	stamped.sha256 = hashesOf(stamped.files);
	const single = SINGLE_GAME.filter((name) => fs.existsSync(path.join(out, name)));
	if (single.length) {
		stamped.single = hashesOf(single);
		// (the version is what tells a page that there is a new build, and sw.js keeps a build under it: a change to this game alone makes one too)
		stamped.version = createHash('sha256').update(`${stamped.version}\n${JSON.stringify(stamped.single)}`).digest('hex').slice(0, 16);
	}
	fs.writeFileSync(stampFile, `${JSON.stringify(stamped, null, 1)}\n`);
}

/**
 * Packs a site.  site: OpenCE's site folder; out: the folder to write (it is emptied first); web: the page's folder (wasm/web); shell: the shell's web folder (wasm/shell/web); upstreamFile: the
 * record of OpenCE's files (wasm/upstream.json); acceptUpstream: go on although files of OpenCE's differ from the record; record: write the record for this site, and go on; stamp: writes
 * out/version.json ({ out, files, flavor, build, commit }; OpenCE's stamp_version.py by default); singleSite: the folder that ninja web_st made (halo-st.js, its wasm and data, and the worker that holds
 * the game's files), whose game is kept out of the files that the stamp names.  Answers { files }: the files of the output.
 */
export async function packSite({ site, out, web, shell, upstreamFile, acceptUpstream = false, record = false, stamp = pythonStamp, singleSite = null }) {
	for (const kept of [site, web, shell, ...(singleSite ? [singleSite] : [])]) {
		if (inside(out, kept) || inside(kept, out)) throw new Error(`the output folder ${out} is, or holds, or is inside ${kept}, which must stay as it is: it is emptied first`);
	}
	// the output is emptied first, so only a folder that is empty or is an earlier pack (it has the version.json and the boot.js of one) is taken
	if (fs.existsSync(out) && fs.readdirSync(out).length && !(fs.existsSync(path.join(out, 'version.json')) && fs.existsSync(path.join(out, 'boot.js')))) {
		throw new Error(`the output folder ${out} has other things in it and is not a previous pack (it has no version.json and boot.js): it is emptied first, so use another folder, or empty this one`);
	}
	const { stamp: opence, files } = checkSite(site);
	const lacking = missingIds(fs.readFileSync(path.join(site, 'index.html'), 'utf8'), fs.readFileSync(path.join(web, 'index.html'), 'utf8'));
	if (lacking.length) throw new Error(`the page lacks ids that OpenCE's index.html has, which its app.js looks up: ${lacking.join(', ')}`);

	const hashes = Object.fromEntries(files.filter((name) => !BUILD_OUTPUTS.includes(name)).map((name) => [name, sha256Of(path.join(site, name))]));
	if (record) {
		fs.writeFileSync(upstreamFile, `${JSON.stringify({ build: opence.build, commit: opence.commit, files: hashes }, null, '\t')}\n`);
	} else if (fs.existsSync(upstreamFile)) {
		const recorded = JSON.parse(fs.readFileSync(upstreamFile, 'utf8'));
		const { changed, missing } = compareUpstream(recorded.files, site);
		if ((changed.length || missing.length) && !acceptUpstream) {
			throw new Error(`OpenCE's files differ from the ones recorded for build ${recorded.build}: ${[...changed.map((name) => `${name} (changed)`), ...missing.map((name) => `${name} (gone)`)].join(', ')}. `
				+ 'Read what changed, then pack again with --accept-upstream (and --record-upstream to keep the new record).');
		}
	} else if (!acceptUpstream) {
		throw new Error(`there is no record of OpenCE's files (${upstreamFile}): pack once with --record-upstream`);
	}

	fs.rmSync(out, { recursive: true, force: true });
	fs.mkdirSync(out, { recursive: true });
	for (const name of filesUnder(site)) if (!REPLACED.includes(name)) copy(path.join(site, name), path.join(out, name));
	for (const name of filesUnder(web)) copy(path.join(web, name), path.join(out, name));
	for (const name of shellFiles(shell)) copy(path.join(shell, name), path.join(out, 'shell', name));
	if (singleSite) {
		const names = filesUnder(singleSite);
		for (const name of SINGLE_GAME) if (!names.includes(name)) throw new Error(`the build with no threads, ${singleSite}, lacks ${name}`);
		for (const name of names) copy(path.join(singleSite, name), path.join(out, name));
		const page = path.join(out, 'index.html');
		const html = fs.readFileSync(page, 'utf8');
		if (!html.includes('</head>')) throw new Error('the page has no </head> to put the mark of the build with no threads in');
		fs.writeFileSync(page, html.replace('</head>', () => `${SINGLE_MARKER}\n</head>`));
	}

	// read and written as bytes (latin1), so that only the lines that name a folder of the build machine change
	for (const name of ['halo.js', 'halo-st.js']) {
		const glue = path.join(out, name);
		if (!fs.existsSync(glue)) continue;
		const text = fs.readFileSync(glue, 'latin1'), clean = withoutBuildFolders(text);
		if (clean !== text) fs.writeFileSync(glue, clean, 'latin1');
	}

	const licenses = path.join(out, 'licenses.txt');
	const kept = fs.existsSync(licenses) ? fs.readFileSync(licenses, 'utf8') : '';
	const shellLicence = fs.readFileSync(path.join(shell, '..', 'LICENSE'), 'utf8');
	fs.writeFileSync(licenses, `${kept}${kept && !kept.endsWith('\n') ? '\n' : ''}\n---------- EmuShell (the game bar and the settings panel of this page)\n\n${shellLicence}\n${KEY_DRAWINGS}\n`);

	fs.writeFileSync(path.join(out, NOT_FOUND), notFoundPage(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), 'boot.js'));
	await stamp({ out, files: filesUnder(out).filter((name) => name !== 'version.json' && name !== NOT_FOUND && !SINGLE_GAME.includes(name)), flavor: opence.flavor ?? 'release', build: opence.build, commit: opence.commit, networkVersion: opence.network_version });
	addHashes(out);
	return { files: filesUnder(out) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const option = (name) => process.argv.slice(2).find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
	const flag = (name) => process.argv.includes(`--${name}`);
	const site = option('site');
	const singleSite = option('st-site');
	if (!site) {
		console.error('usage: node wasm/pack-web.mjs --site=<OpenCE\'s site folder> [--out=dist/emupedia-halo] [--st-site=<the build with no threads\' folder>] [--accept-upstream] [--record-upstream]');
		process.exit(2);
	}
	const out = path.resolve(option('out') ?? path.join(repository, 'dist', 'emupedia-halo'));
	try {
		const { files } = await packSite({
			site: path.resolve(site), out, web: path.join(wasm, 'web'), shell: path.join(wasm, 'shell', 'web'), upstreamFile: path.join(wasm, 'upstream.json'),
			acceptUpstream: flag('accept-upstream'), record: flag('record-upstream'), singleSite: singleSite ? path.resolve(singleSite) : null,
		});
		const stamp = JSON.parse(fs.readFileSync(path.join(out, 'version.json'), 'utf8'));
		console.log(`packed ${files.length} files of OpenCE build ${stamp.build} (${String(stamp.commit).slice(0, 8)}), version ${stamp.version}, into ${out}`);
	} catch (error) {
		console.error(error.message);
		process.exit(1);
	}
}
