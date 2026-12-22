/*
WEB_ST_LIBRARY.JS

The JavaScript half of what the build for a page with no threads adds
(tools/web_build.py web_st; port/web/src/web_fibers.c): its waits for the page.
The game is on the page's thread there, and Asyncify suspends it while a
function here waits.
*/

addToLibrary({
  // the page's next frame (the build with no threads: web_fibers.c's main loop
  // waits here, so that the page draws what the iteration drew and its events
  // and timers have their turn). Asyncify suspends the game only in a function
  // that waits through handleAsync and that the link lists in ASYNCIFY_IMPORTS
  // (tools/web_build.py): an async function is called, returns its promise at
  // once, and nothing waits for it.
  web_js_next_frame__deps: ['$Asyncify'],
  web_js_next_frame: () => Asyncify.handleAsync(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }),

  // The file system's OPFS files, for the build that has no threads (the
  // game is on the page's thread, which cannot open a sync access handle):
  // opfs-worker.js holds the handles, and each read, write and size is a
  // message to it. (Emscripten's own stand-in rewrites the whole file for each
  // write.) A request is answered by the id it carries.
  $webOpfs: '{ worker: null, serial: 0, pending: new Map() }',
  $webOpfsCall__deps: ['$webOpfs'],
  $webOpfsCall: (request, transfer) => new Promise((resolve, reject) => {
    if (!webOpfs.worker) {
      webOpfs.worker = new Worker(new URL('opfs-worker.js', document.baseURI));
      webOpfs.worker.onmessage = (event) => {
        const answer = event.data;
        const waiting = webOpfs.pending.get(answer.id);
        webOpfs.pending.delete(answer.id);
        if (!waiting) return;
        if (answer.error) {
          const error = new Error(answer.message);
          error.name = answer.error;
          waiting.reject(error);
        } else {
          waiting.resolve(answer);
        }
      };
    }
    request.id = ++webOpfs.serial;
    webOpfs.pending.set(request.id, { resolve, reject });
    webOpfs.worker.postMessage(request, transfer || []);
  }),
  $FileSystemAsyncAccessHandle__deps: ['$webOpfs', '$webOpfsCall'],
  $FileSystemAsyncAccessHandle: class {
    constructor(handle) {
      this.handle = handle;
      this.file = ++webOpfs.serial;
    }
    async open() { await webOpfsCall({ op: 'open', file: this.file, handle: this.handle }); }
    async close() { await webOpfsCall({ op: 'close', file: this.file }); }
    async flush() { await webOpfsCall({ op: 'flush', file: this.file }); }
    async getSize() { return (await webOpfsCall({ op: 'size', file: this.file })).size; }
    async read(buffer, options = { at: 0 }) {
      if (!buffer.length) return 0;
      const answer = await webOpfsCall({ op: 'read', file: this.file, at: options.at, length: buffer.length });
      buffer.set(new Uint8Array(answer.buffer, 0, answer.n));
      return answer.n;
    }
    async write(buffer, options = { at: 0 }) {
      if (!buffer.length) return 0;
      const data = buffer.slice();
      return (await webOpfsCall({ op: 'write', file: this.file, at: options.at, data }, [data.buffer])).n;
    }
    async truncate(size) { await webOpfsCall({ op: 'truncate', file: this.file, size }); }
  },
  $wasmfsOPFSCreateAsyncAccessHandle__deps: ['$FileSystemAsyncAccessHandle'],
  $wasmfsOPFSCreateAsyncAccessHandle: async (fileHandle) => {
    const access = new FileSystemAsyncAccessHandle(fileHandle);
    await access.open();
    return access;
  },
});
