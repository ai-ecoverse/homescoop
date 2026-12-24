import { olderThan } from './lib/version.mjs';

export const PATCHED = [
  'astral-reqwest-middleware 0.5.1',
  'astral-reqwest-retry 0.9.1',
  'cargo-util 0.2.32',
  'hyper-util 0.1.21',
  'reqsign-core 3.3.2',
  'reqsign-google 3.2.0',
  'reqsign-http-send-reqwest 4.0.7',
  'rustls-native-certs 0.8.5',
];

export const FIXED = {
  'zstd-sys': ['2.2.0'],
  'zstd-safe': ['7.4.0', '8.2.0'],
  zstd: ['0.13.4', '0.14.3'],
  serde_json: ['1.0.157'],
  url: ['2.5.9'],
};

export const ASTRAL_CODEC = ['archive-trait 0.0.21', 'tar-codec 0.0.21', 'tar-framing 0.0.21'];
export const ASTRAL_CODEC_COMMIT = '0e9ec1de9cc56f61ce2801b2dd113abca3caf6b5';
export const ASTRAL_CODEC_LICENCE = `https://raw.githubusercontent.com/astral-sh/astral-codec/${ASTRAL_CODEC_COMMIT}/LICENSE-MIT`;

const series = (v) => v.split('.').slice(0, v.startsWith('0.') ? 2 : 1).join('.');

export function checkFixed (assert, text) {
  const old = [];
  for (const [name, fixed] of Object.entries(FIXED)) {
    const linked = [...text.matchAll(new RegExp(`^## ${name} (\\d+\\.\\d+\\.\\d+)(?:\\+\\S+)? \\(`, 'gm'))].map((m) => m[1]);
    assert.ok(linked.length, `THIRD-PARTY-NOTICES.md names ${name}`);
    for (const v of linked) {
      const want = fixed.find((f) => series(f) === series(v)) ?? fixed.at(-1);
      if (olderThan(v, want)) old.push(`${name} ${v} (fixed in ${want})`);
    }
  }
  assert.deepEqual(old, [], `uv.wasm links no crate with a security problem that these versions fix: ${old.join(', ')}`);
}

export default async function ({ read, assert, npmName }) {
  const text = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(text, 'THIRD-PARTY-NOTICES.md is installed with the package');
  assert.match(text, /^## Rust 1\.100\.1 standard library \(MIT OR Apache-2\.0\)$/m);
  assert.match(text, /^## homescoop: wasi-libc path lookup \(scripts\/wasi-libc-paths\.c, Apache-2\.0\)$/m, 'THIRD-PARTY-NOTICES.md must name the path lookup uv.wasm links (0.13.15-6)');
  for (const crate of PATCHED) {
    const [name, version] = crate.split(' ');
    assert.match(
      text,
      new RegExp(`^## ${name} ${version.replace(/\./g, '\\.')} \\(`, 'm'),
      `THIRD-PARTY-NOTICES.md must name the patched homescoop-crates crate ${crate} (homescoop#2035)`,
    );
  }
  for (const crate of ASTRAL_CODEC) {
    const [name, version] = crate.split(' ');
    const at = text.search(new RegExp(`^## ${name} ${version.replace(/\./g, '\\.')} \\(MIT OR Apache-2\\.0\\)$`, 'm'));
    assert.ok(at >= 0, `THIRD-PARTY-NOTICES.md must name ${crate}, the astral-codec release uv links (cert/notices.mjs's ASTRAL_CODEC)`);
    const end = text.indexOf('\n## ', at + 1);
    const section = text.slice(at, end < 0 ? undefined : end);
    assert.ok(section.includes(ASTRAL_CODEC_LICENCE), `${crate} ships no licence file: its section carries astral-codec's LICENSE-MIT at ${ASTRAL_CODEC_COMMIT.slice(0, 8)}, pinned in scripts/crate-licences.json`);
    assert.match(section, /Permission is hereby granted, free of charge/, `${crate}'s section has the MIT text`);
  }
  checkFixed(assert, text);
}
