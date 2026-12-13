// Which files of the shell's web/ folder the page needs: the entry's imports, and no others (most of the folder is scaler and renderer code that a game with its own canvas
// downloads only when a player chooses one).  The same rule as Half-Life's page has (emupedia-game-half-life1, wasm/pack-web.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { filesUnder } from './site.mjs';

export const SHELL_ENTRY = 'canvas-shell.js';

// import x from './y.js', import './y.js', export ... from './y.js' and import('./y.js'); and the files a module names with asset('name') (the pictures it shows)
const IMPORT = /\b(?:import|export)\s*(?:[^'";]*?\bfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]|\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
const ASSET = /\basset\(\s*['"]([^'"`$]+)['"]\s*\)/g;

/** The files, relative to dir, of entry and everything it imports, with the assets those modules name.  A file that is needed and is not there is an error. */
export function shellClosure(entry, dir) {
	const seen = new Set();
	const visit = (file, needer) => {
		if (seen.has(file)) return;
		if (!fs.existsSync(path.join(dir, file))) throw new Error(`${file}, which ${needer} needs, is not in ${dir}`);
		seen.add(file);
		if (!file.endsWith('.js')) return;
		const text = fs.readFileSync(path.join(dir, file), 'utf8');
		const near = (name) => path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
		for (const match of text.matchAll(IMPORT)) visit(near(match[1] ?? match[2]), file);
		for (const match of text.matchAll(ASSET)) visit(near(match[1]), file);
	};
	visit(entry, 'the page');
	return [...seen].sort();
}

// the key pictures of How to play (keys/NAME.svg): the shell names them in code, which the closure cannot follow, so the whole folder goes
const keyPictures = (dir) => (fs.existsSync(path.join(dir, 'keys')) ? filesUnder(path.join(dir, 'keys')).map((file) => `keys/${file}`) : []);

/** What goes to shell/ in the site: the entry's files, the style sheet the page links, and the key pictures. */
export const shellFiles = (dir) => [...new Set([...shellClosure(SHELL_ENTRY, dir), 'style.css', ...keyPictures(dir)])].sort();
