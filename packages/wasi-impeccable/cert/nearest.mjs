export default async function ({ run, write, assert }) {
  const H = '/home/impnearest';
  const W = `${H}/workspace`;
  const show = (label, r) => `${label} → rc=${r.status}\n--- stdout\n${r.stdout.slice(0, 1500)}\n--- stderr\n${r.stderr.slice(0, 1500)}`;
  const detect = async (cwd, args, status) => {
    const label = `detect --json ${args.join(' ')} (in ${cwd})`;
    const r = await run(['impeccable', 'detect', '--json', ...args], { cwd, env: { HOME: H } });
    assert.equal(r.status, status, show(label, r));
    assert.equal(r.stderr, '', show(label, r));
    return JSON.parse(r.stdout).map((f) => `${f.file.slice(W.length + 1)} ${f.antipattern}`).sort();
  };
  const put = (path, text) => write(`${H.slice(1)}/${path}`, text);
  const config = (detector) => `${JSON.stringify({ detector })}\n`;
  const CSS = "body { font-family: 'Inter', sans-serif; }\n.card { border-left: 4px solid #6366f1; border-radius: 8px; }\n";
  await put('.impeccable/config.json', config({ ignoreRules: ['overused-font', 'side-tab'] }));
  for (const repo of ['repo-a', 'repo-b']) {
    await put(`workspace/${repo}/.git/HEAD`, 'ref: refs/heads/main\n');
    await put(`workspace/${repo}/src/app.css`, CSS);
  }
  await put('workspace/repo-a/src/ignored.css', CSS);
  await put('workspace/repo-a/.impeccable/config.json', config({ ignoreRules: ['overused-font'], ignoreFiles: ['src/ignored.css'] }));
  const B = ['repo-b/src/app.css overused-font', 'repo-b/src/app.css side-tab'];

  assert.deepEqual(await detect(`${W}/repo-a`, ['src/app.css'], 2), ['repo-a/src/app.css side-tab']);
  assert.deepEqual(await detect(W, ['repo-a/src/app.css'], 2), ['repo-a/src/app.css side-tab'], "a parent folder's run reads the repository's own config");
  assert.deepEqual(await detect(W, ['repo-a/src/ignored.css'], 0), [], 'ignoreFiles is relative to that repository');
  assert.deepEqual(await detect(W, ['repo-b/src/app.css'], 2), B, "$HOME's config is never a project's");
  assert.deepEqual(await detect(W, ['.'], 2), ['repo-a/src/app.css side-tab', ...B], "a folder scan reads each repository's config");
  assert.deepEqual(await detect(W, ['--no-config', 'repo-a/src/app.css'], 2), ['repo-a/src/app.css overused-font', 'repo-a/src/app.css side-tab']);

  await put('workspace/.impeccable/config.json', config({ ignoreRules: ['side-tab'] }));
  assert.deepEqual(await detect(W, ['.'], 2), ['repo-a/src/app.css side-tab', 'repo-b/src/app.css overused-font'], "the run's own config covers only files with none closer");
}
