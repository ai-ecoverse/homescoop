import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { peerTarball } from '../../../scripts/peer-tarball.mjs';
import { checkKitDocs, checkKitFlags, customSections, signature } from '../../imagemagick/cert/lib/wasm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const args = process.argv.slice(2);
const runtimes = [];
let tarball = join(root, '.homescoop-out/package.tgz');
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--runtime') runtimes.push(resolve(args[++i]));
  else tarball = resolve(args[i]);
}
const work = mkdtempSync(join(realpathSync(tmpdir()), 'im-relink-kits-'));
const KITS = { imagemagick: '@ai-ecoverse/wasm-imagemagick', 'imagemagick-heif': '@ai-ecoverse/wasm-imagemagick-heif' };

function sh(cmd) {
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd}: ${r.status}\n${r.stdout}\n${r.stderr}`);
  return `${r.stdout}${r.stderr}`;
}
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const hash = (l) => createHash('sha256').update(l.join('\n')).digest('hex');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const dep = (name) => {
  const d = sh(`node '${root}/scripts/read-recipe.mjs' imagemagick-relink --deps`).split('\n').find((x) => x.startsWith(`${name}@`));
  if (!d) throw new Error(`recipe has no ${name} build dependency`);
  return d;
};
const fetch = (spec, dir) => {
  sh(`mkdir -p '${work}/${dir}' && cd '${work}/${dir}' && npm pack '${spec}' --silent && tar -xzf *.tgz`);
  return join(work, dir, 'package');
};

try {
  sh(`tar -xzf '${tarball}' -C '${work}'`);
  const pkg = join(work, 'package');
  const openjpegDep = dep('@ai-ecoverse/wasm-openjpeg');
  const openjpeg = readFileSync(join(fetch(openjpegDep, 'openjpeg'), 'lib/libopenjp2.a'));
  for (const r of Object.keys(KITS)) {
    const archive = readFileSync(join(pkg, 'share', r, 'relink/libopenjp2.a'));
    if (!archive.equals(openjpeg)) throw new Error(`${r}: libopenjp2.a differs from ${openjpegDep}`);
  }
  console.log(`openjpeg: PASS both kits carry the libopenjp2.a of ${openjpegDep}`);
  const version = json(join(pkg, 'package.json')).version;
  for (const r of Object.keys(KITS)) {
    const v = json(join(root, 'packages', r, 'package/package.json')).version;
    if (v !== version) throw new Error(`packages/${r} is ${v}, this package ${version}: bump them together`);
  }
  const iconv = join(fetch(dep('@ai-ecoverse/wasm-libiconv'), 'iconv'), 'lib/libiconv.a');
  const heif = join(fetch(dep('@ai-ecoverse/wasm-libheif'), 'libheif'), 'lib');
  sh(`bash '${root}/scripts/emscripten-tree.sh' '${work}/em' > '${work}/em-env' && . '${work}/em-env' && plain="$(dirname "$EMSDK_RELEASE_LLVM")" && test -x "$plain/emscripten/em++" && ln -s "$plain" '${work}/plain' && printf "LLVM_ROOT = '%s'\\nBINARYEN_ROOT = '%s'\\nNODE_JS = '%s'\\nCACHE = '%s'\\n" "$EMSDK_RELEASE_LLVM" "$plain" "$(command -v node)" '${work}/plain-cache' > '${work}/plain-config'`);
  const plain = `unset EM_CACHE; export EM_CONFIG='${work}/plain-config' PATH="$(cd '${work}/plain/emscripten' && pwd -P):$PATH"; em++ --version | head -1`;
  const out = [];
  for (const [r, npm] of Object.entries(KITS)) {
    const kit = join(pkg, 'share', r, 'relink');
    if (!existsSync(join(kit, 'relink.sh'))) throw new Error(`no share/${r}/relink/relink.sh`);
    const meta = json(join(kit, 'kit.json'));
    if (meta.package !== npm || meta.version !== version) throw new Error(`share/${r}/relink/kit.json is ${meta.package}@${meta.version}, expected ${npm}@${version}`);
    const js = checkKitFlags(kit);
    const docs = checkKitDocs(pkg, kit);
    const ovr = join(work, `override-${r}`);
    const extra = r === 'imagemagick-heif' ? ['libheif.a', 'libde265.a', 'libdav1d.a'].map((a) => `'${join(heif, a)}'`).join(' ') : '';
    sh(`mkdir -p '${ovr}' && cp '${iconv}' '${kit}/libslicc_cred.a' '${kit}/libMagickCore-7.Q16HDRI.a' ${extra} '${ovr}/'`);
    const log = sh(`${plain} && bash '${kit}/relink.sh' '${work}/relinked-${r}' '${ovr}' 2>&1`);
    for (const a of ['libiconv.a', 'libslicc_cred.a', 'libMagickCore-7.Q16HDRI.a']) {
      if (!log.includes(`${a} from ${ovr}`)) throw new Error(`share/${r}/relink/relink.sh did not take ${a} from ${ovr}:\n${log}`);
    }
    const wasm = readFileSync(join(work, `relinked-${r}`, 'magick.wasm'));
    if (!WebAssembly.validate(wasm)) throw new Error(`${r}: relinked magick.wasm does not validate`);
    sh(`node '${root}/scripts/stack-first.mjs' '${work}/relinked-${r}/magick.wasm'`);
    if (Math.abs(wasm.length - meta.size) > meta.size * 0.02) throw new Error(`${r}: relinked magick.wasm is ${wasm.length} bytes, the kit's build ${meta.size}`);
    const sig = signature(wasm);
    if (hash(sig.imports) !== meta.imports) throw new Error(`${r}: relinked magick.wasm imports differ from kit.json`);
    if (hash(sig.exports) !== meta.exports) throw new Error(`${r}: relinked magick.wasm exports differ from kit.json`);
    const sec = [...customSections(wasm).keys()];
    if (!sec.includes('name')) throw new Error(`${r}: relinked magick.wasm has no name section`);
    if (sec.some((s) => s.startsWith('.debug'))) throw new Error(`${r}: relinked magick.wasm has DWARF (${sec.join(' ')}; homescoop#593)`);
    const glue = readFileSync(join(work, `relinked-${r}`, 'magick'), 'utf8');
    if (!glue.includes('callMain')) throw new Error(`${r}: relinked glue has no callMain`);
    out.push(`${r}: ${wasm.length} bytes (kit.json ${meta.size}), same ${sig.imports.length} imports and ${sig.exports.length} exports, name section, no DWARF, ${js.length} js libraries, README names ${docs.libs} libraries`);
  }
  const RELINK = '@ai-ecoverse/wasm-imagemagick-relink';
  const given = new Map();
  for (const t of runtimes) {
    const d = join(work, `given-${given.size}`);
    sh(`mkdir -p '${d}' && tar -xzf '${t}' -C '${d}'`);
    given.set(json(join(d, 'package/package.json')).name, { dir: join(d, 'package'), from: t });
  }
  for (const [r, npm] of Object.entries(KITS)) {
    const meta = json(join(pkg, 'share', r, 'relink/kit.json'));
    let rt = given.get(npm);
    if (!rt) {
      const peer = peerTarball(r);
      if (existsSync(peer)) {
        const got = sha256(readFileSync(peer));
        const d = join(work, `peer-${r}`);
        sh(`mkdir -p '${d}' && tar -xzf '${peer}' -C '${d}'`);
        rt = { dir: join(d, 'package'), from: `this run's ${peer} (${got})` };
      } else {
        const d = join(work, `registry-${r}`);
        const r2 = spawnSync('bash', ['-c', `mkdir -p '${d}' && cd '${d}' && npm pack '${npm}@${meta.version}' --silent && tar -xzf *.tgz`], { encoding: 'utf8' });
        if (r2.status !== 0) {
          throw new Error(`${npm}@${meta.version} is neither built in this run (scripts/peer-tarball.mjs found no host-${r}-prN, and gave ${peer}) nor on the registry: share/${r}/relink would ship without its runtime (homescoop#678)`);
        }
        rt = { dir: join(d, 'package'), from: `the registry's ${npm}@${meta.version}` };
      }
    }
    const m = json(join(rt.dir, 'package.json'));
    if (m.name !== npm || m.version !== meta.version) throw new Error(`${rt.from} is ${m.name}@${m.version}, share/${r}/relink/kit.json ${npm}@${meta.version}`);
    const got = sha256(readFileSync(join(rt.dir, 'bin/magick.wasm')));
    if (got !== meta.sha256) {
      throw new Error(`${npm}@${m.version} bin/magick.wasm from ${rt.from} is ${got}, but share/${r}/relink/kit.json names ${meta.sha256}: the kit is not that binary's build (homescoop#678)`);
    }
    if (m.homescoop?.relink !== RELINK) throw new Error(`${npm}@${m.version} package.json homescoop.relink is ${m.homescoop?.relink ?? '(none)'}, not ${RELINK}`);
    if (!readFileSync(join(rt.dir, 'THIRD-PARTY-NOTICES.md'), 'utf8').includes(`${RELINK}@${m.version}`)) {
      throw new Error(`${npm}@${m.version} THIRD-PARTY-NOTICES.md does not name ${RELINK}@${m.version}`);
    }
    out.push(`${npm}@${m.version} from ${rt.from}: bin/magick.wasm is the kit's build (sha256 ${got}), and it names ${RELINK}@${m.version}`);
  }
  console.log(`relink-check (wasm-imagemagick-relink ${version}): ${out.join('; ')}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
