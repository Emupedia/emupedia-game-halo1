// The game's pictures, fonts and menus beside the program (tools/embed_assets.py --web-pack) and their loader
// (port/web/src/web_art.c): the generated tables compiled with emcc with the pack preloaded, run with node
// (web_art_test.c), and every file read back through the tables compared with the one of port/assets. It skips
// when there is no emcc (WEB_EMCC, or on the PATH).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const python = process.platform === 'win32' ? 'python' : 'python3';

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

function checksum(bytes) {
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

test('the game reads every file back from the pack, and takes no pack but its own', (t) => {
  const emcc = findEmcc();
  if (!emcc) return t.skip('no emcc: set WEB_EMCC or put emcc on the PATH');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-web-art-'));
  try {
    const source = path.join(work, 'assets.c');
    const pack = path.join(work, 'web_art.bin');
    const made = spawnSync(python, ['tools/embed_assets.py', source, '--web-pack', pack], { cwd: root, encoding: 'utf8' });
    assert.equal(made.status, 0, String(made.error || '') + made.stdout + made.stderr);
    const bytes = fs.readFileSync(pack);
    const other = path.join(work, 'other.bin');
    fs.writeFileSync(other, Buffer.concat([Buffer.from([bytes[0] ^ 1]), bytes.subarray(1)]));
    const short = path.join(work, 'short.bin');
    fs.writeFileSync(short, bytes.subarray(0, bytes.length - 4));
    const output = path.join(work, 'web_art_test.js');
    const preload = (file, name) => ['--preload-file', `${file.replaceAll('\\', '/')}@/${name}`];
    const compile = run(emcc, [
      'port/web/tests/web_art_test.c', 'port/web/src/web_art.c', source,
      '-Iport/web/src', '-Iport/linux/src', '-DHALO_GLES=1', '-std=gnu99', '-Wall', '-O1',
      '-sWASMFS=1', '-sFORCE_FILESYSTEM=1', '-sINITIAL_MEMORY=134217728', '-sENVIRONMENT=node', '-sEXIT_RUNTIME=1',
      ...preload(pack, 'web_art.bin'), ...preload(other, 'other.bin'), ...preload(short, 'short.bin'), '-o', output,
    ], { cwd: root, encoding: 'utf8', timeout: 180000 });
    assert.equal(compile.status, 0, String(compile.error || '') + compile.stdout + compile.stderr);
    assert.doesNotMatch(compile.stderr, /warning:/, compile.stderr);
    const result = spawnSync(process.execPath, [output], { cwd: work, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 24 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const lines = result.stdout.split(/\r?\n/);
    assert.deepEqual(lines.slice(0, 5), ['other 0', 'short 0', 'missing 0', 'loaded 1', 'removed 1'], result.stdout.slice(0, 2000) + result.stderr);

    // the files as port/assets has them
    const menus = JSON.parse(fs.readFileSync(path.join(root, 'port/assets/menus/menus.json'), 'utf8')).files;
    const seen = lines.filter((line) => line.startsWith('menu '));
    assert.equal(seen.length, menus.length - 1, 'every menu file but the logo that only the desktop menus name');
    for (const line of seen) {
      const [, name, size, sum] = line.split(' ');
      const file = fs.readFileSync(path.join(root, 'port/assets/menus', name));
      assert.deepEqual([Number(size), sum], [file.length, checksum(file)], name);
    }
    const lists = [['hud', 'layout.json'], ['titles', 'titles.json'], ['buttons', 'buttons.json'], ['hud', 'ce_layout.json'],
      ['hud', 'mcc_layout.json'], ['controller_buttons', 'buttons.json']];
    const textures = lists.flatMap(([folder, list]) => JSON.parse(fs.readFileSync(path.join(root, 'port/assets', folder, list), 'utf8'))
      .assets.map((asset) => path.join(root, 'port/assets', folder, `${asset.name}.png`)));
    const drawn = lines.filter((line) => line.startsWith('texture '));
    assert.equal(drawn.length, textures.length);
    for (const line of drawn) {
      const [, index, size, sum] = line.split(' ');
      const file = fs.readFileSync(textures[Number(index)]);
      assert.deepEqual([Number(size), sum], [file.length, checksum(file)], textures[Number(index)]);
    }
    const fonts = lines.filter((line) => line.startsWith('font '));
    assert.ok(fonts.length > 0);
    for (const line of fonts) {
      const [, name, size, sum] = line.split(' ');
      const file = fs.readFileSync(path.join(root, 'port/assets/fonts', name));
      assert.deepEqual([Number(size), sum], [file.length, checksum(file)], name);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
