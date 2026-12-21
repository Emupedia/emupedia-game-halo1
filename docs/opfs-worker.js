// OPFS-WORKER.JS: the sync access handles of the game's files, for the build that has no threads.
//
// A page's own thread cannot open a FileSystemSyncAccessHandle, only a worker can, and the file system the game runs on (Emscripten's WasmFS, its OPFS backend) asks for
// one for each file it writes. With threads, the game's thread is such a worker. Without them the game is on the page's thread, which reads a file with a slice of a Blob and writes
// it with createWritable, whose every call copies the whole file first: a 4 MB piece of a 300 MB file took a quarter of a second. This worker holds the handles instead; a read, a
// write or a size is one message (port/web/src/web_library.js has the page's end).
//
// Messages to it: { id, op, file, ... }; it answers { id, ... } with the same id, or { id, error: <the exception's name>, message }.
//   open      handle (a FileSystemFileHandle)
//   close, flush, size
//   read      at, length             -> { n, buffer } (the bytes read are the first n of the buffer)
//   write     at, data (Uint8Array)  -> { n }
//   truncate  size

'use strict';

const files = new Map();

async function handle(request) {
  switch (request.op) {
    case 'open': {
      files.set(request.file, await request.handle.createSyncAccessHandle());
      return {};
    }
    case 'close': {
      const access = files.get(request.file);
      files.delete(request.file);
      if (access) {
        access.flush();
        access.close();
      }
      return {};
    }
  }
  const access = files.get(request.file);
  if (!access) throw Object.assign(new Error('the file is not open'), { name: 'InvalidStateError' });
  switch (request.op) {
    case 'flush':
      access.flush();
      return {};
    case 'size':
      return { size: access.getSize() };
    case 'read': {
      const buffer = new Uint8Array(request.length);
      const n = access.read(buffer, { at: request.at });
      return { n, buffer: buffer.buffer };
    }
    case 'write':
      return { n: access.write(request.data, { at: request.at }) };
    case 'truncate':
      access.truncate(request.size);
      return {};
  }
  throw Object.assign(new Error(`no such request: ${request.op}`), { name: 'TypeError' });
}

self.onmessage = async (event) => {
  const request = event.data;
  try {
    const answer = await handle(request);
    answer.id = request.id;
    self.postMessage(answer, answer.buffer ? [answer.buffer] : []);
  } catch (error) {
    self.postMessage({ id: request.id, error: error && error.name || 'Error', message: String(error && error.message || error) });
  }
};
