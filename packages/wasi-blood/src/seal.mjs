// node seal.mjs <slicc-kernel dir> <package dir> <workspace with std/> <out dir>
//
// blood.wasm compiles its standard library (blood build --std-store) in
// slicc-kernel. <out dir> must not exist.
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.argv.length !== 6) throw new Error('usage: seal.mjs <slicc-kernel dir> <package dir> <workspace> <out dir>');
const [kernelDir, pkg, workspace, out] = process.argv.slice(2).map((p) => resolve(p));
if (existsSync(out)) throw new Error(`seal: FAIL ${out} exists`);
const { createNodeKernel } = await import(pathToFileURL(join(kernelDir, 'dist/node.js')).href);
const kernel = await createNodeKernel({});

const HOME = '/node_modules/@ai-ecoverse/wasi-blood';
for (const file of ['package.json', 'bin/blood.wasm']) await kernel.writeFile(`${HOME}/${file}`, await readFile(join(pkg, file)));
await kernel.writeFile('/src/workspace.blood', 'Workspace {\n    members: ["std"]\n}\n');
const entries = (await readdir(join(workspace, 'std'), { withFileTypes: true, recursive: true })).filter((e) => e.isFile());
for (const path of entries.map((e) => join(e.parentPath, e.name)).sort()) {
  await kernel.writeFile(`/src/${relative(workspace, path)}`, await readFile(path));
}

const started = Date.now();
const r = await kernel.run(['blood', 'build', '--std-store', '/out/std-store'], {
  cwd: '/src',
  env: { BLOOD_STD_STORE: '0', BLOOD_CACHE_DIR: '/tmp/blood-cache' },
});
if (r.status !== 0) {
  console.error(`seal: FAIL blood build --std-store exited ${r.status}\n${r.stdout}${r.stderr}`);
  process.exit(1);
}

let files = 0;
let bytes = 0;
const copy = async (dir, path) => {
  for await (const [name, handle] of dir.entries()) {
    const at = `${path}/${name}`;
    // Blood writes proofs/ again on first use (recipe.yaml).
    if (/^\/k2-std\/[^/]+\/proofs$/.test(at)) continue;
    if (handle.kind === 'directory') {
      await copy(handle, at);
      continue;
    }
    const data = await kernel.readFile(`/out/std-store${at}`);
    await mkdir(dirname(out + at), { recursive: true });
    await writeFile(out + at, data);
    files += 1;
    bytes += data.length;
  }
};
await copy(await (await kernel.root.getDirectoryHandle('out')).getDirectoryHandle('std-store'), '');
if (!files) throw new Error('seal: FAIL the store is empty');
console.log(`seal: PASS ${files} files, ${bytes} bytes, ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(0);
