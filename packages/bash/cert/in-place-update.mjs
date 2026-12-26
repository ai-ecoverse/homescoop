import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OLD = [
  {
    spec: '@ai-ecoverse/wasm-bash@5.3.0-25',
    integrity: 'sha512-DIBWhFDQwUcWwowVtdo5Sug+dP5QuFLwgKA18cCXnC+9i0Ba/XZ4scNuo+CDZ2dWMAGs6BvAoQK7jsivv3LssQ==',
  },
  {
    spec: '@ai-ecoverse/wasm-bash@5.3.0-27',
    integrity: 'sha512-CNpO/x8tOaCGgfipfuL7HxkOau8iRIWF/WSvYfeFy21dEWD7N3BCBq8HUoXAjQhJZrn2Lr2Dy9Bv8gO9cGHadA==',
  },
  {
    spec: '@ai-ecoverse/wasm-bash@5.3.0-28',
    integrity: 'sha512-PU96arCnRlPjfyIIxdQzpd580pCnTMriHnTfEt0G4xH4Q6s9JYLyl644e4kRNdGDFBdmYFeZmZ4NjskBnmr4Jw==',
  },
  {
    spec: '@ai-ecoverse/wasm-bash@5.3.0-29',
    integrity: 'sha512-zYmY8TaVyBBFaoAIzM3wBwPQSREW56thGOLDnQONR73FibNcvWx6OxHq2Ob66n0HqfcBGwBkMacx3iwE4/naRw==',
  },
];
const FILES = ['README.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md', 'bin/bash', 'bin/bash.wasm', 'package.json'];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function published({ spec, integrity }, assert) {
  const dir = mkdtempSync(join(tmpdir(), 'bash-in-place-update-'));
  try {
    const out = execFileSync('npm', ['pack', spec, '--pack-destination', dir, '--json'], { encoding: 'utf8' });
    const tgz = join(dir, JSON.parse(out)[0].filename);
    assert.equal(`sha512-${createHash('sha512').update(readFileSync(tgz)).digest('base64')}`, integrity, `${spec}: integrity`);
    execFileSync('tar', ['-xzf', tgz, '-C', dir]);
    return new Map(FILES.map((f) => [f, readFileSync(join(dir, 'package', f))]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const openShell = async () => {
  const shell = { out: '', exited: null };
  const dec = new TextDecoder();
  shell.term = await window.kernel.openTerminal(['bash', '--norc', '-i'], { cols: 80, rows: 24, cwd: '/tmp', env: {} });
  shell.term.onData = (b) => {
    shell.out += dec.decode(b, { stream: true });
  };
  shell.term.exited.then((status) => {
    shell.exited = status;
  });
  window.inPlaceShell = shell;
};

const typeInto = async (line, want) => {
  const shell = window.inPlaceShell;
  const from = line === null ? 0 : shell.out.length;
  if (line !== null) shell.term.write(`${line}\r`);
  const until = Date.now() + 30000;
  const re = new RegExp(want);
  while (!re.test(shell.out.slice(from)) && shell.exited === null && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  return { ok: re.test(shell.out.slice(from)), exited: shell.exited, out: shell.out.slice(from) };
};

const closeShell = async () => {
  const shell = window.inPlaceShell;
  shell.term.write('exit 7\r');
  const status = await Promise.race([shell.term.exited, new Promise((r) => setTimeout(() => r(null), 15000))]);
  if (status === null) shell.term.close();
  delete window.inPlaceShell;
  return status;
};

export default async function (ctx) {
  const { run, write, readBytes, page, assert, npmName, kernel } = ctx;
  const dir = `/node_modules/${npmName}`;
  const updated = new Map();
  for (const f of FILES) {
    const bytes = await readBytes(`${dir}/${f}`);
    assert.ok(bytes, `${dir}/${f} is not installed`);
    updated.set(f, bytes);
  }
  const to = `${npmName}@${JSON.parse(updated.get('package.json').toString('utf8')).version}`;
  const sys = async (...argv) => {
    const r = await run(argv, { cwd: '/tmp' });
    assert.equal(r.status, 0, `${argv.join(' ')}: rc ${r.status} ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  const install = async (files) => {
    const staged = `${dir}/.update`;
    for (const [f, bytes] of files) {
      const at = `${staged}/${f.replace('/', '-')}`;
      await write(at, bytes);
      await sys('chmod', f.startsWith('bin/') ? '755' : '644', at);
      await sys('rm', '-f', `${dir}/${f}`);
      await sys('mv', at, `${dir}/${f}`);
    }
    await sys('rmdir', staged);
  };
  const onDisk = async (files, label) => {
    for (const f of FILES) assert.equal((await sys('sha256sum', `${dir}/${f}`)).split(/\s/)[0], sha256(files.get(f)), `${label}: ${f} in the kernel`);
  };
  const type = async (what, line, want, label) => {
    const r = await page.evaluate(typeInto, line, want);
    assert.ok(r.ok, `${what}: the shell that was already running, ${label}: no /${want}/ (exited ${r.exited}): ${JSON.stringify(r.out)}`);
  };

  const replace = async (from, files, spec) => {
    const what = `slicc-kernel ${kernel.version}, ${from} updated in place to ${spec}`;
    const before = await run(['bash', '-c', 'echo "before=$((6*7))"'], { cwd: '/tmp' });
    assert.deepEqual([before.status, before.stdout], [0, 'before=42\n'], `${from} on slicc-kernel ${kernel.version}: ${JSON.stringify(before)}`);
    await page.evaluate(openShell);
    await type(what, null, '[$#] $', 'before the update, its first prompt');
    await type(what, 'n=41; echo "shell=$((n+1))"', 'shell=42\\r\\n[^\\n]*[$#] $', 'before the update');

    await install(files);
    await onDisk(files, `${spec} written over ${from}`);

    for (const name of ['bash', 'sh']) {
      const r = await run([name, '-c', 'echo "new=$((6*7))"; ls -d /tmp'], { cwd: '/tmp' });
      assert.deepEqual([r.status, r.stdout, r.stderr], [0, 'new=42\n/tmp\n', ''], `${what}: a new ${name} -c: rc ${r.status} ${JSON.stringify(r.stdout + r.stderr)}`);
    }
    await type(what, 'echo "still=$((n+1))"', 'still=42\\r\\n[^\\n]*[$#] $', 'keeps its variables');
    await type(what, `bash -c 'echo "child=$((6*7))"'; echo "rc=$?"`, 'child=42\\r\\nrc=0\\r\\n[^\\n]*[$#] $', 'starts a new bash');
    await type(what, 'x=$(echo "sub=$((n+1))"); echo "[$x]"', '\\[sub=42\\]\\r\\n[^\\n]*[$#] $', 'forks for $(...)');
    await type(what, 'seq 41 | tail -n 1 | tr 1 2; echo "rc=$?"', '\\r42\\r\\nrc=0\\r\\n[^\\n]*[$#] $', 'runs a pipeline of other commands');
    await type(what, `bash --norc -i <<< 'echo "nested=$((6*7))"' 2>/dev/null; echo "rc=$?"`, 'nested=42\\r\\nrc=0\\r\\n[^\\n]*[$#] $', 'starts a nested interactive bash');
    assert.equal(await page.evaluate(closeShell), 7, `${what}: the shell that was already running ends with its own exit status`);
    console.log(`in-place-update: ${what}: a new bash -c and sh -c start with rc 0; the interactive bash started before the update keeps its variables and still starts bash, $(...), a pipeline of seq, tail and tr, and a nested bash`);
  };

  for (const from of OLD) {
    const old = published(from, assert);
    await install(old);
    await onDisk(old, `${from.spec} installed`);
    await replace(from.spec, updated, to);
    await replace(to, old, from.spec);
  }
  await install(updated);
  await onDisk(updated, `${to} installed again`);
}
