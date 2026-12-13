// A site folder that OpenCE built (ninja web, or the release's zip): which files it has, and whether they are the ones its version.json names.

import fs from 'node:fs';
import path from 'node:path';

const MOST_NAMED = 5;

/** The files under a folder, as paths relative to it with / separators, sorted (dot files included). */
export function filesUnder(folder) {
	const found = [];
	const visit = (relative) => {
		for (const entry of fs.readdirSync(path.join(folder, relative), { withFileTypes: true })) {
			const name = relative ? `${relative}/${entry.name}` : entry.name;
			if (entry.isDirectory()) visit(name);
			else if (entry.isFile()) found.push(name);
		}
	};
	visit('');
	return found.sort();
}

/**
 * Reads folder/version.json and checks the folder against it: every name in its `files` is a file of the folder, and every file of the folder that is not version.json or a dot file is named in
 * it.  A folder that has been mixed with another build's files, or has lost some, is not one that sw.js would cache as a build, so it is refused (the message starts "mixed site folder:" and names at
 * most five of the files).  Answers the stamp and the folder's files (the ones version.json names), sorted.
 */
export function checkSite(folder) {
	const stampFile = path.join(folder, 'version.json');
	if (!fs.existsSync(stampFile)) throw new Error(`not a site folder: ${folder} has no version.json`);
	let stamp;
	try {
		stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
	} catch {
		throw new Error(`not a site folder: ${stampFile} is not JSON`);
	}
	if (!stamp || !Array.isArray(stamp.files)) throw new Error(`not a site folder: ${stampFile} has no list of files`);
	const listed = new Set(stamp.files);
	const present = filesUnder(folder).filter((name) => name !== 'version.json' && !path.posix.basename(name).startsWith('.'));
	const gone = stamp.files.filter((name) => !fs.existsSync(path.join(folder, name)));
	const stray = present.filter((name) => !listed.has(name));
	if (gone.length || stray.length) {
		const parts = [];
		if (gone.length) parts.push(`version.json names files that are not there (${gone.length})`);
		if (stray.length) parts.push(`files that version.json does not name (${stray.length})`);
		const named = [...gone, ...stray].slice(0, MOST_NAMED);
		throw new Error(`mixed site folder: ${folder}: ${parts.join(', and ')}: ${named.join(', ')}${gone.length + stray.length > MOST_NAMED ? ', ...' : ''}`);
	}
	return { stamp, files: present };
}
