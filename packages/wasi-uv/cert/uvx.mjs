import { createHash } from 'node:crypto';
import { recipeVersion, reportsVersion } from './lib/version.mjs';

const FILES = 'https://files.pythonhosted.org/packages';
export const DISTS = [
  ['charset_normalizer-3.5.2-py3-none-any.whl', 'b6b751274acb69d77b3323d6b7dbaa3c7fdfc1eb829b7eb61d262f32e1af9685',
    `${FILES}/fc/ad/d07d7862a62ffa6d79d68074d14823243dd235a77c45262acbf6adeb28bf/charset_normalizer-3.5.2-py3-none-any.whl`],
  ['idna-3.20-py3-none-any.whl', 'ab7ae7122974553370f0bdb919e1a960b2cd1bc1ef0276416d896db81c14582c',
    `${FILES}/58/a2/bb081bab032533a855d44de1d56f8e8426114ff1ba5d1f07a438a0a654f8/idna-3.20-py3-none-any.whl`],
];

export const ROOT = '/srv/uvx';
export const USER = 'uvxu';
export const NATIVE_TAG = 'py3-none-manylinux_2_17_x86_64';
export const FRENCH = "Le cœur a ses raisons que la raison ne connaît point. Ça a été écrit en français, à Paris, où l'été est très chaud.\n";
const CRASH = /panicked|wasm trap|unreachable|RuntimeError/;

export const MAKE = String.raw`
import base64, hashlib, sys, zipfile
def digest(data):
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b'=').decode()
def wheel(name, version, files, tag, entry):
    info = f'{name}-{version}.dist-info'
    files = dict(files)
    files[f'{info}/METADATA'] = f'Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n'
    purelib = 'true' if tag.endswith('-any') else 'false'
    files[f'{info}/WHEEL'] = f'Wheel-Version: 1.0\nGenerator: homescoop\nRoot-Is-Purelib: {purelib}\nTag: {tag}\n'
    files[f'{info}/entry_points.txt'] = f'[console_scripts]\n{entry}\n'
    files[f'{info}/RECORD'] = ''.join(f'{p},sha256={digest(d.encode())},{len(d.encode())}\n' for p, d in files.items()) + f'{info}/RECORD,,\n'
    with zipfile.ZipFile(f'{name}-{version}-{tag}.whl', 'w') as z:
        for p, d in files.items():
            z.writestr(zipfile.ZipInfo(p, (2026, 1, 1, 0, 0, 0)), d)
for v in ('1.0', '2.0'):
    wheel('uvxver', v, {'uvxver.py': f'def main():\n    print("uvxver {v}")\n'}, 'py3-none-any', 'uvxver = uvxver:main')
wheel('nativeonly', '1.0', {'nativeonly.py': 'def main():\n    print("nativeonly ran")\n'}, sys.argv[1], 'nativeonly = nativeonly:main')
`;

const show = (script, r) => `${script}: rc=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`;

export function checkRefusal (assert, script, r, status, pattern, why) {
  assert.doesNotMatch(r.stderr, CRASH, `${show(script, r)}\n${why}: uv's own error, not a crash`);
  assert.equal(r.status, status, `${show(script, r)}\n${why}: exit ${status}`);
  assert.match(`${r.stdout}${r.stderr}`, pattern, `${show(script, r)}\n${why}`);
}

export default async function (ctx) {
  const { run, write, assert, addUser, pty } = ctx;
  const want = recipeVersion();
  const env = { UV_CONFIG_FILE: `${ROOT}/uv.toml` };
  const user = await addUser({ name: USER });
  const home = user.home;
  const as = (script, cwd = home) => {
    console.log(`wasi-uv: ${USER}@${cwd}$ ${script}`);
    return run(['bash', '-c', script], { cwd, env, user: USER });
  };
  const ok = async (script, cwd) => {
    const r = await as(script, cwd);
    assert.doesNotMatch(r.stderr, CRASH, show(script, r));
    assert.equal(r.status, 0, show(script, r));
    return r;
  };
  const root = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/', env });
    assert.equal(r.status, 0, show(script, r));
    return r;
  };

  await root(`mkdir -p ${ROOT}/dists`);
  for (const [name, sha, url] of DISTS) {
    const res = await fetch(url);
    assert.ok(res.ok, `fetch ${name}: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, `${name} sha256`);
    await write(`${ROOT}/dists/${name}`, bytes);
  }
  await write(`${ROOT}/make.py`, MAKE);
  await root(`cd ${ROOT}/dists && python3 ${ROOT}/make.py ${NATIVE_TAG} && test -s nativeonly-1.0-${NATIVE_TAG}.whl`);
  await write(`${ROOT}/uv.toml`, `no-index = true\nfind-links = ["${ROOT}/dists"]\n`);
  await write(`${ROOT}/fr.txt`, FRENCH);

  const who = await ok('id -u; echo "$HOME"; stat -c "%a %U" "$HOME"; uv cache dir');
  assert.deepEqual(who.stdout.trim().split('\n'), [String(user.uid), home, `700 ${USER}`, `${home}/.cache/uv`], `uvx runs as ${USER}, with its 0700 home and its cache under ~/.cache/uv: ${who.stdout}`);
  reportsVersion(assert, 'uvx --version', (await ok('uvx --version')).stdout, want);

  await ok(`cp ${ROOT}/fr.txt fr.txt`);
  const minimal = await ok('uvx --from charset-normalizer normalizer --minimal fr.txt');
  assert.equal(minimal.stdout, 'utf_8\n', `normalizer --minimal on a UTF-8 French file: ${minimal.stdout}`);
  const full = await ok('uvx --from charset-normalizer normalizer fr.txt');
  assert.match(full.stdout, /"encoding": "utf_8"/, full.stdout);
  assert.match(full.stdout, /"language": "French"/, full.stdout);

  assert.match((await ok('uvx --from charset-normalizer@3.5.2 normalizer --version')).stdout, /^Charset-Normalizer 3\.5\.2 /m);
  assert.equal((await ok('uvx uvxver')).stdout, 'uvxver 2.0\n', 'uvx <tool> takes the newest version in the find-links');
  assert.equal((await ok('uvx uvxver@1.0')).stdout, 'uvxver 1.0\n', 'uvx <tool>@<version> runs that version');
  assert.equal((await ok("uvx --from 'uvxver<2' uvxver")).stdout, 'uvxver 1.0\n', 'uvx --from <requirement> runs the version it allows');
  const noVersion = 'uvx --from charset-normalizer@9.9 normalizer --version';
  checkRefusal(assert, noVersion, await as(noVersion), 1, /there is no version of charset-normalizer==9\.9/, 'a version the find-links do not have');

  const withIdna = "uvx --with idna --from charset-normalizer python -c 'import idna, charset_normalizer, sys; print(idna.__version__, charset_normalizer.__version__, sys.prefix)'";
  const [versions, prefix] = (await ok(withIdna)).stdout.trim().split('\n').pop().split(/ (?=\/)/);
  assert.equal(versions, '3.20 3.5.2', `uvx --with idna adds idna to the tool's environment: ${versions}`);
  assert.ok(prefix.startsWith(`${home}/.cache/uv/`), `uvx's tool environment is in ${USER}'s cache, ~/.cache/uv: ${prefix}`);
  const without = "uvx --from charset-normalizer python -c 'import idna'";
  checkRefusal(assert, without, await as(without), 1, /ModuleNotFoundError: No module named 'idna'/, 'without --with the environment has no idna');

  const owners = await ok(String.raw`python3 -c 'import os, sys
uid = os.getuid()
n = 0
for d, dirs, files in os.walk(os.path.expanduser("~/.cache/uv")):
    for p in [d] + [os.path.join(d, f) for f in files]:
        n += 1
        if os.lstat(p).st_uid != uid:
            print("not mine:", p)
print(n, "entries")'`);
  const count = Number(/^(\d+) entries$/m.exec(owners.stdout)?.[1] ?? 0);
  assert.ok(count > 10 && !/not mine/.test(owners.stdout), `every entry of ~/.cache/uv is ${USER}'s: ${owners.stdout}`);
  assert.match((await ok('cat ~/.cache/uv/CACHEDIR.TAG')).stdout, /^Signature: 8a477f597d28d172789f06886806bc55/);
  assert.match((await ok('uv tool list')).stderr, /^No tools installed$/m, 'uvx runs a tool without installing it');
  const other = 'UV_CACHE_DIR=/root/.cache/uv uvx --from charset-normalizer normalizer --version';
  checkRefusal(assert, other, await as(other), 2, /Failed to initialize cache at `\/root\/\.cache\/uv`[\s\S]*Permission denied/, `${USER} cannot use root's cache`);

  const argv = "uvx --from charset-normalizer python -c 'import sys; print(sys.argv[1:]); raise SystemExit(7)' \"a b\" c";
  const passed = await as(argv);
  assert.doesNotMatch(passed.stderr, CRASH, show(argv, passed));
  assert.equal(passed.stdout, "['a b', 'c']\n", `uvx passes the tool its arguments as given: ${show(argv, passed)}`);
  assert.equal(passed.status, 7, `uvx exits with the tool's exit code: ${show(argv, passed)}`);

  checkRefusal(assert, 'uvx no-such-pkg', await as('uvx no-such-pkg'), 1, /Because no-such-pkg was not found in the provided package locations and you require no-such-pkg, we can conclude that your requirements are unsatisfiable/, 'an unknown package');
  const nosuchcmd = 'uvx --from charset-normalizer nosuchcmd';
  checkRefusal(assert, nosuchcmd, await as(nosuchcmd), 1, /An executable named `nosuchcmd` is not provided by package `charset-normalizer`\.\nThe following executables are available:\n- normalizer/, 'an unknown executable');
  checkRefusal(assert, 'uvx', await as('uvx'), 2, /Provide a command to run with `uvx <command>`\./, 'uvx with no command');

  const native = await as('uvx nativeonly');
  checkRefusal(assert, 'uvx nativeonly', native, 1, /nativeonly==1\.0 has no wheels with a matching platform tag \(e\.g\., `wasi_0_0_0_wasm32`\)/, `a tool that ships only a ${NATIVE_TAG} wheel`);
  assert.match(native.stderr, /hint: Wheels are available for `nativeonly` \(v1\.0\) on the following platform: `manylinux_2_17_x86_64`/, show('uvx nativeonly', native));
  assert.doesNotMatch(native.stdout, /nativeonly ran/, show('uvx nativeonly', native));

  const t = await pty(['bash', '--norc', '-i'], {
    env,
    user: USER,
    cwd: home,
    steps: [
      { expect: '[$#] ' },
      { write: "uvx --from charset-normalizer python -c 'import time; print(\"sleep\" + \"ing\", flush=True); time.sleep(600)'\r" },
      { expect: 'sleeping', timeoutMs: 60000 },
      { sleepMs: 1000, write: '\x03' },
      { expect: '[$#] ', timeoutMs: 30000 },
      { write: 'echo "A=$?"\r' },
      { expect: 'A=[0-9]+', timeoutMs: 8000 },
      { write: 'exit 0\r' },
    ],
    timeoutMs: 60000,
  });
  assert.ok(!t.failedStep, `^C ends a running uvx and bash prints its next prompt: ${t.failedStep ? `no ${JSON.stringify(t.failedStep.expect)}` : ''} ${JSON.stringify(t.out.slice(-600))}`);
  const a = /A=(\d+)/.exec(t.out)?.[1];
  assert.equal(a, '130', `SIGINT ended the uvx (128 + 2): A=${a}`);
  const left = await root("for d in /proc/[0-9]*; do read -r s < $d/stat 2>/dev/null && echo \"$s\"; done | while read -r l; do [[ $l == *' (uv) '* || $l == *' (python'* ]] && echo \"$l\"; done; exit 0");
  assert.equal(left.stdout, '', `no uv or python is left once ^C ended the uvx: ${left.stdout}`);
  console.log(`uvx: as ${USER} under users enforce: --minimal gives utf_8 for French, @version, --with, the tool environment in ~/.cache/uv, argv and exit 7 passed through, uv's errors for an unknown package, executable and no command and for a ${NATIVE_TAG}-only tool, and ^C ends it ($? 130)`);
}
