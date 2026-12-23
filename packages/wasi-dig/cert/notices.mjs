const WANT = [
  '## Rust 1.100.1 standard library (MIT OR Apache-2.0)',
  '## url 2.5.9 (MIT OR Apache-2.0)',
  "## wasi-libc (wasi-sdk-34; Rust's self-contained wasm32-wasip1 libc)",
];

export default async function ({ read, assert, npmName }) {
  const text = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(text, 'THIRD-PARTY-NOTICES.md is installed with the package');
  const have = text.match(/^## (?:Rust|url|wasi-libc) .*$/gm).sort();
  assert.deepEqual(have, WANT, `Rust, url and wasi-libc in THIRD-PARTY-NOTICES.md: ${have.join(' | ')}`);
  assert.match(text, /^## hickory-proto 0\.26\./m);
  assert.doesNotMatch(text, /^## (?:wasi-dig|wasix-net) /m);
}
