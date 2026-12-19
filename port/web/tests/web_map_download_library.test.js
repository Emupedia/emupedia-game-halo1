'use strict';

// The page's side of a request for a map (port/web/src/web_map_download_library.js): what it writes into the
// request's words (port/web/src/web_map_download.h) when the page's handler answers, and when it must not.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// the header's numbers, which the library has its own copies of
const header = fs.readFileSync(path.join(__dirname, '../src/web_map_download.h'), 'utf8');
const number = (name) => {
  const match = new RegExp(`\\b${name}\\s*=?\\s*(\\d+)`).exec(header);
  assert.ok(match, `${name} is in web_map_download.h`);
  return Number(match[1]);
};
const STATE = { asked: number('_web_map_download_asked'), fetching: number('_web_map_download_fetching'), done: number('_web_map_download_done'), failed: number('_web_map_download_failed'), declined: number('_web_map_download_declined'), cancelled: number('_web_map_download_cancelled') };
const MESSAGE_OFFSET = number('WEB_MAP_DOWNLOAD_MESSAGE_OFFSET');
const MESSAGE_BYTES = number('WEB_MAP_DOWNLOAD_MESSAGE_BYTES');

const BOX = 16;                  // where the request's words are, in bytes
const GENERATION = BOX / 4;
const STATE_WORD = GENERATION + 1;

function bridge(handler) {
  const heap = new SharedArrayBuffer(512);
  const words = new Int32Array(heap);
  const bytes = new Uint8Array(heap);
  const writes = [];
  let library;
  const context = {
    addToLibrary(value) { library = value; },
    UTF8ToString(value) { return value; },
    stringToUTF8(text, pointer, size) {
      writes.push({ text, pointer, size, stateThen: words[STATE_WORD] });
      const encoded = Buffer.from(text, 'utf8').subarray(0, size - 1);
      bytes.set(encoded, pointer);
      bytes[pointer + encoded.length] = 0;
      return encoded.length;
    },
    HEAP32: words, HEAPU8: bytes, Atomics, Promise, Object, String, Math,
    Module: handler === undefined ? {} : { haloMapDownload: handler },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/web_map_download_library.js'), 'utf8'), context);
  const message = () => Buffer.from(bytes.subarray(BOX + MESSAGE_OFFSET, BOX + MESSAGE_OFFSET + MESSAGE_BYTES)).toString('utf8').replace(/\0.*$/s, '');
  // the game's side of a request: the generation first, then the state asked
  function ask(name, generation = 1, ahead = 0) {
    words[GENERATION] = generation;
    words[STATE_WORD] = STATE.asked;
    library.web_js_map_download(name, BOX, generation, ahead);
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { words, writes, library, ask, tick, message, state: () => words[STATE_WORD] };
}

test('the library is an asynchronous proxy call, and its numbers are the header\'s', () => {
  const b = bridge(() => {});
  assert.equal(b.library.web_js_map_download__proxy, 'async');
  assert.deepEqual(Object.values(STATE), [1, 2, 3, 4, 5, 6]);
  assert.equal(MESSAGE_OFFSET, 8);
});

test('the handler is given the name, and its answers go into the request\'s words in order', async () => {
  const seen = [];
  const b = bridge((name, report) => {
    seen.push(name);
    report('fetching');
    seen.push(b.state());
    report('done');
    seen.push(b.state());
  });
  b.ask('levels\\test\\ratrace\\ratrace');
  await b.tick();
  assert.deepEqual(seen, ['levels\\test\\ratrace\\ratrace', STATE.fetching, STATE.done]);
});

test('a reason is written before the state that says there is one', async () => {
  const b = bridge((name, report) => report('failed', 'There is no room for it.'));
  b.ask('x');
  await b.tick();
  assert.equal(b.state(), STATE.failed);
  assert.equal(b.message(), 'There is no room for it.');
  assert.equal(b.writes.length, 1);
  assert.equal(b.writes[0].stateThen, STATE.asked, 'the state had not been changed when the message was written');
  assert.equal(b.writes[0].size, MESSAGE_BYTES);
  assert.equal(b.writes[0].pointer, BOX + MESSAGE_OFFSET);
});

test('an answer for a request that is no longer the current one writes nothing', async () => {
  let report;
  const b = bridge((name, reporter) => { report = reporter; });
  b.ask('first', 1);
  await b.tick();
  b.ask('second', 2);                       // (the game asked for another map: its words are the second request's now)
  report('failed', 'late');
  report('done');
  assert.equal(b.state(), STATE.asked);
  assert.equal(b.writes.length, 0);
});

test('a request that is no longer the current one when the call is made never reaches the handler', async () => {
  let called = 0;
  const b = bridge(() => { called++; });
  b.words[GENERATION] = 2;
  b.library.web_js_map_download('first', BOX, 1);
  await b.tick();
  assert.equal(called, 0);
});

test('a page with no handler, a handler that throws and one that rejects decline', async () => {
  for (const handler of [undefined, () => { throw new Error('no'); }, async () => { throw new Error('no'); }, () => Promise.reject(new Error('no'))]) {
    const b = bridge(handler);
    b.ask('x');
    await b.tick();
    assert.equal(b.state(), STATE.declined);
  }
});

test('a handler that has answered is not made to decline by what it does afterwards', async () => {
  const b = bridge((name, report) => { report('fetching'); throw new Error('late'); });
  b.ask('x');
  await b.tick();
  assert.equal(b.state(), STATE.fetching);
});

test('a state that is not one of the five is ignored', async () => {
  const b = bridge((name, report) => { report('whatever'); report('constructor'); report(undefined); report(4); });
  b.ask('x');
  await b.tick();
  assert.equal(b.state(), STATE.asked);
});

test('a reason longer than the room is cut by the runtime\'s own writer', async () => {
  const long = 'x'.repeat(500);
  const b = bridge((name, report) => report('failed', long));
  b.ask('x');
  await b.tick();
  assert.equal(b.message().length, MESSAGE_BYTES - 1);
});

test('a cancel by the player is written as its own state, with no reason', async () => {
  const b = bridge((name, report) => { report('fetching'); report('cancelled'); });
  b.ask('x');
  await b.tick();
  assert.equal(b.state(), STATE.cancelled);
  assert.equal(b.writes.length, 0);
});

test('the handler is told whether the game asks for the map to have it later', async () => {
  const seen = [];
  const b = bridge((name, report, options) => seen.push([name, options.ahead]));
  b.ask('later', 1, 1);
  await b.tick();
  b.ask('now', 2, 0);
  await b.tick();
  assert.deepEqual(seen, [['later', true], ['now', false]]);
});
