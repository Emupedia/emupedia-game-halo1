// OpenCE's own files, which the page reuses or replaces: a record of their hashes for the build the page was last checked against, so that a change of them is noticed.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The SHA-256 of a file, in hex. */
export function sha256Of(file) {
	return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * recorded is { name: sha256 } of files of an OpenCE site.  Answers the names, sorted, of those whose file in folder has another hash (changed) and of those that the folder does not have
 * (missing).  A file of the folder that was not recorded is not looked at here: the pack step has checkSite for that.
 */
export function compareUpstream(recorded, folder) {
	const changed = [], missing = [];
	for (const [name, hash] of Object.entries(recorded)) {
		const file = path.join(folder, name);
		if (!fs.existsSync(file)) missing.push(name);
		else if (sha256Of(file) !== hash) changed.push(name);
	}
	return { changed: changed.sort(), missing: missing.sort() };
}
