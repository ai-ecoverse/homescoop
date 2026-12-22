import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeRecipes, loadExceptions, negativeSpecs, planCertVersion, recipeVersion, rewriteLine } from '../refresh-cert-version.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();
const bumped = (version) => (/^\d+(?:\.\d+)*$/.test(version) ? version.split('.').map((n, i, all) => (i === all.length - 1 ? String(Number(n) + 1) : n)).join('.') : `${version}9`);
const move = (line, from, to, over = {}) => {
  const { text, spots } = rewriteLine(line, { name: 'tool', from, to, ...over });
  return { text, moved: spots.filter((s) => s.moves).length, kept: spots.filter((s) => !s.moves).map((s) => s.why) };
};

function problems(dir, recipes, exceptions) {
  const out = [];
  for (const { name, version } of recipes) {
    const mine = exceptions[name] ?? [];
    const { rows } = planCertVersion(dir, name, version, bumped(version), mine);
    const byNegative = new Set(negativeSpecs(dir, name).filter((f) => !mine.some((e) => e.negatives && f === `packages/${name}/${e.file}`)));
    for (const r of rows) {
      if (r.moves && byNegative.has(r.file)) out.push(`${r.file}:${r.line} names ${version}, and cert/meta.json's negatives run it on an older release: take ctx.installed[0].homescoop.upstream (docs/ci-cert.md)`);
      if (!r.moves && r.kind !== 'checklist' && ['unsure', 'file type'].includes(r.why)) out.push(`${r.file}:${r.line} names ${version} where refresh-cert-version.mjs can't move it (${r.why}): take ctx.installed[0].homescoop.upstream, or add the line to scripts/cert-version-exceptions.json with a reason`);
    }
  }
  return out;
}

test('a bump of any recipe moves every mention of its version in its specs and tests, but for the listed exceptions', () => {
  const recipes = activeRecipes(root);
  assert.ok(recipes.length > 100, String(recipes.length));
  assert.ok(recipes.every((r) => r.version), JSON.stringify(recipes.filter((r) => !r.version)));
  assert.deepEqual(problems(root, recipes, loadExceptions(root)), []);
});

test('each exception has a reason and still matches a line with the version, or a spec that a negative runs', () => {
  const versions = new Map(activeRecipes(root).map((r) => [r.name, r.version]));
  for (const [name, list] of Object.entries(loadExceptions(root))) {
    assert.ok(versions.has(name), `${name} has no active recipe`);
    for (const e of list) {
      const where = `${name}: ${JSON.stringify(e)}`;
      assert.ok(e.why?.length > 20, where);
      assert.notEqual(Boolean(e.text), Boolean(e.negatives), `${where}: either text or negatives`);
      const file = `packages/${name}/${e.file}`;
      const { rows } = planCertVersion(root, name, versions.get(name), 'next', [e]);
      const used = e.text ? rows.some((r) => r.file === file && r.why === 'exception') : negativeSpecs(root, name).includes(file) && rows.some((r) => r.file === file && r.moves);
      assert.ok(used, `${where} matches nothing any more; drop it`);
    }
  }
});

const WHOLE = {
  132: [
    "  assert.equal(size, 1320, 'bytes');",
    "  assert.equal(sha, '9f132ab4c132', 'sha256');",
    "  assert.equal(r.stdout, '132 KiB\\n');",
    "  assert.equal(r.stdout, '2026-132\\n');",
    "  assert.equal(r.stdout, '1.132\\n');",
    "  assert.equal(r.stdout, '132.5\\n');",
    "  assert.equal(r.stdout, '132,000\\n');",
    "  assert.equal(r.stdout, 'tool version 1132\\n');",
    "  assert.equal(r.stdout, 'tool version 132nd\\n');",
  ],
  48: ["  assert.equal(r.stdout, '4811.0TinyCore15');", '  const total = 48;', "  assert.equal(r.stdout, '14:48:02\\n');", "  assert.equal(r.stdout, 'tool version 48.1\\n');"],
  9.4: [
    "  assert.equal(r.stdout, '19.4\\n');",
    "  assert.equal(r.stdout, '9.40\\n');",
    "  assert.equal(r.stdout, '9.4.1\\n');",
    "  assert.equal(r.stdout, '1.9.4\\n');",
    '  assert.match(r.stdout, /1\\.9\\.4/);',
    '  assert.match(r.stdout, /9\\.4\\.1/);',
    "  assert.equal(r.stdout, '9.4 MiB\\n');",
    "  assert.equal(r.stdout, '9.4%\\n');",
    "  assert.equal(r.stdout, '9.4s\\n');",
    "  assert.equal(r.stdout, '12:9.4\\n');",
    "  assert.equal(r.stdout, '2026-9.4\\n');",
    "  assert.equal(r.stdout, '9.4-2026\\n');",
    "  assert.equal(r.stdout, '0x9.4p3\\n');",
    '  const limit = 9.4;',
    '  assert.deepEqual(row, [9.4, 1]);',
  ],
  '2024-07': ["  assert.equal(r.stdout, '2024-07-15\\n');", "  assert.equal(r.stdout, '2024-071\\n');", "  assert.equal(r.stdout, '12024-07\\n');"],
  '2.8.1': ["  assert.equal(r.stdout, '2.8.10\\n');", "  assert.equal(r.stdout, '12.8.1\\n');", "  assert.equal(r.stdout, '2.8.1.3\\n');", "  assert.equal(r.stdout, 'a2.8.1\\n');"],
};

test('only the whole version is replaced: longer numbers, dates, sizes and hashes stay as they are', () => {
  for (const [from, lines] of Object.entries(WHOLE)) {
    for (const line of lines) {
      const r = move(line, from, '7.7.7');
      assert.equal(r.text, line);
      assert.equal(r.moved, 0, line);
    }
  }
});

test('a number that may be the version, but may not, stays and is reported as unsure', () => {
  for (const [line, from] of [
    ['  const total = 48;', '48'],
    ["  assert.equal(r.stdout, 'revision 132\\n');", '132'],
    ['  const limit = 9.4;', '9.4'],
    ["  assert.equal(r.stdout, '9.4 MiB\\n');", '9.4'],
    ["  assert.equal(r.stdout, '2026-9.4\\n');", '9.4'],
    ["  assert.equal(r.stdout, 'a2.8.1\\n');", '2.8.1'],
  ]) {
    const r = move(line, from, '7.7.7');
    assert.equal(r.text, line);
    assert.deepEqual(r.kept, ['unsure'], line);
  }
});

const MOVES = [
  ["  assert.equal(ver.stdout, '0.28.2\\n');", '0.28.2', '0.28.3', "  assert.equal(ver.stdout, '0.28.3\\n');"],
  ['  assert.match(ver.stdout, /^file-5\\.46$/m);', '5.46', '5.48', '  assert.match(ver.stdout, /^file-5\\.48$/m);'],
  ["  await exp('patch --version | head -1', 0, 'GNU patch 2.8\\n');", '2.8', '2.8.1', "  await exp('patch --version | head -1', 0, 'GNU patch 2.8.1\\n');"],
  ['  assert.match(r.stdout, /^m4-1\\.4\\.20\\.tar\\.xz/);', '1.4.20', '1.4.21', '  assert.match(r.stdout, /^m4-1\\.4\\.21\\.tar\\.xz/);'],
  ["  steps: [{ expect: 'nano 8\\\\.7\\\\.1, PID' }],", '8.7.1', '9.0', "  steps: [{ expect: 'nano 9\\\\.0, PID' }],"],
  ["  assert.equal(r.stdout, 'a\\nv0.23.5 [-git]\\n1.0\\n');", '0.23.5', '0.24.0', "  assert.equal(r.stdout, 'a\\nv0.24.0 [-git]\\n1.0\\n');"],
  ['  assert.match(marker, /^tool 0\\.8\\.6 \\(@x\\/tool 0\\.8\\.6-\\d+\\)$/);', '0.8.6', '0.9.0', '  assert.match(marker, /^tool 0\\.9\\.0 \\(@x\\/tool 0\\.9\\.0-\\d+\\)$/);'],
  ["  assert.equal(await perl('$^V'), '/usr/lib/perl5/5.42.0/x v5.42.0\\n');", '5.42.0', '5.42.1', "  assert.equal(await perl('$^V'), '/usr/lib/perl5/5.42.1/x v5.42.1\\n');"],
  ['  check(/^clang version 24\\.0\\.0git/.test(r.out));', '24.0.0', '25.0.0', '  check(/^clang version 25\\.0\\.0git/.test(r.out));'],
  ['  assert.match(r.stdout, /^tool 668 \\(POSIX\\)$/m);', '668', '692', '  assert.match(r.stdout, /^tool 692 \\(POSIX\\)$/m);'],
  ['  assert.match(r.stdout, new RegExp(`^${t} version 132\\\\b`));', '132', '133', '  assert.match(r.stdout, new RegExp(`^${t} version 133\\\\b`));'],
  ["  assert.equal(v.stdout, 'picocom v2024-07\\n');", '2024-07', '2026-01', "  assert.equal(v.stdout, 'picocom v2026-01\\n');"],
  ["  assert.equal(v.stdout, 'websocat 4.0.0-alpha3\\n');", '4.0.0-alpha3', '4.0.0', "  assert.equal(v.stdout, 'websocat 4.0.0\\n');"],
];

test('the version moves in strings, regular expressions, paths and file names, with its dots spelled as they were', () => {
  for (const [line, from, to, want] of MOVES) {
    const r = move(line, from, to);
    assert.equal(r.text, want);
    assert.deepEqual(r.kept, [], line);
    assert.equal(move(want, from, to).text, want, 'a second run changes nothing');
  }
});

test('comments, packaging revisions and prose about another build stay', () => {
  for (const [line, from, why] of [
    [' * Expected outputs come from tool 2.47 on the host.', '2.47', ['comment']],
    ['  // Missing file: rc 0 (as tool 2.47).', '2.47', ['comment']],
    ['  const a = 1; // since 2.47', '2.47', ['comment']],
    ["  assert.ok(ok, 'the lock is gone (2.4.9-13: left behind)');", '2.4.9', []],
    ["  same(out, PLAIN, 'the link as native 2.3.2 prints it');", '2.3.2', ['prose']],
    ["  assert.deepEqual(wrong, [], `differs from Linux numpy 2.5.4 in ${n} rows`);", '2.5.4', ['prose']],
  ]) {
    const r = move(line, from, '7.7.7');
    assert.equal(r.text, line);
    assert.deepEqual(r.kept, why, line);
  }
});

test('a golden file moves only where the version follows the tool, so an input with the same number stays', () => {
  const at = (line) => move(line, '1.36.12', '1.37.0', { name: 'wasi-protoc-gen-go', kind: 'golden' });
  assert.equal(at('// \tprotoc-gen-go v1.36.12').text, '// \tprotoc-gen-go v1.37.0');
  for (const line of ['require example.test/dep v1.36.12', '{"version":"1.36.12"}']) assert.deepEqual([at(line).text, at(line).kept], [line, ['unsure']]);
});

test("a checklist line moves where it says what a command prints, and stays where it's history", () => {
  const at = (line, from) => move(line, from, '7.7.7', { kind: 'checklist' });
  assert.equal(at('    "gpg --version: GnuPG 2.4.9, libgcrypt 1.12.4",', '2.4.9').text, '    "gpg --version: GnuPG 7.7.7, libgcrypt 1.12.4",');
  assert.equal(at('    "php -v is \'PHP 8.5.13 (cli) (built: Nov 17 2026 14:30:51) (NTS)\', Zend Engine v4.5.13 and Zend OPcache v8.5.13",', '8.5.13').text, '    "php -v is \'PHP 7.7.7 (cli) (built: Nov 17 2026 14:30:51) (NTS)\', Zend Engine v4.5.13 and Zend OPcache v7.7.7",');
  assert.equal(at('    "buf --version \\u2192 1.73.0",', '1.73.0').text, '    "buf --version \\u2192 7.7.7",');
  assert.equal(at('    "the package is PyPI\'s six-1.17.0-py2.py3-none-any.whl",', '1.17.0').text, '    "the package is PyPI\'s six-7.7.7-py2.py3-none-any.whl",');
  for (const line of ['    "5.1.0-1: import bcrypt 5.1.0 built from source",', '    "the output of native bcrypt 5.1.0",', '    "import checks what 5.1.0\'s salt split refuses",', '    "a salt with a fourth field (5.1.0)",']) {
    assert.deepEqual([at(line, '5.1.0').text, at(line, '5.1.0').kept], [line, ['prose']]);
  }
});

test('the moved check still proves the version: the new release passes it, the old one and any other fail', () => {
  const say = { xz: (v) => `xz (XZ Utils) ${v}\nliblzma ${v}\n`, okf: (v) => `{"version":"${v}"}`, file: (v) => `file-${v}\nmagic file from /m\n` };
  for (const [tool, from, to, line] of [
    ['xz', '5.8.4', '5.8.5', 'assert.match(out, /^xz \\(XZ Utils\\) 5\\.8\\.4\\n/, out);'],
    ['okf', '0.6.0', '0.7.0', "assert.equal(JSON.parse(out).version, '0.6.0', out);"],
    ['file', '5.46', '5.48', 'assert.match(out, /^file-5\\.46$/m);'],
  ]) {
    const passes = (code, version) => {
      try {
        new Function('assert', 'out', code)(assert, say[tool](version));
        return true;
      } catch (e) {
        assert.equal(e.code, 'ERR_ASSERTION');
        return false;
      }
    };
    const now = move(line, from, to).text;
    assert.deepEqual([passes(line, from), passes(line, to)], [true, false], `${tool}: the bump fails the unmoved line`);
    assert.deepEqual([passes(now, to), passes(now, from), passes(now, bumped(to))], [true, false, false], tool);
  }
});

function repo(t, { from = '1.2.0', to = '1.3.0', files }) {
  const dir = mkdtempSync(join(tmpdir(), 'cert-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(root, 'scripts/refresh-cert-version.mjs'), join(dir, 'scripts/refresh-cert-version.mjs'));
  writeFileSync(join(dir, 'scripts/cert-version-exceptions.json'), '{"fx":[{"file":"cert/b.mjs","text":"Windows","why":"another product with the same number"}]}\n');
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const recipe = (v) => `name: fx\nversion: "${v}"\nsource:\n  version: "9"\n`;
  put('packages/fx/recipe.yaml', recipe(from));
  for (const [path, text] of Object.entries(files)) put(`packages/fx/${path}`, text);
  git(dir, 'init', '-q');
  git(dir, 'add', '--', 'packages', 'scripts');
  git(dir, 'commit', '-qm', 'base');
  put('packages/fx/recipe.yaml', recipe(to));
  const run = (...args) => {
    const r = spawnSync(process.execPath, ['scripts/refresh-cert-version.mjs', ...args], { cwd: dir, encoding: 'utf8', env: { ...env, RECIPE_SHA_BASE: 'HEAD' } });
    return { status: r.status, lines: `${r.stdout}${r.stderr}`.trim().split('\n') };
  };
  const changed = () => git(dir, 'status', '--porcelain').split('\n').map((l) => l.trim().split(' ').pop()).filter((f) => f !== 'packages/fx/recipe.yaml');
  return { dir, put, run, changed, recipe, read: (path) => readFileSync(join(dir, 'packages/fx', path), 'utf8') };
}

const META = `${JSON.stringify({ harness: 'slicc-kernel', source: 'fx --version 1.2.0', checklist: ['fx --version is 1.2.0', '1.2.0-1: fx --version is 1.2.0'], negatives: [{ version: '1.2.0-1', specs: ['a.mjs'], expect: 'version 1.2.0' }] }, null, 2)}\n`;

test('the command moves the version from the base recipe to the one in the tree, and names each line it moved or left', (t) => {
  const r = repo(t, {
    files: {
      'cert/a.mjs': "assert.equal(v, '1.2.0');\n// 1.2.0\n",
      'cert/b.mjs': "assert.match(v, /Windows 1\\.2\\.0/);\n",
      'cert/NEGATIVE.md': '1.2.0\n',
      'cert/meta.json': META,
      'cert/blob.mjs': "\0'1.2.0'",
      'test/run.sh': 'test "$v" = 1.2.0\n',
      'test/fixtures/golden/x.go': '// fx v1.2.0\n',
      'test/package-lock.json': '{"version":"1.2.0"}\n',
    },
  });
  const got = r.run('fx');
  assert.equal(got.status, 0, got.lines.join('\n'));
  assert.deepEqual(got.lines, [
    "cert-version: moved packages/fx/cert/a.mjs:1: assert.equal(v, '1.2.0');",
    'cert-version: moved packages/fx/cert/meta.json:5: "fx --version is 1.2.0",',
    'cert-version: moved packages/fx/test/fixtures/golden/x.go:1: // fx v1.2.0',
    'cert-version: left packages/fx/cert/a.mjs:2 (comment): // 1.2.0',
    'cert-version: left packages/fx/cert/b.mjs:1 (exception): assert.match(v, /Windows 1\\.2\\.0/);',
    'cert-version: left packages/fx/cert/meta.json:6 (prose): "1.2.0-1: fx --version is 1.2.0"',
    'cert-version: left packages/fx/test/run.sh:1 (file type): test "$v" = 1.2.0',
    'cert-version: PASS fx: 1.2.0 → 1.3.0: 3 mentions moved in 3 files, 4 mentions left (above)',
  ]);
  assert.deepEqual(r.changed(), ['packages/fx/cert/a.mjs', 'packages/fx/cert/meta.json', 'packages/fx/test/fixtures/golden/x.go']);
  assert.equal(r.read('cert/a.mjs'), "assert.equal(v, '1.3.0');\n// 1.2.0\n");
  assert.equal(r.read('cert/meta.json'), META.replace('"fx --version is 1.2.0"', '"fx --version is 1.3.0"'), 'only the checklist line; negatives and the rest stay');
  assert.match(r.run('fx').lines.at(-1), /: NOTHING CHANGED, although cert\/ or test\/ has 4 mentions of 1\.2\.0 \(above\)/, 'a second run moves nothing');
});

test('it says so when it changes nothing although the version is there, and when the version is nowhere', (t) => {
  const there = repo(t, { from: '48', to: '49', files: { 'cert/a.mjs': 'assert.equal(revision, 48);\n' } });
  const got = there.run('fx');
  assert.equal(got.status, 0);
  assert.deepEqual(got.lines, [
    'cert-version: left packages/fx/cert/a.mjs:1 (unsure): assert.equal(revision, 48);',
    'cert-version: PASS fx: 48 → 49: NOTHING CHANGED, although cert/ or test/ has 1 mention of 48 (above); if the cert fails on the version, edit those lines by hand',
  ]);
  assert.deepEqual(there.changed(), []);
  const nowhere = repo(t, { files: { 'cert/a.mjs': 'assert.equal(v, ctx.installed[0].homescoop.upstream);\n' } });
  assert.deepEqual(nowhere.run('fx').lines, ['cert-version: PASS fx: 1.2.0 → 1.3.0: nothing to change: no line in cert/ or test/ names 1.2.0']);
});

test('no new upstream, a new recipe, and what makes it fail', (t) => {
  const r = repo(t, { to: '1.2.0', files: { 'cert/a.mjs': "'1.2.0'\n" } });
  assert.deepEqual(r.run('fx'), { status: 0, lines: ['cert-version: PASS fx: still 1.2.0, as on HEAD'] });
  r.put('packages/new/recipe.yaml', 'name: new\nversion: 1.0.0 # first\n');
  assert.deepEqual(r.run('new'), { status: 0, lines: ['cert-version: PASS new: HEAD has no version of it, so there is none to replace'] });
  r.put('packages/bad/recipe.yaml', 'name: bad\n');
  assert.deepEqual(r.run('bad'), { status: 1, lines: ['cert-version: FAIL bad: packages/bad/recipe.yaml has no version. Nothing was written.'] });
  assert.deepEqual(r.run('nope'), { status: 1, lines: ['cert-version: FAIL nope: no packages/nope/recipe.yaml. Nothing was written.'] });
  const gone = spawnSync(process.execPath, ['scripts/refresh-cert-version.mjs', 'fx'], { cwd: r.dir, encoding: 'utf8', env: { ...env, RECIPE_SHA_BASE: 'gone' } });
  assert.equal(gone.status, 1);
  assert.equal(gone.stdout, 'cert-version: FAIL fx: no commit gone to read the old version from (RECIPE_SHA_BASE). Nothing was written.\n');
  for (const args of [[], ['fx', 'new'], ['--list', 'fx'], ['--nope']]) assert.equal(r.run(...args).status, 2, args.join(' '));
});

test('--list prints each line that a bump would move, with totals', (t) => {
  const r = repo(t, { to: '1.2.0', files: { 'cert/a.mjs': "'1.2.0' + '1.2.0'\n", 'cert/meta.json': META, 'test/fixtures/x.txt': 'fx 1.2.0\n' } });
  r.put('packages/old/recipe.yaml', 'name: old\nbuilder: retired\nversion: "3.0.0"\n');
  r.put('packages/old/cert/a.mjs', "'3.0.0'\n");
  assert.deepEqual(r.run('--list'), {
    status: 0,
    lines: [
      "spec packages/fx/cert/a.mjs:1 1.2.0: '1.2.0' + '1.2.0'",
      "spec packages/fx/cert/a.mjs:1 1.2.0: '1.2.0' + '1.2.0'",
      'checklist packages/fx/cert/meta.json:5 1.2.0: "fx --version is 1.2.0",',
      'golden packages/fx/test/fixtures/x.txt:1 1.2.0: fx 1.2.0',
      'specs and tests: 2 lines, 2 files, 1 packages',
      'cert/meta.json checklists: 1 lines, 1 files, 1 packages',
    ],
  });
});

test('NEGATIVE: the check fails for a mention the refresh is not sure about, one in a file it does not write, and a spec that a negative runs', (t) => {
  const r = repo(t, { to: '1.2.0', files: { 'cert/a.mjs': "assert.equal(v, '1.2.0');\n", 'cert/c.mjs': "assert.equal(v, 'x1.2.0');\n", 'cert/meta.json': META, 'test/run.sh': 'test "$v" = 1.2.0\n' } });
  const recipes = activeRecipes(r.dir);
  assert.deepEqual(recipes, [{ name: 'fx', version: '1.2.0' }]);
  const found = problems(r.dir, recipes, {});
  assert.deepEqual(found.map((p) => p.replace(/: take .*/, '')), [
    "packages/fx/cert/a.mjs:1 names 1.2.0, and cert/meta.json's negatives run it on an older release",
    "packages/fx/cert/c.mjs:1 names 1.2.0 where refresh-cert-version.mjs can't move it (unsure)",
    "packages/fx/test/run.sh:1 names 1.2.0 where refresh-cert-version.mjs can't move it (file type)",
  ]);
  const excused = { fx: [{ file: 'cert/a.mjs', negatives: true }, { file: 'cert/c.mjs', text: 'x1.2.0' }, { file: 'test/run.sh', text: '"$v"' }] };
  assert.deepEqual(problems(r.dir, recipes, excused), []);
});

test("NEGATIVE: with its version written in, connect-go's generate.mjs fails the check, since its negative runs it on 1.21.0-1", (t) => {
  const dir = 'packages/wasi-protoc-gen-connect-go';
  const spec = readFileSync(join(root, dir, 'cert/generate.mjs'), 'utf8');
  const now = 'assert.equal(v.stdout.trim(), ctx.installed[0].homescoop.upstream);';
  assert.ok(spec.includes(now));
  const r = repo(t, { from: '1.21.0', to: '1.21.0', files: { 'cert/generate.mjs': spec.replace(now, "assert.equal(v.stdout.trim(), '1.21.0');"), 'cert/meta.json': readFileSync(join(root, dir, 'cert/meta.json'), 'utf8') } });
  assert.match(problems(r.dir, activeRecipes(r.dir), {}).join('\n'), /^packages\/fx\/cert\/generate\.mjs:27 names 1\.21\.0, and cert\/meta\.json's negatives run it on an older release/);
});

test('recipeVersion reads the top-level version only', () => {
  assert.equal(recipeVersion('name: x\nsources:\n  y:\n    version: "2"\nversion: "1.2"\n'), '1.2');
  assert.equal(recipeVersion("version: '1.2' # x\n"), '1.2');
  assert.equal(recipeVersion('sources:\n  version: "2"\n'), null);
});
