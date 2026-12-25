// The fibers of the build for a page with no threads (port/web/src/web_fibers.c) and its wait for the page's
// frame (web_st_library.js), around a main loop whose iterations show no frame (web_fibers_test.c): compiled with
// emcc, linked with the build's own Asyncify and wrap flags (tools/web_build.py), run with node. It skips when
// there is no emcc (WEB_EMCC, or on the PATH).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');

// the emcc to run: WEB_EMCC, or the first emcc on the PATH (on Windows a .bat, which only a shell runs)
function findEmcc() {
  if (process.env.WEB_EMCC) return process.env.WEB_EMCC;
  const names = process.platform === 'win32' ? ['emcc.bat', 'emcc.exe', 'emcc.cmd'] : ['emcc'];
  for (const folder of (process.env.PATH || '').split(path.delimiter)) {
    for (const name of names) {
      const candidate = path.join(folder, name);
      if (folder && fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function run(command, args, options) {
  if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(command)) {
    const quote = (text) => `"${text}"`;
    return spawnSync('cmd.exe', ['/d', '/s', '/c', `"${[command, ...args].map(quote).join(' ')}"`],
      { ...options, windowsVerbatimArguments: true });
  }
  return spawnSync(command, args, options);
}

// what the build for no threads links with (tools/web_build.py): Asyncify's flags, and the functions it wraps (WEB_FIBER_WRAPS)
function buildFlags() {
  const source = fs.readFileSync(path.join(root, 'tools/web_build.py'), 'utf8');
  const list = /WEB_FIBER_WRAPS = \[([^\]]*)\]/.exec(source);
  assert.ok(list, 'WEB_FIBER_WRAPS in tools/web_build.py');
  const asyncify = [...source.matchAll(/"(-sASYNCIFY[A-Z_]*=[^"]*)"/g)].map((found) => found[1]);
  assert.ok(asyncify.includes('-sASYNCIFY=1') && asyncify.some((flag) => flag.startsWith('-sASYNCIFY_IMPORTS=')), asyncify.join(' '));
  return [...asyncify, ...[...list[1].matchAll(/"([a-z_0-9]+)"/g)].map((found) => `-Wl,--wrap=${found[1]}`)];
}

test('a thread goes on while the main loop shows no frame', (t) => {
  const emcc = findEmcc();
  if (!emcc) return t.skip('no emcc: set WEB_EMCC or put emcc on the PATH');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-web-fibers-'));
  try {
    const output = path.join(work, 'web_fibers_test.js');
    const compile = run(emcc, [
      'port/web/tests/web_fibers_test.c', 'port/web/src/web_fibers.c',
      '-Iport/web/src', '-std=gnu99', '-Wall', '-O1', '-g',
      ...buildFlags(), '-sALLOW_MEMORY_GROWTH=1', '-sENVIRONMENT=node', '-sEXIT_RUNTIME=1',
      '--js-library', 'port/web/src/web_st_library.js', '--pre-js', 'port/web/tests/web_fibers_test_pre.js', '-o', output,
    ], { cwd: root, encoding: 'utf8', timeout: 180000 });
    assert.equal(compile.status, 0, String(compile.error || '') + compile.stdout + compile.stderr);
    assert.doesNotMatch(compile.stderr, /warning:/, compile.stderr);
    const result = spawnSync(process.execPath, [output], { encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    // a wait on a word of memory ends when the page changes it, at its time, or at once when it holds another value
    assert.match(result.stdout, /^answered 1\ntimed out 1\ndiffers 1$/m, result.stdout + result.stderr);
    const iterations = Number(/^iterations (\d+)$/m.exec(result.stdout)?.[1]);
    const worked = Number(/^worked (\d+)$/m.exec(result.stdout)?.[1]);
    const elapsed = Number(/^elapsed (\d+)$/m.exec(result.stdout)?.[1]);
    assert.equal(iterations, 200, result.stdout);
    // (the page's frames come every 2 milliseconds: a loop that does not wait for them is done in a few)
    assert.ok(elapsed >= 300, `200 iterations of the loop took ${elapsed} ms: it did not wait for the page's frame each time\n${result.stdout}${result.stderr}`);
    // (it works each millisecond, and an iteration of the loop is 2 milliseconds of the page at least: far more
    // than a few times, where a thread that never runs works once, as it starts, or not at all)
    assert.ok(worked >= 50, `the thread worked ${worked} times in ${iterations} iterations of a loop that showed no frame\n${result.stdout}${result.stderr}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
