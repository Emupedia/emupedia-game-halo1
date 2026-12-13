// The page is built on the shell that wasm/shell pins: it must be a commit that has the two options that this page gives it.   node --test wasm/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const wasm = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the shell submodule has the frames and effects options', () => {
	const text = fs.readFileSync(path.join(wasm, 'shell', 'web', 'canvas-shell.js'), 'utf8');
	assert.match(text, /options\.frames/);
	assert.match(text, /options\.effects/);
});
