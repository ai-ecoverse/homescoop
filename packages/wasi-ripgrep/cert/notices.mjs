export default async function ({ read, assert, npmName }) {
  const text = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(text, 'THIRD-PARTY-NOTICES.md is installed with the package');
  assert.match(text, /^## serde_json 1\.0\.157 \(/m, 'serde_json is the patched release');
  assert.match(text, /^## Rust 1\.101\.0 standard library \(MIT OR Apache-2\.0\)$/m);
  const libc = text.match(/^## wasi-libc .*$/gm) || [];
  assert.deepEqual(libc, ["## wasi-libc (wasi-sdk-34; Rust's self-contained wasm32-wasip1 libc)"]);
  const ours = text.slice(text.search(/^## homescoop: wasi-libc path lookup \(scripts\/wasi-libc-paths\.c, Apache-2\.0\)$/m));
  assert.match(ours, /^## homescoop: [^\n]*\n\n```text\n\s*Apache License\s+Version 2\.0/, "homescoop's path lookup, with its licence");
}
