const WANT = { sqlite: '3.55.0', zlib: '1.4', zlibHeader: '1.4', xz: '5.8.5', bzip2: '1.0.8', ncurses: '6.6', fts5: 'fixed' };

const SCRIPT = String.raw`
import ctypes, json, os, sqlite3, sys, zlib
libc = ctypes.CDLL(None)
def version(name):
    f = getattr(libc, name)
    f.restype = ctypes.c_char_p
    return f().decode()
with open(os.path.join(sys.base_prefix, "THIRD-PARTY-NOTICES.md"), encoding="utf-8") as f:
    notices = f.read()
headings = [l[3:].strip() for l in notices.splitlines() if l.startswith("## ")]
docs = sqlite3.connect(":memory:")
docs.execute("create virtual table docs using fts5(body)")
docs.execute("insert into docs values ('a row')")
print(json.dumps({
    "fork": hasattr(os, "fork"),
    "versions": {
        "sqlite": sqlite3.sqlite_version,
        "zlib": zlib.ZLIB_RUNTIME_VERSION,
        "zlibHeader": zlib.ZLIB_VERSION,
        "xz": version("lzma_version_string"),
        "bzip2": version("BZ2_bzlibVersion").split(",")[0],
        "ncurses": "6.6" if hasattr(libc, "_nc_is_path_found") else "before 6.6" if hasattr(libc, "_nc_is_dir_path") else "unknown",
        "fts5": {"null": "fixed", "integer": "as released"}.get(docs.execute("select typeof(docs) from docs").fetchone()[0], "unknown"),
    },
    "source": sqlite3.connect(":memory:").execute("select sqlite_source_id()").fetchone()[0],
    "headings": headings,
    "notices": notices,
}))
`;

const FIXES = [['CVE-2026-161338', '775866a8b0cc2640e487c8cea2eefb084a642273'], ['CVE-2026-161339', '106755d1166e88aeb9bb2e97647514871af46204']];

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/library_versions.py', SCRIPT);
  for (const fork of [false, true]) {
    const binary = fork ? 'python-fork.wasm' : 'python.wasm';
    const r = await run(['python3', '/tmp/library_versions.py'], { cwd: '/tmp', env: fork ? { PYTHON_FORK: 'true' } : {} });
    assert.equal(r.status, 0, `${binary}: rc=${r.status}\n${r.stdout}\n${r.stderr}`);
    const got = JSON.parse(r.stdout);
    assert.equal(got.fork, fork, `PYTHON_FORK=${fork} runs ${binary}`);
    const v = got.versions;
    assert.deepEqual(v, WANT, `${binary} links SQLite ${v.sqlite}, zlib ${v.zlib} (header ${v.zlibHeader}), xz ${v.xz}, bzip2 ${v.bzip2}, ncurses ${v.ncurses}, FTS5 ${v.fts5}`);
    assert.match(got.source, /^2026-12-07 14:18:39 c63252be/, `${binary}: sqlite_source_id() is the 3.55.0 release's`);
    for (const heading of [`SQLite ${WANT.sqlite}, public domain`, `zlib ${WANT.zlib} (@ai-ecoverse/wasix-zlib), Zlib`, `xz ${WANT.xz} (liblzma), 0BSD`, `ncurses ${WANT.ncurses} (tinfo), X11`]) {
      assert.ok(got.headings.includes(heading), `THIRD-PARTY-NOTICES.md has no section "${heading}": ${got.headings.join(' | ')}`);
    }
    for (const [cve, commit] of FIXES) assert.ok(got.notices.includes(`${cve}  ${commit}`), `THIRD-PARTY-NOTICES.md names upstream's fix for ${cve} in SQLite`);
  }
  console.log(`libraries: python.wasm and python-fork.wasm link SQLite ${WANT.sqlite}, zlib ${WANT.zlib}, xz ${WANT.xz}, bzip2 ${WANT.bzip2} and ncurses ${WANT.ncurses}, SQLite's FTS5 has upstream's fixes, and the notices name them`);
}
