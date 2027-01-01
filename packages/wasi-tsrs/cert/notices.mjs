export default async function ({ read, assert, npmName }) {
  const text = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(text, 'THIRD-PARTY-NOTICES.md is installed with the package');
  assert.match(text, /^## Rust 1\.100\.1 standard library \(MIT OR Apache-2\.0\)$/m);
  const libc = text.match(/^## wasi-libc .*$/gm) || [];
  assert.deepEqual(libc, ["## wasi-libc (wasi-sdk-34; Rust's self-contained wasm32-wasip1 libc)"]);
  assert.match(text, /^## homescoop: wasi-libc path lookup \(scripts\/wasi-libc-paths\.c, Apache-2\.0\)$/m, 'THIRD-PARTY-NOTICES.md must name the path lookup tsrs.wasm links (0.25.0-2)');
}
