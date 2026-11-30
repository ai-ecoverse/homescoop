#!/usr/bin/env node
// check-macho.mjs <file...>: each file is a thin arm64 Mach-O (not arm64e)
// for macOS 11.0 as KidoDarwin's dyld loads it: an executable or a dylib,
// with LC_BUILD_VERSION minos 11.0, page-aligned segments (16 KiB), no
// chained fixups, an ad hoc code signature, and libSystem as its only
// dylib. The build runs it on its output, test/macho.test.mjs on the package.
import { readFileSync } from 'node:fs';

const MH_MAGIC_64 = 0xfeedfacf;
const CPU_ARM64 = 0x0100000c;
const MH_EXECUTE = 2;
const MH_DYLIB = 6;
const PAGE = 0x4000;
const LC = {
  SEGMENT_64: 0x19,
  ID_DYLIB: 0x0d,
  LOAD_DYLIB: 0x0c,
  CODE_SIGNATURE: 0x1d,
  BUILD_VERSION: 0x32,
  DYLD_CHAINED_FIXUPS: 0x80000034,
  MAIN: 0x80000028,
};
const PLATFORM_MACOS = 1;
const CS_MAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0;
const CS_MAGIC_CODEDIRECTORY = 0xfade0c02;
const CS_ADHOC = 0x2;

const cstr = (buf, at) => buf.toString('latin1', at, buf.indexOf(0, at));
const version = (v) => `${v >>> 16}.${(v >>> 8) & 0xff}`;

export function inspect(buf) {
  if (buf.readUInt32LE(0) !== MH_MAGIC_64) throw new Error('not a 64-bit Mach-O');
  const cputype = buf.readUInt32LE(4);
  const subtype = buf.readUInt32LE(8) & 0x00ffffff;
  if (cputype !== CPU_ARM64) throw new Error(`cputype ${cputype.toString(16)}, not arm64`);
  if (subtype !== 0) throw new Error(`cpusubtype ${subtype}, not ARM64_ALL (arm64e is ${2})`);
  const filetype = buf.readUInt32LE(12);
  const ncmds = buf.readUInt32LE(16);
  const out = { filetype: filetype === MH_EXECUTE ? 'execute' : filetype === MH_DYLIB ? 'dylib' : `type ${filetype}`, segments: [], dylibs: [], id: null, minos: null, main: false, chained: false, signature: null };
  let at = 32;
  for (let i = 0; i < ncmds; i++) {
    const cmd = buf.readUInt32LE(at);
    const size = buf.readUInt32LE(at + 4);
    if (cmd === LC.SEGMENT_64) {
      out.segments.push({
        name: cstr(buf, at + 8).slice(0, 16),
        vmaddr: Number(buf.readBigUInt64LE(at + 24)),
        vmsize: Number(buf.readBigUInt64LE(at + 32)),
        fileoff: Number(buf.readBigUInt64LE(at + 40)),
        filesize: Number(buf.readBigUInt64LE(at + 48)),
      });
    } else if (cmd === LC.LOAD_DYLIB) out.dylibs.push(cstr(buf, at + buf.readUInt32LE(at + 8)));
    else if (cmd === LC.ID_DYLIB) out.id = cstr(buf, at + buf.readUInt32LE(at + 8));
    else if (cmd === LC.BUILD_VERSION) {
      out.platform = buf.readUInt32LE(at + 8);
      out.minos = version(buf.readUInt32LE(at + 12));
    } else if (cmd === LC.MAIN) out.main = true;
    else if (cmd === LC.DYLD_CHAINED_FIXUPS) out.chained = true;
    else if (cmd === LC.CODE_SIGNATURE) {
      const off = buf.readUInt32LE(at + 8);
      if (buf.readUInt32BE(off) !== CS_MAGIC_EMBEDDED_SIGNATURE) throw new Error('code signature is no embedded signature');
      const count = buf.readUInt32BE(off + 8);
      for (let b = 0; b < count; b++) {
        const blob = off + buf.readUInt32BE(off + 12 + b * 8 + 4);
        if (buf.readUInt32BE(blob) === CS_MAGIC_CODEDIRECTORY) out.signature = { flags: buf.readUInt32BE(blob + 12) };
      }
    }
    at += size;
  }
  return out;
}

export function problems(buf) {
  const m = inspect(buf);
  const bad = [];
  if (m.filetype !== 'execute' && m.filetype !== 'dylib') bad.push(`file type ${m.filetype}`);
  if (m.platform !== PLATFORM_MACOS || m.minos !== '11.0') bad.push(`LC_BUILD_VERSION platform ${m.platform} minos ${m.minos}, not macOS 11.0`);
  if (m.chained) bad.push('LC_DYLD_CHAINED_FIXUPS (KidoDarwin runs dyld-852 binds)');
  if (!m.signature) bad.push('no code signature');
  else if (!(m.signature.flags & CS_ADHOC)) bad.push('code signature is not ad hoc');
  if (m.filetype === 'execute' && !m.main) bad.push('no LC_MAIN');
  if (m.filetype === 'dylib' && !m.id) bad.push('no LC_ID_DYLIB');
  if (m.dylibs.length !== 1 || m.dylibs[0] !== '/usr/lib/libSystem.B.dylib') bad.push(`links ${m.dylibs.join(', ') || 'nothing'}, not libSystem alone`);
  for (const s of m.segments) {
    if (s.name === '__PAGEZERO' || s.name === '__LINKEDIT') continue;
    if (s.vmaddr % PAGE || s.vmsize % PAGE || s.fileoff % PAGE || s.filesize % PAGE) bad.push(`segment ${s.name} is not 16 KiB aligned (vmsize ${s.vmsize}, filesize ${s.filesize})`);
  }
  return { macho: m, problems: bad };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let failed = 0;
  for (const file of process.argv.slice(2)) {
    const { macho, problems: bad } = problems(readFileSync(file));
    if (bad.length) {
      failed++;
      console.error(`check-macho: FAIL ${file}: ${bad.join('; ')}`);
    } else console.log(`check-macho: PASS ${file}: arm64 ${macho.filetype}, macOS ${macho.minos}, ${macho.id ? `id ${macho.id}, ` : ''}links ${macho.dylibs.join(', ')}, ad hoc signed`);
  }
  process.exit(failed ? 1 : 0);
}
