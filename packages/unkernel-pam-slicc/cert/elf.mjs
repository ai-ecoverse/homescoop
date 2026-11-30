// node packages/unkernel-pam-slicc/cert/elf.mjs --tarball <package.tgz | npm spec>
// Both pam_slicc.so are what an aarch64 guest's libpam dlopens: ELF64
// little-endian aarch64 ET_DYN, soname pam_slicc.so, DT_NEEDED libpam.so.0
// and the guest's libc only (glibc's needs no symbol version past 2.17), and
// exactly pam_sm_authenticate and pam_sm_setcred exported. SHA256SUMS
// matches. Parsed here, no readelf.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function elf(buf) {
  assert.equal(buf.toString('latin1', 0, 4), '\x7fELF', 'ELF magic');
  assert.equal(buf[4], 2, 'ELF64');
  assert.equal(buf[5], 1, 'little-endian');
  const type = buf.readUInt16LE(16);
  const machine = buf.readUInt16LE(18);
  const shoff = Number(buf.readBigUInt64LE(40));
  const shentsize = buf.readUInt16LE(58);
  const shnum = buf.readUInt16LE(60);
  const sections = Array.from({ length: shnum }, (_, i) => {
    const at = shoff + i * shentsize;
    return { type: buf.readUInt32LE(at + 4), offset: Number(buf.readBigUInt64LE(at + 24)), size: Number(buf.readBigUInt64LE(at + 32)), link: buf.readUInt32LE(at + 40), info: buf.readUInt32LE(at + 44), entsize: Number(buf.readBigUInt64LE(at + 56)) };
  });
  const str = (sec, off) => buf.toString('latin1', sec.offset + off, buf.indexOf(0, sec.offset + off));
  const dynamic = sections.find((s) => s.type === 6);
  const dynstr = sections[dynamic.link];
  const needed = [];
  let soname = null;
  for (let at = dynamic.offset; at < dynamic.offset + dynamic.size; at += 16) {
    const tag = Number(buf.readBigInt64LE(at));
    const val = Number(buf.readBigUInt64LE(at + 8));
    if (tag === 1) needed.push(str(dynstr, val));
    if (tag === 14) soname = str(dynstr, val);
  }
  const dynsym = sections.find((s) => s.type === 11);
  const symstr = sections[dynsym.link];
  const exported = [];
  for (let at = dynsym.offset + dynsym.entsize; at < dynsym.offset + dynsym.size; at += dynsym.entsize) {
    const info = buf[at + 4];
    const shndx = buf.readUInt16LE(at + 6);
    if (shndx !== 0 && info >> 4 !== 0) exported.push(str(symstr, buf.readUInt32LE(at)));
  }
  const versions = [];
  const verneed = sections.find((s) => s.type === 0x6ffffffe);
  if (verneed) {
    const vstr = sections[verneed.link];
    let at = verneed.offset;
    for (let n = 0; n < verneed.info; n++) {
      const file = str(vstr, buf.readUInt32LE(at + 4));
      let aux = at + buf.readUInt32LE(at + 8);
      for (let k = 0; k < buf.readUInt16LE(at + 2); k++) {
        versions.push(`${file}:${str(vstr, buf.readUInt32LE(aux + 8))}`);
        aux += buf.readUInt32LE(aux + 12);
      }
      at += buf.readUInt32LE(at + 12);
    }
  }
  return { type, machine, soname, needed, exported: exported.sort(), versions };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const spec = process.argv[process.argv.indexOf('--tarball') + 1];
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-pam-slicc-'));
  let tgz = spec;
  if (!existsSync(tgz)) {
    execFileSync('npm', ['pack', spec, '--silent', '--pack-destination', dir]);
    tgz = join(dir, execFileSync('ls', [dir], { encoding: 'utf8' }).trim().split('\n').find((f) => f.endsWith('.tgz')));
  }
  execFileSync('tar', ['-xzf', tgz, '-C', dir]);
  const pkg = join(dir, 'package');
  const pam = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).slicc.unkernel.pam;
  assert.deepEqual(Object.keys(pam).sort(), ['aarch64-linux-gnu', 'aarch64-linux-musl']);
  for (const line of readFileSync(join(pkg, 'lib/SHA256SUMS'), 'utf8').trim().split('\n')) {
    const [sum, file] = line.split(/\s+/);
    assert.equal(createHash('sha256').update(readFileSync(join(pkg, file))).digest('hex'), sum, `SHA256SUMS: ${file}`);
  }
  for (const [triple, file] of Object.entries(pam)) {
    const e = elf(readFileSync(join(pkg, file)));
    assert.equal(e.machine, 183, `${file}: EM_AARCH64`);
    assert.equal(e.type, 3, `${file}: ET_DYN`);
    assert.equal(e.soname, 'pam_slicc.so');
    assert.deepEqual(e.exported, ['pam_sm_authenticate', 'pam_sm_setcred'], `${file}: exports`);
    const libc = triple.endsWith('musl') ? ['libc.so'] : ['libc.so.6'];
    assert.deepEqual(e.needed.filter((n) => n !== 'libpam.so.0').sort(), libc, `${file}: DT_NEEDED ${e.needed}`);
    assert.ok(e.needed.includes('libpam.so.0'), `${file}: DT_NEEDED libpam.so.0`);
    const glibc = e.versions.filter((v) => v.startsWith('libc.so.6:GLIBC_')).map((v) => v.split('GLIBC_')[1].split('.').map(Number));
    for (const [major, minor] of glibc) assert.ok(major < 2 || (major === 2 && minor <= 17), `${file}: needs GLIBC_${major}.${minor}`);
    if (triple.endsWith('musl')) assert.deepEqual(e.versions, [], `${file}: musl has no symbol versions`);
    console.log(`${file}: aarch64 ET_DYN, soname ${e.soname}, needs ${e.needed.join(' ')}${e.versions.length ? ` (${e.versions.join(' ')})` : ''}, exports ${e.exported.join(' ')}`);
  }
  console.log('unkernel-pam-slicc: PASS');
}
