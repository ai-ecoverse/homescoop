import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addedCrates, moves, pinAddedCrates } from '../pin-added-crates.mjs';

const lock = (...crates) => `version = 4\n\n${crates.map((c) => { const [name, version] = c.split('@'); return `[[package]]\nname = "${name}"\nversion = "${version}"\n${version === '0.0.0' ? '' : 'source = "registry+https://github.com/rust-lang/crates.io-index"\n'}`; }).join('\n')}`;

test('added crates are the registry crates upstream does not lock', () => {
  assert.deepEqual(addedCrates(lock('a@1.0.0', 'rand_core@0.9.5'), lock('a@1.0.0', 'ours@0.0.0', 'rand_core@0.6.4', 'rand_core@0.9.5')), ['rand_core@0.6.4']);
});

test('a newer version moves back to its pin, an unlisted crate has none', () => {
  assert.deepEqual(moves(['dalek@4.1.4', 'new@1.0.0', 'der@0.7.10'], ['dalek@4.1.3', 'der@0.7.10']), [{ crate: 'dalek@4.1.4', to: '4.1.3' }, { crate: 'new@1.0.0', to: null }]);
});

test('cargo is asked for the pinned version until the lock has it', () => {
  let now = ['a@1.0.0', 'dalek@4.1.4', 'derive@0.2.0'];
  const calls = [];
  const cargo = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'update') now = args[2] === 'dalek@4.1.4' ? ['a@1.0.0', 'dalek@4.1.3', 'derive@0.1.1'] : now;
  };
  assert.equal(pinAddedCrates(lock('a@1.0.0'), ['dalek@4.1.3', 'derive@0.1.1'], () => lock(...now), cargo), 2);
  assert.deepEqual(calls, ['metadata --format-version 1', 'update -p dalek@4.1.4 --precise 4.1.3']);
});

test('an unlisted crate and versions that never settle fail', () => {
  assert.throws(() => pinAddedCrates(lock(), ['a@1.0.0'], () => lock('a@1.0.0', 'b@1.0.0'), () => {}), /nor the list of added crates pins: b@1\.0\.0/);
  assert.throws(() => pinAddedCrates(lock(), ['a@1.0.0'], () => lock('a@1.1.0'), () => {}), /do not settle/);
});
