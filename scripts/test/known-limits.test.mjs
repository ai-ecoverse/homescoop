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

test('known-limits: the options wasm-coreutils cannot run are documented for cert/limits.mjs, with the messages of #2430', () => {
  const mine = limits.filter((l) => l.package === PKG && l.spec === 'limits.mjs');
  assert.deepEqual(mine.map((l) => l.option).sort(), ['mv --exchange', 'sort --compress-program=PROG', 'split --filter=CMD']);
  const said = {
    'split --filter=CMD': ['split: failed to run command: "/bin/sh -c cat > $FILE": Function not implemented', 1],
    'sort --compress-program=PROG': ["sort: could not run compress program 'cat': Function not implemented", 0],
    'mv --exchange': ["mv: cannot exchange 'a' and 'b': Not supported", 1],
  };
  for (const l of mine) {
    const [line, rc] = said[l.option];
    assert.match(line, new RegExp(l.case, 'm'), `${l.option}: ${l.case}`);
    assert.doesNotMatch(`${line} (extra)`, new RegExp(l.case, 'm'), `${l.option}: the case is anchored`);
    assert.equal(l.rc, rc, l.option);
    assert.equal(l.kernel, '*', l.option);
    assert.equal(l.version, undefined, `${l.option} holds for every version`);
    assert.match(l.issue, /^ai-ecoverse\/homescoop#\d+$/, l.option);
    assert.ok(l.why, l.option);
  }
});

test('known-limits: a failing cert/limits.mjs is never excused, since it passes while the limits hold', () => {
  for (const text of [
    'split: failed to run command: "/bin/sh -c cat > $FILE": Function not implemented',
    'split --filter=CMD exits 1, as scripts/browser-cert/known-limits.json says',
    'mv --exchange: both files stay as they were',
  ]) {
    assert.equal(findLimit(limits, facts({ spec: 'limits.mjs', text })), null, text);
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
