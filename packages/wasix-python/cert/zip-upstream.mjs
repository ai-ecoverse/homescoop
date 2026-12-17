const ALT = String.raw`
import sys
sys.path.insert(0, sys.argv[1])
import inspect, json, linecache, traceback
import json.decoder as d
try:
    json.loads("{")
except ValueError:
    tb = traceback.format_exc().splitlines()
print(json.dumps({
    "file": json.__file__,
    "decoder": d.__file__,
    "co_filename": d.JSONDecoder.raw_decode.__code__.co_filename,
    "source": inspect.getsource(d.JSONDecoder.raw_decode).splitlines()[0].strip(),
    "getline_file": linecache.getline(json.__file__, 1),
    "getline_py": linecache.getline(json.__file__[:-1], 1),
    "tb": tb,
}))
`;

export default async function (ctx) {
  const { run, read, assert, npmName } = ctx;
  const manifest = JSON.parse(await read(`/node_modules/${npmName}/package.json`));
  const v = manifest.slicc.python.version;
  const vn = v.replace('.', '');
  const BUILD = `/node_modules/@ai-ecoverse/wasix-python/lib/python${vn}.zip`;
  const base = (await run(['python3', '-c', 'import sys; print(sys.base_prefix.rstrip("/"))'], { cwd: '/tmp' })).stdout.trim();
  const zip = `${base}/lib/python${vn}.zip`;
  const cp = await run(['bash', '-c', `set -e; rm -rf /tmp/alt; mkdir -p /tmp/alt; cp '${zip}' /tmp/alt/python${vn}.zip`], { cwd: '/tmp' });
  assert.equal(cp.status, 0, `${manifest.name}@${manifest.version} has no lib/python${vn}.zip to copy: ${cp.stderr}`);

  const r = await run(['python3', '-I', '-S', '-c', ALT, `/tmp/alt/python${vn}.zip`], { cwd: '/tmp' });
  assert.equal(r.status, 0, `the probe: rc=${r.status}\n${r.stdout}${r.stderr}`);
  const o = JSON.parse(r.stdout);
  const show = JSON.stringify(o);
  assert.equal(o.file, `/tmp/alt/python${vn}.zip/json/__init__.pyc`, `zipimport sets __file__ to the .pyc in the archive it read: ${show}`);
  assert.equal(o.decoder, `/tmp/alt/python${vn}.zip/json/decoder.pyc`, show);
  assert.equal(o.co_filename, `${BUILD}/json/decoder.py`, `the code keeps the path compileall gave it at build time; zipimport doesn't rewrite co_filename to where it read the archive, as SourceFileLoader does for a file on disk: ${show}`);
  const at = o.tb.findIndex((l) => l.startsWith(`  File "${BUILD}/json/decoder.py", line `) && l.endsWith(', in raw_decode'));
  assert.ok(at >= 0, `the traceback names json/decoder.py by the build path, not /tmp/alt: ${show}`);
  assert.equal(o.tb[at + 1].trim(), 'obj, end = self.scan_once(s, idx)', `and still prints the source line, through the zipimporter: ${show}`);
  assert.equal(o.source, 'def raw_decode(self, s, idx=0):', `inspect.getsource reads it from the zip: ${show}`);
  assert.equal(o.getline_file, '', `json.__file__ is the .pyc that zipimport loads first, so linecache.getline(json.__file__, 1) is empty: ${show}`);
  assert.match(o.getline_py, /^r"""JSON \(JavaScript Object Notation\)/, `while the .py beside it reads through the zipimporter: ${show}`);

  const doc = await run(['python3', '-m', 'pydoc', 'json'], { cwd: '/tmp' });
  assert.equal(doc.status, 0, `pydoc json: ${doc.stderr}`);
  assert.doesNotMatch(doc.stdout, /MODULE REFERENCE/, `pydoc doesn't count a module from the zip as the standard library (its file isn't under sysconfig's stdlib), so json has no docs.python.org link: ${doc.stdout.slice(0, 400)}`);
  assert.match(doc.stderr, /DeprecationWarning: '__version__' is deprecated/, `and reads json.__version__ without silencing its DeprecationWarning, as it does for the standard library: ${doc.stderr}`);
  const pos = await run(['python3', '-m', 'pydoc', 'os'], { cwd: '/tmp' });
  assert.equal(pos.status, 0, `pydoc os: ${pos.stderr}`);
  assert.match(pos.stdout, new RegExp(`MODULE REFERENCE\\s+https://docs\\.python\\.org/${v.replace('.', '\\.')}/library/os#module-os`), `os, whose __file__ is its source on disk, keeps the link: ${pos.stdout.slice(0, 400)}`);
  console.log(`zip-upstream: from a copy of lib/python${vn}.zip, json.__file__ is its .pyc (linecache.getline of it is empty, of the .py beside it the source), json/decoder.py's frames are named ${BUILD}/json/decoder.py with their source lines; pydoc json has no MODULE REFERENCE and warns about json.__version__, pydoc os has its link`);
}
