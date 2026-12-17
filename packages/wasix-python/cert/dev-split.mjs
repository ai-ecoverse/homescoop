const PROBE = String.raw`
import json, os, sys, sysconfig
v = "%d.%d" % sys.version_info[:2]
base = sys.base_prefix
build_only = ["include", f"lib/libpython{v}.a", "lib/pkgconfig"]
include = sysconfig.get_path("include")
print(json.dumps({
    "base": base,
    "present": [p for p in build_only if os.path.lexists(os.path.join(base, p))],
    "lib": sorted(os.listdir(os.path.join(base, "lib"))),
    "include": include,
    "include_exists": os.path.exists(include),
    "soabi": sysconfig.get_config_var("SOABI"),
}))
`;

export default async function (ctx) {
  const { run, read, assert, npmName } = ctx;
  const manifest = JSON.parse(await read(`/node_modules/${npmName}/package.json`));
  const v = manifest.slicc.python.version;
  const r = await run(['python3', '-c', PROBE], { cwd: '/tmp' });
  assert.equal(r.status, 0, `the probe: rc=${r.status}\n${r.stdout}${r.stderr}`);
  const o = JSON.parse(r.stdout);
  const show = JSON.stringify(o);
  assert.deepEqual(o.present, [], `${manifest.name}@${manifest.version} still ships ${o.present.join(', ')} under ${o.base}: those are @ai-ecoverse/wasix-python-dev's (homescoop#2557). ${show}`);
  assert.deepEqual(o.lib.filter((e) => e !== `python${v}` && e !== `python${v.replace('.', '')}.zip`), [], `lib/ has only the standard library, lib/python${v} and lib/python${v.replace('.', '')}.zip: ${show}`);
  assert.deepEqual(manifest.files.filter((f) => f === 'include' || f.startsWith('include/')), [], `package.json files names include: ${JSON.stringify(manifest.files)}`);
  assert.equal(o.include, `${o.base.replace(/\/$/, '')}/include/python${v}`, `sysconfig's include is still the package's include/python${v}: ${show}`);
  assert.equal(o.include_exists, false, `sysconfig's include exists: ${show}`);
  assert.equal(o.soabi, manifest.slicc.python.soabi, show);
  console.log(`dev-split: ${manifest.name}@${manifest.version} has no include/, lib/libpython${v}.a or lib/pkgconfig (lib/ is ${o.lib.join(', ')}); sysconfig still names ${o.include}, which doesn't exist, and SOABI ${o.soabi}`);
}
