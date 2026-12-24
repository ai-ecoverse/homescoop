export default async function ({ read, assert, npmName }) {
  const text = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(text, 'THIRD-PARTY-NOTICES.md is installed with the package');
  assert.match(text, /^## Rust 1\.100\.1 standard library \(MIT OR Apache-2\.0\)$/m);
  const libc = text.match(/^## wasi-libc .*$/gm) || [];
  assert.deepEqual(libc, ["## wasi-libc (wasi-sdk-34; Rust's self-contained wasm32-wasip1 libc)"]);
  assert.match(text, /^## homescoop: wasi-libc path lookup \(scripts\/wasi-libc-paths\.c, Apache-2\.0\)$/m);
  assert.doesNotMatch(text, /^## (git2|libgit2-sys) /m);
  const licence = await read(`/node_modules/${npmName}/LICENSE`);
  assert.match(licence, /EUROPEAN UNION PUBLIC LICENCE v\. 1\.2/);
  assert.match(licence, /MIT License/);
}
