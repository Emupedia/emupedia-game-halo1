/*
SW.JS

The site's service worker:

- it serves every response with the headers that make the page
  cross-origin isolated (Cross-Origin-Opener-Policy and
  Cross-Origin-Embedder-Policy), which SharedArrayBuffer, and so the game's
  threads, need; GitHub Pages cannot send them. The first visit loads once
  without them, then again under this worker (app.js);
- it keeps a build's files, so that the site starts without the network
  and a build is never mixed with another: version.json names the build and
  its files; they are fetched together into a cache of their own, and a new
  build replaces them as a whole only when the page asks (once the player
  agrees). version.json?latest always asks the network, so that the page can
  tell a new build is out;
- it takes the game's wasm, most of a build, from the copy version.json
  names (jsDelivr's, of the commit the deployment pushed it in:
  .github/workflows/build.yml's pages job), checked against its SHA-256,
  and from the site only when that copy cannot be had: GitHub Pages serves
  100 GB a month. The page loads halo.wasm from the site as before, which
  this worker then serves from its cache;
- where version.json gives its files' SHA-256 (sha256: {name: hex}), a new
  build takes each file that did not change from the build kept, and does not
  download it again: the game's pictures (halo.data) seldom change. A file
  that it does download it asks for by that hash (name?v=...) and checks
  against it: a CDN in front of the site can keep the last build's .js for
  minutes after a deployment, and a build is never kept with one of those;
- where version.json also has a game with no threads apart from its files
  (single: {name: hex}), which not every visitor runs, it keeps that with the
  build from the first time it is asked for, and brings the new build's with
  an update: a build's page is never given another build's game.
*/

'use strict';

const CACHE_PREFIX = 'opence-web-';
const META_CACHE = 'opence-web-meta';

async function networkVersion() {
  const response = await fetch('version.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('version.json: HTTP ' + response.status);
  return response.json();
}

async function activeVersion() {
  const meta = await caches.open(META_CACHE);
  const response = await meta.match('active');
  return response ? (await response.json()).version : null;
}

async function setActiveVersion(version) {
  const meta = await caches.open(META_CACHE);
  await meta.put('active', new Response(JSON.stringify({ version })));
}

const WASM = 'halo.wasm';

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// the build's wasm from the copy its version.json names ({url, sha256}: an
// https address and the file's SHA-256), as a response to keep; null when
// there is none, or it cannot be fetched or is not that file
async function mirroredWasm(stamp) {
  const mirror = stamp.wasm;
  if (!mirror || typeof mirror.url !== 'string' || !mirror.url.startsWith('https://') ||
      !/^[0-9a-f]{64}$/.test(mirror.sha256 || '')) {
    return null;
  }
  try {
    const response = await fetch(mirror.url, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== mirror.sha256) return null;
    return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/wasm' } });
  } catch {
    return null;
  }
}

// the copy of a file in the build kept, when it is the file whose SHA-256 the
// new build's version.json gives; null when it gives none, or there is no such
// copy
async function keptCopy(stamp, file) {
  const sha256 = stamp.sha256 && stamp.sha256[file];
  const version = sha256 ? await activeVersion() : null;
  if (!version) return null;
  const response = await (await caches.open(CACHE_PREFIX + version)).match(file);
  if (!response) return null;
  const bytes = await response.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha256) return null;
  return new Response(bytes, { status: 200, headers: response.headers });
}

// a build's file from the site. Where version.json gives its SHA-256, the
// hash is in the address's query, so that a CDN between, which answers the
// plain address with the copy that it has, asks the site; and what comes is
// checked against it (not HTML: a CDN may add to a page, and keeps none)
async function siteCopy(stamp, file) {
  const sha256 = stamp.sha256 && stamp.sha256[file];
  const url = sha256 ? file + '?v=' + sha256.slice(0, 16) : file;
  const response = await fetch(new Request(url, { cache: 'no-store' }));
  if (!response.ok) throw new Error(file + ': HTTP ' + response.status);
  if (!sha256 || file.endsWith('.html')) return response;
  const bytes = await response.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha256) {
    throw new Error(file + ' is not the file that version.json names');
  }
  return new Response(bytes, { status: 200, headers: response.headers });
}

// the game with no threads (version.json's single), all of it or none, into the
// cache of its build: from the build itself what it has already (halo-st.data
// is halo.data), from the build kept what did not change, and the rest from the
// site
async function keepSingle(stamp, cache) {
  const hashes = { sha256: stamp.single };
  const copies = await Promise.all(Object.keys(stamp.single).map(async (file) => {
    const twin = Object.keys(stamp.sha256 || {}).find((name) => stamp.sha256[name] === stamp.single[file]);
    return [file, (twin && await cache.match(twin)) || await keptCopy(hashes, file) || await siteCopy(hashes, file)];
  }));
  for (const [file, copy] of copies) await cache.put(new Request(file), copy);
}

// whether the build kept has the game with no threads, which the visitor has
// then played, and the new build (stamp) has one to bring
async function hasSingle(stamp) {
  const version = stamp.single ? await activeVersion() : null;
  if (!version) return false;
  const cache = await caches.open(CACHE_PREFIX + version);
  return Boolean(await cache.match(Object.keys(stamp.single)[0]));
}

// a build's files into a cache of their own (those that did not change from
// the build kept; its wasm from its copy where it has one); then it is the one
// served, and the others go
async function installVersion(stamp) {
  const name = CACHE_PREFIX + stamp.version;
  const cache = await caches.open(name);
  const kept = new Set();
  for (const file of stamp.files) {
    const response = await keptCopy(stamp, file);
    if (!response) continue;
    await cache.put(new Request(file), response);
    kept.add(file);
  }
  const wasm = stamp.files.includes(WASM) && !kept.has(WASM) ? await mirroredWasm(stamp) : null;
  const files = ['./', 'version.json',
    ...stamp.files.filter((file) => file !== 'version.json' && !kept.has(file) && !(wasm && file === WASM))];
  await Promise.all(files.map(async (path) => cache.put(new Request(path), await siteCopy(stamp, path))));
  if (wasm) await cache.put(new Request(WASM), wasm);
  if (await hasSingle(stamp)) await keepSingle(stamp, cache);
  await setActiveVersion(stamp.version);
  for (const other of await caches.keys()) {
    if (other.startsWith(CACHE_PREFIX) && other !== name && other !== META_CACHE) await caches.delete(other);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      if (!(await activeVersion())) await installVersion(await networkVersion());
    } catch {
      // offline, or a deployment under way: the network serves until a later
      // visit caches a build
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function isolated(response) {
  if (!response || response.status === 0 || response.type === 'opaque') return response;
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function cachedResponse(request) {
  const version = await activeVersion();
  if (!version) return null;
  const cache = await caches.open(CACHE_PREFIX + version);
  const url = new URL(request.url);
  let response = await cache.match(request, { ignoreSearch: true });
  if (!response && (request.mode === 'navigate' || url.pathname.endsWith('/'))) {
    response = await cache.match('./', { ignoreSearch: true });
  }
  return response;
}

// a file of the game with no threads that the build served does not keep yet:
// all of that game is kept with it now. null for any other request; it throws
// when the site no longer has that build's, rather than give a newer one
async function singleResponse(request) {
  const version = await activeVersion();
  if (!version) return null;
  const cache = await caches.open(CACHE_PREFIX + version);
  const kept = await cache.match('version.json');
  if (!kept) return null;
  const stamp = await kept.json();
  const { pathname } = new URL(request.url);
  const file = Object.keys(stamp.single || {}).find((name) => new URL(name, self.location).pathname === pathname);
  if (!file) return null;
  await keepSingle(stamp, cache);
  return cache.match(file);
}

async function respond(request) {
  const url = new URL(request.url);
  if (url.pathname.endsWith('/version.json') && url.searchParams.has('latest')) {
    return isolated(await fetch('version.json', { cache: 'no-store' }));
  }
  const cached = await cachedResponse(request);
  if (cached) return isolated(cached);
  try {
    return isolated(await singleResponse(request) || await fetch(request));
  } catch (error) {
    if (request.mode === 'navigate') {
      const page = await cachedResponse(new Request('./'));
      if (page) return isolated(page);
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});

self.addEventListener('message', (event) => {
  if (event.data === 'update') {
    event.waitUntil((async () => {
      let message = 'updated';
      try {
        await installVersion(await networkVersion());
      } catch {
        message = 'update-failed';
      }
      if (event.source) event.source.postMessage(message);
    })());
  }
});

// (for the tests: port/web/tests)
if (typeof module !== 'undefined') {
  module.exports = { isolated, installVersion, activeVersion, cachedResponse, respond, mirroredWasm, CACHE_PREFIX };
}
