// pack-web.mjs: a site that OpenCE built, the page and the shell, made into the page's site.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packSite } from '../pack-web.mjs';
import { withoutBuildFolders } from '../pack/build-folders.mjs';
import { notFoundPage } from '../pack/not-found.mjs';
import { filesUnder } from '../pack/site.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const write = (folder, files) => {
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
		fs.writeFileSync(path.join(folder, name), text);
	}
};

// OpenCE's site, the page's folder and the shell's, made up, in a temporary folder; version.json names the site's files (not .nojekyll)
function fixture(t, { siteFiles = {}, webFiles = {}, network = 44, commit = 'c'.repeat(40) } = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-pack-web-'));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const site = path.join(root, 'site'), web = path.join(root, 'web'), shell = path.join(root, 'shell', 'web'), out = path.join(root, 'out');
	const files = {
		'index.html': '<main id="launcher"><div id="game"><canvas id="canvas"></canvas></div></main>', 'style.css': 'upstream css', 'manifest.webmanifest': '{"name":"OpenCE"}',
		'app.js': 'upstream app', 'sw.js': 'upstream sw', 'halo.js': 'glue', 'halo.wasm': 'wasm bytes', 'licenses.txt': 'OpenCE licences\n', 'fonts/a.ttf': 'font', ...siteFiles,
	};
	write(site, files);
	write(site, { '.nojekyll': '' });
	fs.writeFileSync(path.join(site, 'version.json'), JSON.stringify({ version: 'old', build: 534, flavor: 'release', commit, network_version: network, files: Object.keys(files) }));
	write(web, { 'index.html': '<head>\n<meta charset="utf-8">\n</head>\n<main id="launcher"><div id="game"><canvas id="canvas"></canvas></div></main><p id="more">', 'style.css': 'page css', 'manifest.webmanifest': '{"name":"Halo"}', 'boot.js': 'boot', ...webFiles });
	write(shell, { 'canvas-shell.js': "import { a } from './a.js';\nexport const load = () => import('./b.js');\n", 'a.js': 'export const a = 1;', 'b.js': 'export const b = 2;', 'unused.js': 'x', 'style.css': 'shell css', 'keys/k.svg': '<svg/>' });
	fs.writeFileSync(path.join(root, 'shell', 'LICENSE'), 'THE SHELL LICENCE\n');
	return { root, site, web, shell, out, upstreamFile: path.join(root, 'upstream.json') };
}

// a stamp that only says what it was asked to stamp
const spy = () => {
	const asked = [];
	return { asked, stamp: ({ out, files, flavor, build, commit }) => { asked.push({ files, flavor, build, commit }); fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ files })); } };
};
const pack = (f, extra = {}) => packSite({ site: f.site, out: f.out, web: f.web, shell: f.shell, upstreamFile: f.upstreamFile, record: true, stamp: spy().stamp, ...extra });

test('a mixed site folder is refused', async (t) => {
	const f = fixture(t);
	write(f.site, { 'stray.js': 'from another build' });
	await assert.rejects(pack(f), /mixed site folder:.*stray\.js/);
});

test('a page that lacks an id of OpenCE\'s index.html is refused, with the id', async (t) => {
	const f = fixture(t, { siteFiles: { 'index.html': '<main id="launcher"></main><p id="room-panel">' } });
	await assert.rejects(pack(f), /room-panel/);
});

test('a changed upstream file stops the pack unless --accept-upstream, and the message names it', async (t) => {
	const f = fixture(t);
	await pack(f);                                                          // (records)
	fs.writeFileSync(path.join(f.site, 'app.js'), 'upstream app, changed');
	await assert.rejects(pack(f, { record: false }), /app\.js/);
	assert.ok((await pack(f, { record: false, acceptUpstream: true })).files.includes('app.js'));
});

test('without a record of OpenCE\'s files the pack stops, and says how to make one', async (t) => {
	const f = fixture(t);
	await assert.rejects(pack(f, { record: false }), /record-upstream/);
});

test('--record-upstream writes every file\'s hash but the build\'s own', async (t) => {
	const f = fixture(t);
	await pack(f);
	const { files } = JSON.parse(fs.readFileSync(f.upstreamFile, 'utf8'));
	assert.deepEqual(Object.keys(files).sort(), ['app.js', 'fonts/a.ttf', 'index.html', 'manifest.webmanifest', 'style.css', 'sw.js']);
});

test('the page\'s files replace OpenCE\'s index.html, style.css and manifest, and OpenCE\'s other files arrive byte for byte', async (t) => {
	const f = fixture(t);
	await pack(f);
	const read = (name) => fs.readFileSync(path.join(f.out, name), 'utf8');
	assert.equal(read('style.css'), 'page css');
	assert.equal(read('manifest.webmanifest'), '{"name":"Halo"}');
	assert.match(read('index.html'), /id="more"/);
	assert.equal(read('boot.js'), 'boot');
	for (const name of ['app.js', 'sw.js', 'halo.js', 'halo.wasm', 'fonts/a.ttf']) assert.deepEqual(fs.readFileSync(path.join(f.out, name)), fs.readFileSync(path.join(f.site, name)), name);
	assert.ok(fs.existsSync(path.join(f.out, '.nojekyll')));
});

// the lines of an Emscripten glue, with CRLF line ends as the release's zip has: a temporary file of the build machine (Windows and POSIX), a relative name, and a string that only looks like a folder
const GLUE = (temp1, temp2) => [
	'var a = 1;', `// include: ${temp1}`, 'var s = "C:\\\\Users\\\\Someone\\\\x";', `// end include: ${temp1}`, '// include: shell.js', '// include: port\\web\\src\\web_pre.js', `// include: ${temp2}`, `// end include: ${temp2}`, 'caf\u00e9', '',
].join('\r\n');
const MACHINE = ['C:\\Users\\Someone\\AppData\\Local\\Temp\\tmp1.js', '/home/someone/build/tmp2.js'];

test('withoutBuildFolders takes the folders of the build machine out of the absolute include lines and changes no other byte', () => {
	assert.equal(withoutBuildFolders(GLUE(...MACHINE)), GLUE('tmp1.js', 'tmp2.js'));
	assert.equal(withoutBuildFolders(GLUE('tmp1.js', 'tmp2.js')), GLUE('tmp1.js', 'tmp2.js'));
});

test('halo.js leaves the pack without the folders of the machine that built it, and with every other byte of it', async (t) => {
	const f = fixture(t, { siteFiles: { 'halo.js': GLUE(...MACHINE) } });
	await pack(f);
	const packed = fs.readFileSync(path.join(f.out, 'halo.js'), 'utf8');
	assert.equal(packed, GLUE('tmp1.js', 'tmp2.js'));
	assert.ok(!packed.includes('AppData') && !packed.includes('/home/someone'));
	assert.ok(fs.readFileSync(path.join(f.site, 'halo.js'), 'utf8').includes('AppData'), 'the site folder itself is not changed');
});

test('shell files that canvas-shell.js imports, statically or by import("./x.js"), are packed, and one it does not import is not', async (t) => {
	const f = fixture(t);
	await pack(f);
	assert.deepEqual(filesUnder(path.join(f.out, 'shell')), ['a.js', 'b.js', 'canvas-shell.js', 'keys/k.svg', 'style.css']);
});

test('licenses.txt keeps OpenCE\'s text and gains the shell\'s licence', async (t) => {
	const f = fixture(t);
	await pack(f);
	const text = fs.readFileSync(path.join(f.out, 'licenses.txt'), 'utf8');
	assert.ok(text.startsWith('OpenCE licences\n'));
	assert.match(text, /THE SHELL LICENCE/);
	assert.match(text, /Kai Noack/);
});

test('404.html is the page with the lines that find the root of the site, and version.json does not name it: only Pages asks for it, and sw.js would keep it for nothing', async (t) => {
	const f = fixture(t);
	const { asked, stamp } = spy();
	await pack(f, { stamp });
	const notFound = fs.readFileSync(path.join(f.out, '404.html'), 'utf8');
	assert.equal(notFound, notFoundPage(fs.readFileSync(path.join(f.out, 'index.html'), 'utf8'), 'boot.js'));
	assert.match(notFound, /<script>[\s\S]*dir \+ 'boot\.js'[\s\S]*<\/script>/);
	assert.ok(!asked[0].files.includes('404.html'));
});

test('the stamp is asked for every file of the output but version.json, with OpenCE\'s build, commit and flavor', async (t) => {
	const f = fixture(t);
	const { asked, stamp } = spy();
	await pack(f, { stamp });
	assert.equal(asked.length, 1);
	assert.deepEqual(asked[0].files, filesUnder(f.out).filter((name) => name !== 'version.json' && name !== '404.html'));
	assert.ok(asked[0].files.includes('.nojekyll') && asked[0].files.includes('shell/a.js'));
	assert.deepEqual([asked[0].flavor, asked[0].build, asked[0].commit], ['release', 534, 'c'.repeat(40)]);
});

test('an output folder that has other things in it is not emptied: only a previous pack is replaced', async (t) => {
	const f = fixture(t);
	fs.mkdirSync(f.out, { recursive: true });
	fs.writeFileSync(path.join(f.out, 'precious.txt'), 'not a pack');
	await assert.rejects(pack(f), /previous pack/);
	assert.equal(fs.readFileSync(path.join(f.out, 'precious.txt'), 'utf8'), 'not a pack');
	fs.rmSync(path.join(f.out, 'precious.txt'));
	await pack(f);                                                          // (an empty folder is fine, and so is the folder of an earlier pack)
	await pack(f);
});

test('an output folder that is, or holds, the site is refused and nothing is deleted', async (t) => {
	const f = fixture(t);
	await assert.rejects(pack(f, { out: f.site }), /output/);
	await assert.rejects(pack(f, { out: path.dirname(f.site) }), /output/);
	assert.ok(fs.existsSync(path.join(f.site, 'app.js')));
});

const python = spawnSync('python', ['--version']).status === 0 ? 'python' : null;
test('with the real stamp_version.py the version.json lists the output\'s files, and its version is the hash of what is in the output', { skip: !python && 'python is not found' }, async (t) => {
	const f = fixture(t);
	await packSite({ site: f.site, out: f.out, web: f.web, shell: f.shell, upstreamFile: f.upstreamFile, record: true });
	const stamp = JSON.parse(fs.readFileSync(path.join(f.out, 'version.json'), 'utf8'));
	assert.deepEqual(stamp.files, filesUnder(f.out).filter((name) => name !== 'version.json' && name !== '404.html' && !path.posix.basename(name).startsWith('.')));
	assert.equal(stamp.build, 534);
	assert.equal(stamp.commit, 'c'.repeat(40));
	assert.equal(stamp.flavor, 'release');
	assert.notEqual(stamp.version, 'old');
	assert.ok(fs.existsSync(path.join(repository, 'port', 'web', 'stamp_version.py')));
});

test('the network version and the commit of the output are the packed site\'s, not this checkout\'s', { skip: !python && 'python is not found' }, async (t) => {
	for (const [network, commit] of [[7, 'b'.repeat(40)], [3, '']]) {
		const f = fixture(t, { network, commit });
		await packSite({ site: f.site, out: f.out, web: f.web, shell: f.shell, upstreamFile: f.upstreamFile, record: true });
		const stamp = JSON.parse(fs.readFileSync(path.join(f.out, 'version.json'), 'utf8'));
		assert.equal(stamp.network_version, network);
		assert.equal(stamp.commit, commit);
	}
});

// the build with no threads (ninja web_st), for ?coi=0
const singleFixture = (f, extra = {}) => {
	const singleSite = path.join(f.root, 'st-site');
	write(singleSite, { 'halo-st.js': 'single glue', 'halo-st.wasm': 'single wasm bytes', 'halo-st.data': 'single data', 'opfs-worker.js': 'the worker', ...extra });
	return singleSite;
};

test('a change to the game with no threads alone is a new version of the site, so that its visitors are offered the update', async (t) => {
	// (a stamp whose version is of the files that it names, which the game with no threads is not one of: the same here for every pack)
	const stamp = ({ out, files }) => fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ version: '0123456789abcdef', files }));
	const version = async (wasm) => {
		const f = fixture(t);
		await pack(f, { stamp, ...(wasm && { singleSite: singleFixture(f, { 'halo-st.wasm': wasm }) }) });
		return JSON.parse(fs.readFileSync(path.join(f.out, 'version.json'), 'utf8')).version;
	};
	assert.equal(await version(null), '0123456789abcdef', 'a site with no game without threads has the version that OpenCE\'s stamp gives');
	assert.match(await version('one'), /^[0-9a-f]{16}$/);
	assert.equal(await version('one'), await version('one'));
	assert.notEqual(await version('one'), await version('two'));
});

test('the build with no threads arrives beside OpenCE\'s, and its game is not one of the files that the stamp names, which the service worker keeps for everyone', async (t) => {
	const f = fixture(t);
	const asked = spy();
	const { files } = await pack(f, { singleSite: singleFixture(f), stamp: asked.stamp });
	for (const name of ['halo-st.js', 'halo-st.wasm', 'halo-st.data', 'opfs-worker.js']) assert.ok(files.includes(name), name);
	assert.equal(fs.readFileSync(path.join(f.out, 'halo-st.wasm'), 'utf8'), 'single wasm bytes');
	assert.equal(fs.readFileSync(path.join(f.out, 'halo.wasm'), 'utf8'), 'wasm bytes', 'OpenCE\'s own game is as it was');
	assert.ok(asked.asked[0].files.includes('opfs-worker.js'), 'the worker is small, and the game needs it');
	for (const name of ['halo-st.js', 'halo-st.wasm', 'halo-st.data']) assert.ok(!asked.asked[0].files.includes(name), `${name} is not kept for every visitor`);
	assert.ok(asked.asked[0].files.includes('halo.wasm'));
});

test('a site that has the build with no threads says so in its page and in its 404 page, for the launcher to fall back to it; one that has not does not say so', async (t) => {
	const MARK = '<meta name="halo-no-threads" content="halo-st.js">';
	const f = fixture(t);
	await pack(f, { singleSite: singleFixture(f) });
	for (const name of ['index.html', '404.html']) {
		const text = fs.readFileSync(path.join(f.out, name), 'utf8');
		assert.equal(text.split(MARK).length - 1, 1, name);
		assert.ok(text.indexOf(MARK) < text.indexOf('</head>'), `${name}: in the head`);
	}
	const without = fixture(t);
	await pack(without);
	for (const name of ['index.html', '404.html']) assert.ok(!fs.readFileSync(path.join(without.out, name), 'utf8').includes('halo-no-threads'), name);
});

test('a pack without the build with no threads has none of its files, and one whose folder lacks its game is refused, with the name', async (t) => {
	const f = fixture(t);
	assert.ok(!(await pack(f)).files.some((name) => name.startsWith('halo-st')));
	const incomplete = path.join(f.root, 'incomplete');
	write(incomplete, { 'halo-st.js': 'glue', 'opfs-worker.js': 'worker' });
	await assert.rejects(pack(f, { singleSite: incomplete }), /lacks halo-st\.wasm/);
});

test('the glue of the build with no threads loses the folders of the machine that built it, as OpenCE\'s does', async (t) => {
	const f = fixture(t);
	await pack(f, { singleSite: singleFixture(f, { 'halo-st.js': GLUE(...MACHINE) }) });
	const packed = fs.readFileSync(path.join(f.out, 'halo-st.js'), 'utf8');
	assert.equal(packed, GLUE('tmp1.js', 'tmp2.js'));
});

test('version.json gives the SHA-256 of every file that it names, so that an update keeps the ones that did not change (sw.js)', async (t) => {
	const f = fixture(t, { siteFiles: { 'halo.data': 'the art' } });
	// (the glue loses the machine's folders as it is packed: its hash is the packed one's)
	write(f.site, { 'halo.js': GLUE(...MACHINE) });
	await pack(f);
	const stamp = JSON.parse(fs.readFileSync(path.join(f.out, 'version.json'), 'utf8'));
	assert.ok(stamp.files.includes('halo.data'));
	assert.deepEqual(Object.keys(stamp.sha256), stamp.files);
	for (const name of stamp.files) assert.equal(stamp.sha256[name], createHash('sha256').update(fs.readFileSync(path.join(f.out, name))).digest('hex'), name);
});

test('version.json gives the SHA-256 of the build with no threads\' game too, apart from the files that the service worker keeps, for the page to ask for it by (engine-files.js)', async (t) => {
	const f = fixture(t);
	await pack(f, { singleSite: singleFixture(f, { 'halo-st.js': GLUE(...MACHINE) }) });
	const stamp = JSON.parse(fs.readFileSync(path.join(f.out, 'version.json'), 'utf8'));
	assert.deepEqual(Object.keys(stamp.single), ['halo-st.js', 'halo-st.wasm', 'halo-st.data']);
	for (const name of Object.keys(stamp.single)) assert.equal(stamp.single[name], createHash('sha256').update(fs.readFileSync(path.join(f.out, name))).digest('hex'), name);
	const without = fixture(t);
	await pack(without);
	assert.equal(JSON.parse(fs.readFileSync(path.join(without.out, 'version.json'), 'utf8')).single, undefined);
});
