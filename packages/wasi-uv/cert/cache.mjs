import { pythonUnderTest } from './lib/version.mjs';

const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;
export const WHEELS = { alpha: 'only alpha has this\n'.repeat(200), beta: 'only beta has this\n'.repeat(200) };
export const COMMON = 'both wheels have this\n'.repeat(200);
export const MAKE = [
  'import json, os, zipfile',
  "given = json.load(open('wheels.json'))",
  "os.makedirs('dists', exist_ok=True)",
  "for name, own in given['wheels'].items():",
  "    info = f'{name}-1.0.dist-info'",
  '    files = {',
  "        f'{name}/__init__.py': f'NAME = {name!r}\\n',",
  "        f'{name}/own.txt': own,",
  "        f'{name}/common.txt': given['common'],",
  "        f'{info}/METADATA': f'Metadata-Version: 2.1\\nName: {name}\\nVersion: 1.0\\n',",
  "        f'{info}/WHEEL': 'Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n',",
  '    }',
  "    files[f'{info}/RECORD'] = ''.join(f'{f},,\\n' for f in [*files, f'{info}/RECORD'])",
  "    with zipfile.ZipFile(f'dists/{name}-1.0-py3-none-any.whl', 'w') as z:",
  '        for f, text in files.items():',
  '            z.writestr(f, text)',
  '',
].join('\n');
export const TREE = [
  'import hashlib, json, os, sys',
  'top = sys.argv[1]',
  'found = {}',
  'for folder, _, files in os.walk(top):',
  '    for f in files:',
  "        if not f.endswith('.pyc'):",
  '            path = os.path.join(folder, f)',
  "            data = open(path, 'rb').read()",
  '            found[os.path.relpath(path, top)] = hashlib.sha256(data).hexdigest()',
  'print(json.dumps(found, sort_keys=True))',
  '',
].join('\n');
export const LINKS = [
  'import glob, json, os, sys',
  "buckets = glob.glob(sys.argv[1] + '/files-v*')",
  'links = [os.stat(os.path.join(folder, f)).st_nlink for b in buckets for folder, _, files in os.walk(b) for f in files]',
  'print(json.dumps(sorted(links) if buckets else None))',
  '',
].join('\n');
export const EMPTY_SHARDS = [
  'import glob, os, shutil, sys',
  'cache = sys.argv[1]',
  "for d in glob.glob(cache + '/archive-v*') + glob.glob(cache + '/wheels-v*'):",
  '    shutil.rmtree(d)',
  "for shard in glob.glob(cache + '/files-v*/*'):",
  '    for f in os.listdir(shard):',
  '        os.unlink(os.path.join(shard, f))',
  '    os.chmod(shard, 0o555)',
  '',
].join('\n');
export const USER = 'uvhu';
export const NAME_BEFORE_0_14 = 'content-addressed-cache';
export const LINK_COUNT = 'uv counts the hard links of the files its cache shares';
export const SHARED = "uv's cache shares files between wheels since 0.14.0; an older uv keeps each wheel's own";

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

function passed (assert, script, r, why) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own output, not a crash`);
  assert.equal(r.status, 0, `${show(script, r)}\n${why}`);
}

export function checkPruned (assert, script, r) {
  passed(assert, script, r, LINK_COUNT);
}

export function checkCleaned (assert, script, r) {
  passed(assert, script, r, LINK_COUNT);
  assert.match(r.stderr, /^Removed \d+ files?/m, `${show(script, r)}\nuv removes alpha from the cache`);
}

export function checkShares (assert, where, r) {
  assert.equal(r.status, 0, show(where, r));
  assert.ok(JSON.parse(r.stdout)?.length, `${show(where, r)}\nthe cache shares files`);
}

export function checkSharedFiles (assert, where, r, want) {
  assert.equal(r.status, 0, show(where, r));
  const links = JSON.parse(r.stdout);
  assert.notEqual(links, null, `${show(where, r)}\n${SHARED}`);
  assert.deepEqual(links, want, `${show(where, r)}\nthe files the cache shares, each with its hard links, and none where hard links are not possible`);
}

export function checkDenied (assert, script, r) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\nuv's own error, not a crash`);
  assert.notEqual(r.status, 0, `${show(script, r)}\nuv reports a cache it may not write to`);
  assert.match(r.stderr, /Permission denied/, show(script, r));
  assert.doesNotMatch(r.stderr, /^Installed /m, `${show(script, r)}\nuv installs nothing`);
}

export function checkSame (assert, what, before, after) {
  assert.equal(before.status, 0, show(what, before));
  assert.equal(after.status, 0, show(what, after));
  const files = JSON.parse(before.stdout);
  for (const f of ['alpha/own.txt', 'alpha/common.txt', 'beta/own.txt', 'beta/common.txt']) assert.ok(files[f], `${show(what, before)}\nthe environment has ${f}`);
  assert.deepEqual(JSON.parse(after.stdout), files, `${what}: uv's cache commands change no file of an installed environment`);
}

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const { minor } = await pythonUnderTest(read);
  const sh = (script, env = {}) => {
    console.log(`wasi-uv: /home/uvh$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX; ${script}`], { cwd: '/home/uvh', env: { UV_CONFIG_FILE: '/home/uvh.toml', ...env } });
  };
  const ok = async (script, env) => {
    const r = await sh(script, env);
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  assert.equal((await run(['mkdir', '-p', '/home/uvh'], { cwd: '/home' })).status, 0);
  await write('/home/uvh.toml', 'no-index = true\nfind-links = ["/home/uvh/dists"]\n');
  await write('/home/uvh/wheels.json', JSON.stringify({ wheels: WHEELS, common: COMMON }));
  await write('/home/uvh/make.py', MAKE);
  await write('/home/uvh/tree.py', TREE);
  await write('/home/uvh/links.py', LINKS);
  await ok('python3 make.py');

  const names = Object.keys(WHEELS);
  const works = (venv) => ok(`${venv}/bin/python -c 'import alpha, beta; print(alpha.NAME, beta.NAME)'`);
  const installed = (venv) => sh(`python3 tree.py ${venv}/lib/python${minor}/site-packages`);
  const all = async (venvs) => {
    const listings = [];
    for (const venv of venvs) listings.push(await installed(venv));
    return listings;
  };

  let plain;
  for (const { cache, hardlinks, features, second, atOnce } of [
    { cache: '/dev/shm/uvh-named', hardlinks: true, features: NAME_BEFORE_0_14 },
    { cache: '/dev/shm/uvh', hardlinks: true },
    { cache: '/home/uvh/cache', hardlinks: false },
    { cache: '/home/uvh/second', hardlinks: false, second: '/dev/shm/uvh-files' },
    { cache: '/home/uvh/at-once', hardlinks: false, atOnce: true },
    { cache: '/dev/shm/uvh-at-once', hardlinks: true, atOnce: true },
  ]) {
    const env = { UV_CACHE_DIR: cache, ...(features ? { UV_PREVIEW_FEATURES: features } : {}) };
    const venvs = ['copied', 'linked'].map((v) => `${cache.slice(1).replaceAll('/', '-')}-${v}`);
    const install = venvs.map((venv) => `uv pip install --python ${venv} ${venv.endsWith('linked') ? '--link-mode symlink ' : ''}${names.join(' ')}`);
    if (second) await ok(`mkdir ${cache} && cp -r ${second} ${cache}/$(basename /dev/shm/uvh/files-v*)`);
    for (const venv of venvs) await ok(`uv venv -q ${venv}`, env);
    if (atOnce) await ok(`${install[0]} & first=$!; ${install[1]}; second=$?; wait $first && test $second = 0`, env);
    else for (const script of install) await ok(script, env);
    const before = await all(venvs);
    plain ??= before[0];
    before.forEach((listing, i) => checkSame(assert, `${venvs[i]} next to the first environment`, plain, listing));
    const shared = `python3 links.py ${cache}`;
    const links = await sh(shared);
    if (features) checkShares(assert, shared, links);
    else checkSharedFiles(assert, shared, links, hardlinks ? [2, 2, 3] : second ? [1, 1, 1] : []);
    if (cache === '/dev/shm/uvh') await ok(`cp -r ${cache}/files-v* /dev/shm/uvh-files`);

    const prune = 'uv cache prune';
    checkPruned(assert, prune, await sh(prune, env));
    (await all(venvs)).forEach((after, i) => checkSame(assert, `${venvs[i]} after ${prune}`, before[i], after));
    checkSharedFiles(assert, `after ${prune}: ${shared}`, await sh(shared), hardlinks ? [2, 2, 3] : []);

    const again = `uv pip install --python ${venvs[0]} --offline --reinstall ${names.join(' ')}`;
    await ok(again, env);
    checkSame(assert, `${venvs[0]} after ${again}`, before[0], await installed(venvs[0]));

    const clean = 'uv cache clean alpha';
    await ok(`rm -r ${venvs[1]}`);
    checkCleaned(assert, clean, await sh(clean, env));
    checkSame(assert, `${venvs[0]} after ${clean}`, before[0], await installed(venvs[0]));
    checkSharedFiles(assert, `after ${clean}: ${shared}`, await sh(shared), hardlinks ? [2, 2] : []);

    await ok(again, env);
    checkSame(assert, `${venvs[0]} after ${clean} and ${again}`, before[0], await installed(venvs[0]));
    assert.equal((await works(venvs[0])).stdout, 'alpha beta\n');
    if (cache === '/dev/shm/uvh') continue;
    await ok('uv cache clean', env);
    assert.equal((await works(venvs[0])).stdout, 'alpha beta\n', 'the environment works without a cache');
  }

  await ctx.addUser({ name: USER });
  await write('/home/uvh/empty.py', EMPTY_SHARDS);
  const mine = (script) => {
    console.log(`wasi-uv: ${USER}$ ${script}`);
    return run(['bash', '-c', `unset VIRTUAL_ENV CONDA_PREFIX; ${script}`], { cwd: '/tmp', user: USER, env: { UV_CONFIG_FILE: '/home/uvh.toml', UV_CACHE_DIR: `/dev/shm/${USER}` } });
  };
  const venv = `/tmp/${USER}-venv`;
  const add = `uv pip install --python ${venv} --reinstall alpha`;
  for (const script of [`uv venv -q ${venv}`, add, `python3 /home/uvh/empty.py /dev/shm/${USER}`]) {
    const r = await mine(script);
    assert.equal(r.status, 0, show(script, r));
  }
  checkDenied(assert, add, await mine(add));
  const left = await mine(`${venv}/bin/python -c 'import alpha; print(alpha.NAME)' && python3 /home/uvh/links.py /dev/shm/${USER}`);
  assert.equal(left.stdout, 'alpha\n[]\n', `${show(add, left)}\nthe environment still works and the cache has no part of a file`);
  console.log('cache: uv cache prune and uv cache clean of one package empty the shared files (since uv 0.14.0) and change no installed environment; the cache shares files only where hard links are possible');
}
