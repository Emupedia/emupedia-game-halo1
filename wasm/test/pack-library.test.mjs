// The pack step's checks of a site folder that OpenCE built, of OpenCE's files and of the ids of the page.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSite } from '../pack/site.mjs';
import { compareUpstream, sha256Of } from '../pack/upstream.mjs';
import { idsOf, missingIds } from '../pack/ids.mjs';

// a site folder in a temporary folder: files is { name: text }, and version.json names `listed` (default: every file)
function makeSite(t, files, listed = Object.keys(files).filter((name) => !path.posix.basename(name).startsWith('.'))) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-pack-'));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
		fs.writeFileSync(path.join(folder, name), text);
	}
	fs.writeFileSync(path.join(folder, 'version.json'), JSON.stringify({ version: 'abc', build: 534, files: listed }));
	return folder;
}

test('a site folder whose version.json names exactly its files is accepted', (t) => {
	const folder = makeSite(t, { 'index.html': '<p>', 'app.js': '1', 'fonts/a.woff2': 'f' });
	const { stamp, files } = checkSite(folder);
	assert.equal(stamp.version, 'abc');
	assert.deepEqual(files, ['app.js', 'fonts/a.woff2', 'index.html']);
});

test('a file that version.json does not name, and a name with no file, are refused, with the names', (t) => {
	const stray = makeSite(t, { 'index.html': '', 'stray.js': '' }, ['index.html']);
	assert.throws(() => checkSite(stray), (error) => /^mixed site folder:/.test(error.message) && error.message.includes('stray.js'));
	const gone = makeSite(t, { 'index.html': '' }, ['index.html', 'gone.js']);
	assert.throws(() => checkSite(gone), (error) => /^mixed site folder:/.test(error.message) && error.message.includes('gone.js'));
});

test('the message names at most five files', (t) => {
	const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`stray${i}.js`, '']));
	const folder = makeSite(t, { 'index.html': '', ...files }, ['index.html']);
	assert.throws(() => checkSite(folder), (error) => {
		const named = error.message.match(/stray\d\.js/g) ?? [];
		return named.length >= 1 && named.length <= 5;
	});
});

test('a dot file (.nojekyll) is not counted', (t) => {
	const folder = makeSite(t, { 'index.html': '', '.nojekyll': '' }, ['index.html']);
	assert.deepEqual(checkSite(folder).files, ['index.html']);
});

test('compareUpstream names the files whose hash changed and the ones that are gone', (t) => {
	const folder = makeSite(t, { 'a.js': 'same', 'b.js': 'now' });
	const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
	assert.equal(sha256Of(path.join(folder, 'a.js')), sha('same'));
	const recorded = { 'a.js': sha('same'), 'b.js': sha('was'), 'c.js': sha('x') };
	assert.deepEqual(compareUpstream(recorded, folder), { changed: ['b.js'], missing: ['c.js'] });
	assert.deepEqual(compareUpstream({ 'a.js': sha('same') }, folder), { changed: [], missing: [] });
});

test('idsOf finds every id, and missingIds names those that the page lacks', () => {
	const upstream = '<main id="launcher"><a data-id="no" id="play" aria-labelledby="no2"><p id=\'single\'></p>';
	assert.deepEqual([...idsOf(upstream)].sort(), ['launcher', 'play', 'single']);
	assert.deepEqual(missingIds(upstream, '<div id="launcher"></div><b id="extra">'), ['play', 'single']);
	assert.deepEqual(missingIds(upstream, upstream + '<i id="more">'), []);
});
