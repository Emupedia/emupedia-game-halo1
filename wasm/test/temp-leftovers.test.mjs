// A Chrome that is started with a profile it has not seen installs the extensions registered for the Windows user into the profile's folder and into the Temp folder
// (a scoped_dir<pid>_<n> folder with CRX_INSTALL and a .tmp download in it each time), and does not clean up when it is killed in the middle: every check that starts one
// fills the Temp folder.  These three switches stop that, so a script that starts Chrome itself passes all of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const wasm = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SWITCHES = ['--disable-extensions', '--disable-component-update', '--disable-background-networking'];
const STARTS_CHROME = /\blaunchChrome\(|chrome\.exe|--remote-debugging-port/;

// (the scripts and tests of this folder, not the shell's own, which are another repository's)
const files = ['', 'pack', 'test'].flatMap((folder) => fs.readdirSync(path.join(wasm, folder), { withFileTypes: true })
	.filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
	.map((entry) => path.join(wasm, folder, entry.name)))
	.filter((file) => file !== fileURLToPath(import.meta.url));
const starting = files.filter((file) => STARTS_CHROME.test(fs.readFileSync(file, 'utf8')));

test('the scripts that start Chrome are found', () => {
	// (a pattern that matched nothing would make the next test pass for the wrong reason)
	const names = starting.map((file) => path.basename(file));
	assert.ok(names.includes('shell-check.mjs') && names.includes('speed-check.mjs'), `found: ${names.join(', ')}`);
});

for (const file of starting) {
	test(`${path.relative(wasm, file).replaceAll('\\', '/')} starts Chrome with ${SWITCHES.join(' ')}`, () => {
		const text = fs.readFileSync(file, 'utf8');
		const missing = SWITCHES.filter((name) => !text.includes(`'${name}'`));
		assert.deepEqual(missing, [], `not passed to Chrome: ${missing.join(', ')}`);
	});
}
