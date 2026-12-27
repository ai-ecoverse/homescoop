#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function registryCrates(lock) {
  return lock.split(/^\[\[package\]\]$/m).slice(1).filter((p) => /^source = "registry\+/m.test(p)).map((p) => `${/^name = "(.+)"$/m.exec(p)[1]}@${/^version = "(.+)"$/m.exec(p)[1]}`);
}

export function addedCrates(upstream, now) {
  const known = new Set(registryCrates(upstream));
  return registryCrates(now).filter((crate) => !known.has(crate));
}

export function moves(added, pins) {
  const name = (crate) => crate.slice(0, crate.lastIndexOf('@'));
  const free = pins.filter((pin) => !added.includes(pin));
  return added.filter((crate) => !pins.includes(crate)).map((crate) => {
    const same = free.filter((pin) => name(pin) === name(crate));
    return { crate, to: same.length === 1 ? same[0].slice(same[0].lastIndexOf('@') + 1) : null };
  });
}

export function pinAddedCrates(upstream, pins, read, cargo) {
  cargo(['metadata', '--format-version', '1']);
  for (let round = 0; round < 5; round++) {
    const wrong = moves(addedCrates(upstream, read()), pins);
    if (!wrong.length) return addedCrates(upstream, read()).length;
    const lost = wrong.filter(({ to }) => !to).map(({ crate }) => crate);
    if (lost.length) throw new Error(`crates that neither upstream's Cargo.lock nor the list of added crates pins: ${lost.join(', ')}`);
    cargo(['update', '-p', wrong[0].crate, '--precise', wrong[0].to]);
    for (const { crate, to } of wrong.slice(1)) if (registryCrates(read()).includes(crate)) cargo(['update', '-p', crate, '--precise', to]);
  }
  throw new Error('the added crates do not settle on the listed versions');
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [upstreamFile, pinsFile, ...cargo] = process.argv.slice(2);
  if (!cargo.length) {
    console.error('usage: pin-added-crates.mjs <upstream Cargo.lock> <list of name@version> <cargo command...>, in the source directory');
    process.exit(2);
  }
  const count = pinAddedCrates(
    readFileSync(upstreamFile, 'utf8'),
    readFileSync(pinsFile, 'utf8').split('\n').filter(Boolean),
    () => readFileSync('Cargo.lock', 'utf8'),
    (args) => execFileSync(cargo[0], [...cargo.slice(1), ...args], { stdio: ['ignore', 'ignore', 'inherit'], maxBuffer: 1 << 28 })
  );
  console.log(`pin-added-crates: ${count} crates beyond upstream's Cargo.lock, all at their listed versions`);
}
