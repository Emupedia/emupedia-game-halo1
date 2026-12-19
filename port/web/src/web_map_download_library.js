/* The page's side of a request for a map (web_map_download.c, web_map_download.h): the game's call is carried out
 * on the page's thread, which gives the map's name to Module.haloMapDownload(name, report, { ahead }) and writes what the page
 * reports into the request's words. The numbers are the header's (the library's test reads it). */
addToLibrary({
  web_js_map_download__deps: ['$stringToUTF8', '$UTF8ToString'],
  web_js_map_download__proxy: 'async',
  web_js_map_download: (namePtr, words, generation, ahead) => {
    const index = words >>> 2;
    // the game has asked for another map since: this request is nobody's
    if (Atomics.load(HEAP32, index) !== generation) return;
    const name = UTF8ToString(namePtr);
    const STATES = new Map([['fetching', 2], ['done', 3], ['failed', 4], ['declined', 5], ['cancelled', 6]]);
    const ASKED = 1, MESSAGE_OFFSET = 8, MESSAGE_BYTES = 192;
    const report = (state, message) => {
      const code = STATES.get(state);
      if (code === undefined || Atomics.load(HEAP32, index) !== generation) return;
      // (the reason first: the game reads it once it sees the state)
      if (message) stringToUTF8(String(message), words + MESSAGE_OFFSET, MESSAGE_BYTES);
      Atomics.store(HEAP32, index + 1, code);
    };
    Promise.resolve().then(() => {
      if (typeof Module.haloMapDownload !== 'function') return report('declined');
      return Module.haloMapDownload(name, report, { ahead: !!ahead });
    }).catch(() => {
      // (a handler that fails before it has said anything has no answer for the game: it goes on as it did)
      if (Atomics.load(HEAP32, index) === generation && Atomics.load(HEAP32, index + 1) === ASKED) report('declined');
    });
  },
});
