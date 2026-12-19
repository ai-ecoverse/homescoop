import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findLimit } from '../browser-cert/compat.mjs';

const limits = JSON.parse(readFileSync(new URL('../browser-cert/known-limits.json', import.meta.url), 'utf8')).limits;
const PKG = '@ai-ecoverse/wasm-coreutils';
const facts = (o) => ({ package: PKG, recipe: 'coreutils', kernel: '1.203.20', version: '9.12.0-17', users: 'enforce', ...o });

test("known-limits: coreutils' [ has no known-limit any more, so the base sweep holds it to rc 0 (slicc-kernel#530, fixed in 1.88.0)", () => {
  for (const kernel of ['1.88.0', '1.100.4', '1.203.20']) {
    for (const users of ['report', 'enforce']) {
      for (const version of ['9.12.0-16', '9.12.0-17']) {
        const f = facts({ spec: 'base-sweep', case: '[', rc: 127, kernel, users, version });
        assert.equal(findLimit(limits, f), null, `[ rc 127 on slicc-kernel ${kernel}, users ${users}, ${version}`);
      }
    }
  }
});

test('known-limits: mv --exchange is the one option wasm-coreutils cannot run, documented for cert/limits.mjs with the message of #2430; split --filter and sort --compress-program are not limits since 9.12.0-18 (#2433)', () => {
  const mine = limits.filter((l) => l.package === PKG && l.spec === 'limits.mjs' && l.option);
  assert.deepEqual(mine.map((l) => l.option), ['mv --exchange']);
  const [l] = mine;
  const line = "mv: cannot exchange 'a' and 'b': Not supported";
  assert.match(line, new RegExp(l.case, 'm'), l.case);
  assert.doesNotMatch(`${line} (extra)`, new RegExp(l.case, 'm'), 'the case is anchored');
  assert.equal(l.rc, 1);
  assert.equal(l.kernel, '*');
  assert.equal(l.version, undefined, 'mv --exchange fails on every version');
  assert.match(l.issue, /^ai-ecoverse\/homescoop#\d+$/);
  assert.ok(l.why);
  for (const text of [
    'split: failed to run command: "/bin/sh -c cat > $FILE": Function not implemented',
    "sort: could not run compress program 'cat': Function not implemented",
  ]) {
    const documented = limits.filter((x) => x.package === PKG && x.option && new RegExp(x.case, 'm').test(text));
    assert.deepEqual(documented, [], `no option entry documents ${text}`);
  }
});

const FAILS = {
  split: "split --filter=CMD exits 0 (homescoop#2433): split -l 5 --filter='cat > $FILE' in: rc=1\n--- stderr\nsplit: failed to run command: \"/bin/sh -c cat > $FILE\": Function not implemented",
  sort: "sort --compress-program=gzip prints nothing on stderr (homescoop#2433): sort -S 1 --compress-program=gzip -o out in: rc=0\n--- stderr\nsort: could not run compress program 'gzip': Function not implemented",
  nod: 'sort --compress-program=cat, which has no -d, fails when sort reads a temp file back (homescoop#2433): sort -S 1 --compress-program=cat: rc=0',
  mv: "mv --exchange exits 1, as scripts/browser-cert/known-limits.json says: mv --exchange a b: rc=0",
  documented: 'scripts/browser-cert/known-limits.json documents exactly the options limits.mjs runs as limits',
};

test('known-limits: a failing cert/limits.mjs is never excused on 9.12.0-18 and later', () => {
  for (const version of ['9.12.0-18', '9.12.0-19', '9.13.0-1']) {
    for (const [row, text] of Object.entries(FAILS)) {
      assert.equal(findLimit(limits, facts({ spec: 'limits.mjs', version, text })), null, `${version} ${row}`);
    }
  }
});

test("known-limits: cert/limits.mjs's split and sort rows fail 9.12.0-17 and older, whose gnulib posix_spawn forks (#2433); its mv --exchange row and its known-limits check are never excused", () => {
  for (const version of ['9.12.0-1', '9.12.0-16', '9.12.0-17']) {
    for (const row of ['split', 'sort', 'nod']) {
      const l = findLimit(limits, facts({ spec: 'limits.mjs', version, text: FAILS[row] }));
      assert.ok(l, `${version} ${row}`);
      assert.equal(l.issue, 'ai-ecoverse/homescoop#2433', `${version} ${row}`);
    }
    for (const row of ['mv', 'documented']) {
      assert.equal(findLimit(limits, facts({ spec: 'limits.mjs', version, text: FAILS[row] })), null, `${version} ${row}`);
    }
  }
});

test('known-limits: cert/commands.mjs fails 9.12.0-16 and older on chcon and runcon, not 9.12.0-17', () => {
  const text = "slicc.commands has no chcon: the build has no SELinux, so the binary answers \"coreutils: unknown program 'chcon'\"";
  for (const version of ['9.12.0-1', '9.12.0-16']) {
    assert.ok(findLimit(limits, facts({ spec: 'commands.mjs', version, text })), version);
  }
  assert.equal(findLimit(limits, facts({ spec: 'commands.mjs', version: '9.12.0-17', text })), null);
  const bracket = 'the kernel runs [ 1 = 1 ] as a command (base-sweep\'s invocation): rc=127 [: command not found';
  assert.equal(findLimit(limits, facts({ spec: 'commands.mjs', version: '9.12.0-16', text: bracket })), null);
});

test('known-limits: cert/localtime.mjs fails 9.12.0-18 and older, which ignore /etc/localtime, and is never excused from 9.12.0-19 on (#1993)', () => {
  const text = "env -u TZ date -d @1784116800, /etc/localtime → Europe/Dublin: with TZ unset, GNU date on glibc or musl reads /etc/localtime (homescoop#1993)";
  for (const version of ['9.12.0-1', '9.12.0-15', '9.12.0-18']) {
    const l = findLimit(limits, facts({ spec: 'localtime.mjs', version, text }));
    assert.ok(l, version);
    assert.equal(l.issue, 'ai-ecoverse/homescoop#1993', version);
  }
  for (const version of ['9.12.0-19', '9.12.0-20', '9.13.0-1']) {
    assert.equal(findLimit(limits, facts({ spec: 'localtime.mjs', version, text })), null, version);
  }
  assert.equal(findLimit(limits, facts({ spec: 'env-tz.mjs', version: '9.12.0-18', text })), null, 'env-tz.mjs is not excused');
});
