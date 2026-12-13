// The web build's setting mailbox (port/web/src/web_settings.c) with the engine's functions as fakes
// (web_settings_test.c): compiled with emcc, run with node. It skips when there is no emcc (WEB_EMCC, or on the PATH).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const CASES = 16;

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

test('the mailbox does what the page asks, with the engine as fakes', (t) => {
  const emcc = findEmcc();
  if (!emcc) return t.skip('no emcc: set WEB_EMCC or put emcc on the PATH');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-web-settings-'));
  try {
    const output = path.join(work, 'web_settings_test.js');
    const compile = run(emcc, [
      'port/web/tests/web_settings_test.c', 'port/web/src/web_settings.c',
      '-Iport/web/src', '-Iport/linux/src', '-std=gnu99', '-Wall', '-O1',
      '-fsanitize=address', '-g', '-sALLOW_MEMORY_GROWTH=1', '-sENVIRONMENT=node', '-sEXIT_RUNTIME=1', '-o', output,
    ], { cwd: root, encoding: 'utf8', timeout: 180000 });
    assert.equal(compile.status, 0, String(compile.error || '') + compile.stdout + compile.stderr);
    assert.doesNotMatch(compile.stderr, /warning:/, compile.stderr);
    const result = spawnSync(process.execPath, [output], { encoding: 'utf8', timeout: 60000 });
    const lines = result.stdout.split(/\r?\n/);
    assert.equal(lines.filter((line) => line.startsWith('FAIL')).length, 0, result.stdout + result.stderr);
    assert.equal(lines.filter((line) => line.startsWith('ok ')).length, CASES, result.stdout + result.stderr);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
