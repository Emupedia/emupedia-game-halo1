// The site's service worker (port/web/site/sw.js) with a fake network and
// cache storage: what it isolates, how it keeps a build's files together, and
// how a new build replaces them. node --test "port/web/tests/*.test.js"

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createHash } = require('node:crypto');

const ORIGIN = 'https://halocombatevolved.com';

// a build served by the fake network: version.json and its files
let served = {};

function serve(version, files) {
  served = { 'version.json': JSON.stringify({ version, files: Object.keys(files) }) };
  for (const [name, text] of Object.entries(files)) served[name] = text;
  served[''] = files['index.html'] || '<page>';
}

class FakeCache {
  constructor() {
    this.entries = new Map();
  }

  key(request) {
    const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN + '/');
    return url.origin + url.pathname;
  }

  async addAll(requests) {
    for (const request of requests) {
      const response = await globalThis.fetch(request);
      if (!response.ok) throw new Error('fetch failed');
      this.entries.set(this.key(request), await response.text());
    }
  }

  async put(request, response) {
    this.entries.set(this.key(request), await response.text());
  }

  async match(request) {
    const text = this.entries.get(this.key(request));
    return text === undefined ? undefined : new Response(text);
  }
}

class FakeCacheStorage {
  constructor() {
    this.caches = new Map();
  }

  async open(name) {
    if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
    return this.caches.get(name);
  }

  async keys() {
    return [...this.caches.keys()];
  }

  async delete(name) {
    return this.caches.delete(name);
  }
}

// the addresses the fake network was asked for, in turn, and those without their query
let fetched = [];
const asked = () => fetched.map((href) => href.split('?')[0]);

// what a CDN between still has of the last build: it answers with it at the plain address, and at any other it asks the site
let cdn = {};

globalThis.fetch = async (request) => {
  const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN + '/');
  const name = url.pathname.replace(/^\//, '');
  fetched.push(url.href);
  if (!url.search && name in cdn) return new Response(cdn[name], { status: 200, headers: { 'Content-Type': 'text/plain' } });
  if (!(name in served)) return new Response('missing', { status: 404 });
  return new Response(served[name], { status: 200, headers: { 'Content-Type': 'text/plain' } });
};
globalThis.caches = new FakeCacheStorage();
globalThis.self = {
  location: new URL(ORIGIN + '/'),
  addEventListener() {},
  skipWaiting() {},
  clients: { claim() {} },
};
// (relative requests, as the worker makes them, against the site)
const NativeRequest = Request;
globalThis.Request = class extends NativeRequest {
  constructor(input, init) {
    super(typeof input === 'string' ? new URL(input, ORIGIN + '/').href : input, init);
  }
};

const sw = require('../site/sw.js');

test('every response is made cross-origin isolated', async () => {
  const response = sw.isolated(new Response('x', { status: 200, headers: { 'Content-Type': 'text/html' } }));
  assert.strictEqual(response.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.strictEqual(response.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.strictEqual(response.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  assert.strictEqual(response.headers.get('Content-Type'), 'text/html');
  assert.strictEqual(await response.text(), 'x');
});

test("a build's files are kept together and served from the cache", async () => {
  serve('aaaa', { 'index.html': '<page a>', 'halo.js': 'js a', 'halo.wasm': 'wasm a' });
  await sw.installVersion(JSON.parse(served['version.json']));
  assert.strictEqual(await sw.activeVersion(), 'aaaa');
  // the network moves on; the cached build is still what is served
  serve('bbbb', { 'index.html': '<page b>', 'halo.js': 'js b', 'halo.wasm': 'wasm b' });
  const js = await sw.respond(new Request(ORIGIN + '/halo.js'));
  assert.strictEqual(await js.text(), 'js a');
  assert.strictEqual(js.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  const page = await sw.respond(new Request(ORIGIN + '/?map=a10'));
  assert.strictEqual(await page.text(), '<page a>');
});

test('version.json?latest asks the network, so a new build is seen', async () => {
  serve('cccc', { 'index.html': '<page c>', 'halo.js': 'js c' });
  const latest = await sw.respond(new Request(ORIGIN + '/version.json?latest'));
  assert.strictEqual(JSON.parse(await latest.text()).version, 'cccc');
});

test('a new build replaces the old one whole', async () => {
  serve('dddd', { 'index.html': '<page d>', 'halo.js': 'js d', 'halo.wasm': 'wasm d' });
  await sw.installVersion(JSON.parse(served['version.json']));
  assert.strictEqual(await sw.activeVersion(), 'dddd');
  const names = await caches.keys();
  assert.ok(names.includes(sw.CACHE_PREFIX + 'dddd'));
  assert.ok(!names.includes(sw.CACHE_PREFIX + 'aaaa'));
  assert.strictEqual(await (await sw.respond(new Request(ORIGIN + '/halo.wasm'))).text(), 'wasm d');
});

test('a build whose files cannot all be fetched is not made the one served', async () => {
  serve('eeee', { 'index.html': '<page e>', 'halo.js': 'js e' });
  served['version.json'] = JSON.stringify({ version: 'eeee', files: ['index.html', 'halo.js', 'halo.wasm'] });
  await assert.rejects(sw.installVersion(JSON.parse(served['version.json'])));
  assert.strictEqual(await sw.activeVersion(), 'dddd');
});

// the wasm's copy on jsDelivr, as the deployment names it in version.json
const MIRROR = 'https://cdn.jsdelivr.net/gh/OpenCommunityEdition/OpenCE@0123abcd/halo.wasm';

function serveMirrored(version, wasm, sha256) {
  serve(version, { 'index.html': `<page ${version}>`, 'halo.js': `js ${version}`, 'halo.wasm': `site ${wasm}` });
  served[new URL(MIRROR).pathname.replace(/^\//, '')] = wasm;
  const stamp = JSON.parse(served['version.json']);
  stamp.wasm = { url: MIRROR, sha256: sha256 || createHash('sha256').update(wasm).digest('hex') };
  served['version.json'] = JSON.stringify(stamp);
  return stamp;
}

test("the wasm comes from its copy, not the site, when the copy is the file", async () => {
  const stamp = serveMirrored('ffff', 'wasm f');
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(fetched.includes(MIRROR));
  assert.ok(!fetched.includes(ORIGIN + '/halo.wasm'), 'the site served the wasm');
  assert.strictEqual(await (await sw.respond(new Request(ORIGIN + '/halo.wasm'))).text(), 'wasm f');
});

test("a copy that is not the file is not kept: the site's wasm is", async () => {
  const stamp = serveMirrored('gggg', 'wasm g', '0'.repeat(64));
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(fetched.includes(ORIGIN + '/halo.wasm'));
  assert.strictEqual(await (await sw.respond(new Request(ORIGIN + '/halo.wasm'))).text(), 'site wasm g');
});

test("a copy that cannot be fetched leaves the site's wasm", async () => {
  const stamp = serveMirrored('hhhh', 'wasm h');
  delete served[new URL(MIRROR).pathname.replace(/^\//, '')];
  await sw.installVersion(stamp);
  assert.strictEqual(await (await sw.respond(new Request(ORIGIN + '/halo.wasm'))).text(), 'site wasm h');
});

test('a copy elsewhere than https is never fetched', async () => {
  const stamp = serveMirrored('iiii', 'wasm i');
  stamp.wasm.url = 'http://cdn.jsdelivr.net/x/halo.wasm';
  fetched = [];
  assert.strictEqual(await sw.mirroredWasm(stamp), null);
  assert.deepStrictEqual(fetched, []);
});

// a build whose version.json gives its files' SHA-256, as the pack of the page does
function serveHashed(version, files) {
  serve(version, files);
  const stamp = JSON.parse(served['version.json']);
  stamp.sha256 = Object.fromEntries(Object.entries(files).map(([name, text]) =>
    [name, createHash('sha256').update(text).digest('hex')]));
  served['version.json'] = JSON.stringify(stamp);
  return stamp;
}

const from = async (name) => (await sw.respond(new Request(ORIGIN + '/' + name))).text();

test('a file that a new build leaves as it is comes from the build kept, not the network', async () => {
  await sw.installVersion(serveHashed('jjjj', { 'halo.wasm': 'wasm j', 'halo.data': 'the art' }));
  const stamp = serveHashed('kkkk', { 'halo.wasm': 'wasm k', 'halo.data': 'the art' });
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(!asked().includes(ORIGIN + '/halo.data'), 'the art was downloaded again');
  assert.ok(asked().includes(ORIGIN + '/halo.wasm'), 'the changed file was not downloaded');
  assert.strictEqual(await from('halo.data'), 'the art');
  assert.strictEqual(await from('halo.wasm'), 'wasm k');
  assert.ok(!(await caches.keys()).includes(sw.CACHE_PREFIX + 'jjjj'));
});

test('a file that changed, or whose kept copy is not the file, is downloaded', async () => {
  await sw.installVersion(serveHashed('llll', { 'halo.data': 'art one' }));
  let stamp = serveHashed('mmmm', { 'halo.data': 'art two' });
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(asked().includes(ORIGIN + '/halo.data'));
  assert.strictEqual(await from('halo.data'), 'art two');
  // the kept copy was damaged: the hash says so
  await (await caches.open(sw.CACHE_PREFIX + 'mmmm')).put(new Request(ORIGIN + '/halo.data'), new Response('damaged'));
  stamp = serveHashed('nnnn', { 'halo.data': 'art two' });
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(asked().includes(ORIGIN + '/halo.data'));
  assert.strictEqual(await from('halo.data'), 'art two');
});

test("a build whose version.json gives no hashes is downloaded whole, as OpenCE's is", async () => {
  await sw.installVersion(serveHashed('oooo', { 'halo.data': 'same' }));
  serve('pppp', { 'halo.data': 'same' });
  fetched = [];
  await sw.installVersion(JSON.parse(served['version.json']));
  assert.ok(asked().includes(ORIGIN + '/halo.data'));
});

test("an unchanged wasm is kept before its copy elsewhere is asked for", async () => {
  await sw.installVersion(serveHashed('qqqq', { 'halo.wasm': 'wasm q', 'halo.js': 'js q' }));
  const stamp = serveHashed('rrrr', { 'halo.wasm': 'wasm q', 'halo.js': 'js r' });
  stamp.wasm = { url: MIRROR, sha256: createHash('sha256').update('wasm q').digest('hex') };
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(!fetched.includes(MIRROR) && !asked().includes(ORIGIN + '/halo.wasm'));
  assert.strictEqual(await from('halo.wasm'), 'wasm q');
});

test("a CDN's copy of the last build is not taken: a file is asked for by its hash", async () => {
  const stamp = serveHashed('ssss', { 'halo.js': 'js s', 'halo.wasm': 'wasm s' });
  cdn = { 'halo.js': 'js of the last build' };
  try {
    await sw.installVersion(stamp);
  } finally {
    cdn = {};
  }
  assert.strictEqual(await from('halo.js'), 'js s');
});

test('a build with a file that is not the one version.json gives is not made the one served', async () => {
  await sw.installVersion(serveHashed('tttt', { 'halo.js': 'js t', 'halo.wasm': 'wasm t' }));
  const stamp = serveHashed('uuuu', { 'halo.js': 'js u', 'halo.wasm': 'wasm u' });
  served['halo.js'] = 'js of the last build';
  await assert.rejects(sw.installVersion(stamp), /halo\.js/);
  assert.strictEqual(await sw.activeVersion(), 'tttt');
  assert.strictEqual(await from('halo.js'), 'js t');
});

test('a page that is rewritten on the way does not keep a build from being served', async () => {
  const stamp = serveHashed('vvvv', { 'index.html': '<page v>', 'halo.js': 'js v' });
  served['index.html'] = '<page v><script>added by the CDN</script>';
  await sw.installVersion(stamp);
  assert.strictEqual(await sw.activeVersion(), 'vvvv');
});

// a build whose page also has the game with no threads (halo-st.*): version.json
// gives those files' hashes apart, and does not name them among its files
function serveWithSingle(version, files, single) {
  const stamp = serveHashed(version, files);
  stamp.single = Object.fromEntries(Object.entries(single).map(([name, text]) =>
    [name, createHash('sha256').update(text).digest('hex')]));
  served['version.json'] = JSON.stringify(stamp);
  Object.assign(served, single);
  return stamp;
}

// build n of such a page: its game with no threads differs from build to build,
// and halo-st.data is the art that the build has already
const single = (n, wasm = `st wasm ${n}`) => ({ 'halo-st.js': `st js ${n}`, 'halo-st.wasm': wasm, 'halo-st.data': 'art' });
const serveSingle = (n, wasm) => serveWithSingle(`single-${n}`, { 'halo.js': `js ${n}`, 'halo.data': 'art' }, single(n, wasm));

// a build with no game with no threads, so that the next one starts with none kept
const forgetSingle = () => sw.installVersion(serveHashed('none', { 'halo.js': 'js' }));

test('the game with no threads is kept with the build when it is first asked for, so that a newer publish does not change it', async () => {
  await forgetSingle();
  await sw.installVersion(serveSingle(1));
  fetched = [];
  assert.strictEqual(await from('halo-st.js?v=0123'), 'st js 1');
  assert.ok(asked().includes(ORIGIN + '/halo-st.wasm'), 'the rest of that game was not kept with its script');
  assert.ok(!asked().includes(ORIGIN + '/halo-st.data'), 'the art, which the build has already, was downloaded again');
  serveSingle(2);
  assert.strictEqual(await from('halo-st.js?v=4567'), 'st js 1');
  assert.strictEqual(await from('halo-st.wasm'), 'st wasm 1');
  assert.strictEqual(await from('halo-st.data'), 'art');
});

test('a game with no threads that the site no longer has is not answered with the newer one', async () => {
  await forgetSingle();
  await sw.installVersion(serveSingle(3));
  serveSingle(4);
  await assert.rejects(from('halo-st.js'), /halo-st/);
  assert.strictEqual(await (await caches.open(sw.CACHE_PREFIX + 'single-3')).match('halo-st.wasm'), undefined);
});

test('an update brings the new game with no threads to a visitor who had the old one, with only what changed of it', async () => {
  await forgetSingle();
  await sw.installVersion(serveSingle(5, 'st wasm same'));
  await from('halo-st.js');
  const stamp = serveSingle(6, 'st wasm same');
  fetched = [];
  await sw.installVersion(stamp);
  assert.ok(asked().includes(ORIGIN + '/halo-st.js'), 'the changed script was not downloaded');
  assert.ok(!asked().includes(ORIGIN + '/halo-st.wasm'), 'the unchanged wasm was downloaded again');
  serveSingle(7);
  assert.strictEqual(await from('halo-st.js'), 'st js 6');
  assert.strictEqual(await from('halo-st.wasm'), 'st wasm same');
});

test('an update brings no game with no threads to a visitor who never asked for it', async () => {
  await forgetSingle();
  await sw.installVersion(serveSingle(8));
  const stamp = serveSingle(9);
  fetched = [];
  await sw.installVersion(stamp);
  assert.deepStrictEqual(asked().filter((href) => href.includes('halo-st')), []);
});

test("an update whose game with no threads cannot be had is not made the one served", async () => {
  await forgetSingle();
  await sw.installVersion(serveSingle(10));
  await from('halo-st.js');
  const stamp = serveSingle(11);
  served['halo-st.wasm'] = 'st wasm of another build';
  await assert.rejects(sw.installVersion(stamp), /halo-st\.wasm/);
  assert.strictEqual(await sw.activeVersion(), 'single-10');
  assert.strictEqual(await from('halo-st.js'), 'st js 10');
});
