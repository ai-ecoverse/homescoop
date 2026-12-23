const PASSABLE = '/qjsshut';
const CWD = `${PASSABLE}/sub`;

const probe = `
import * as std from "qjs:std";
import * as os from "qjs:os";
const load = (p) => { const s = std.loadFile(p); return s === null ? null : s.trim(); };
const names = (p) => { const [l, e] = os.readdir(p); return e ? "errno " + e : l.filter((n) => n[0] !== ".").sort(); };
const put = (p, text) => { const f = std.open(p, "w"); if (!f) return "not opened"; f.puts(text); f.close(); return "ok"; };
const root = names("/");
print(JSON.stringify({
  getcwd: os.getcwd()[0],
  "readdir /": ["tmp", "qjsboth.txt", "qjshere.txt"].filter((n) => root.includes(n)),
  "readdir .": names("."),
  "readdir ..": names(".."),
  "load /qjsboth.txt": load("/qjsboth.txt"),
  "load qjsboth.txt": load("qjsboth.txt"),
  "load ../../qjsboth.txt": load("../../qjsboth.txt"),
  "load /tmp/qjsboth.txt": load("/tmp/qjsboth.txt"),
  "load /qjshere.txt": load("/qjshere.txt"),
  "stat /qjsboth.txt": os.stat("/qjsboth.txt")[0]?.size,
  "write /qjsmade.txt": put("/qjsmade.txt", "absolute"),
  "write qjsrel.txt": put("qjsrel.txt", "relative"),
  "rename /qjsold.txt": os.rename("/qjsold.txt", "/qjsnew.txt"),
  "remove /qjsgone.txt": os.remove("/qjsgone.txt"),
}));
`;

export default async function (ctx) {
  const { run, write, addUser, assert } = ctx;
  for (const [path, text] of [
    ['/qjsboth.txt', 'root'], [`${CWD}/qjsboth.txt`, 'sub'], [`${CWD}/qjshere.txt`, 'here'], ['/tmp/qjsboth.txt', 'tmp'],
  ]) await write(path, text);
  await addUser({ name: 'qjsuser' });
  const root = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  await root(`chown 0:0 ${PASSABLE} && chmod 711 ${PASSABLE} && chmod 777 ${CWD}`);

  const wrong = [];
  let rows = 0;
  for (const user of [undefined, 'qjsuser']) {
    for (const PWD of [CWD, '', '/', '/tmp', '/qjsnone']) {
      await root(`for d in '' ${CWD}; do rm -f $d/qjsmade.txt $d/qjsnew.txt $d/qjsrel.txt; for n in old gone; do echo "$d/" > $d/qjs$n.txt; chmod 666 $d/qjs$n.txt; done; done`);
      const r = await run(['qjs', '-e', probe], { cwd: CWD, env: { PWD }, ...(user && { user }) });
      assert.equal(r.status, 0, `${user ?? 'root'}, PWD=${JSON.stringify(PWD)}: rc=${r.status} ${r.stdout}${r.stderr}`);
      const got = JSON.parse(r.stdout);
      const files = await root(`for d in '' ${CWD}; do for n in old new gone made rel; do f=$d/qjs$n.txt; [ ! -e $f ] || echo "$f: $(cat $f)"; done; done`);
      got.files = files.trim().split('\n');
      const want = {
        getcwd: CWD,
        'readdir /': ['tmp', 'qjsboth.txt'],
        'readdir .': ['qjsboth.txt', 'qjsgone.txt', 'qjshere.txt', 'qjsold.txt'],
        'readdir ..': user ? 'errno 2' : ['sub'],
        'load /qjsboth.txt': 'root',
        'load qjsboth.txt': 'sub',
        'load ../../qjsboth.txt': 'root',
        'load /tmp/qjsboth.txt': 'tmp',
        'load /qjshere.txt': null,
        'stat /qjsboth.txt': 4,
        'write /qjsmade.txt': user ? 'not opened' : 'ok',
        'write qjsrel.txt': 'ok',
        'rename /qjsold.txt': user ? -2 : 0,
        'remove /qjsgone.txt': user ? -2 : 0,
        files: [
          ...(user ? ['/qjsold.txt: /', '/qjsgone.txt: /'] : ['/qjsnew.txt: /', '/qjsmade.txt: absolute']),
          `${CWD}/qjsold.txt: ${CWD}/`, `${CWD}/qjsgone.txt: ${CWD}/`, `${CWD}/qjsrel.txt: relative`,
        ],
      };
      for (const [name, value] of Object.entries(want)) {
        rows++;
        if (JSON.stringify(got[name]) !== JSON.stringify(value)) wrong.push(`${user ?? 'root'}, PWD=${JSON.stringify(PWD)}: ${name}: ${JSON.stringify(got[name])}`);
      }
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${rows} rows, root and a user below a folder with mode 711: qjs takes /name for the root's file and name for the working directory's, to read, write, rename and remove, whatever PWD says`);
}
