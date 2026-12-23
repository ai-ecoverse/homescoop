import { PERL, inPerlRange, perlRange } from '../../../scripts/check-exact-pins.mjs';

const NAME = '@ai-ecoverse/wasix-autoconf';
const parts = (floor) => /^>=(\d+)\.(\d+)\.(\d+)$/.exec(floor).slice(1).map(Number);
const above = (a, b) => {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
};

export default async function floor(ctx) {
  const { run, read, assert } = ctx;
  const manifest = async (name) => JSON.parse(await read(`/node_modules/${name}/package.json`));
  const own = await manifest(NAME);
  const declared = own.engines?.['slicc-kernel'];
  assert.ok(declared, `wasix-autoconf ${own.version} declares no engines.slicc-kernel, so its manifest claims every kernel`);

  const floors = [];
  for (const [dep, pin] of Object.entries(own.dependencies)) {
    const m = await manifest(dep);
    if (dep === PERL) assert.ok(perlRange(pin) && inPerlRange(m.version, pin), `the tarball takes ${dep} ${pin}, not the ${m.version} beside it, so an install gets a second perl`);
    else assert.equal(m.version, pin, `the tarball pins ${dep} ${pin}, the cert runs ${m.version} (cert/meta.json needsInstall)`);
    if (m.engines?.['slicc-kernel']) floors.push({ dep: `${dep}@${m.version}`, floor: m.engines['slicc-kernel'] });
  }
  assert.ok(floors.length > 0, 'a pinned dependency has a kernel floor');
  const highest = floors.reduce((a, b) => (above(parts(b.floor), parts(a.floor)) ? b : a));
  assert.ok(!above(parts(highest.floor), parts(declared)), `engines.slicc-kernel ${declared} is at or above the highest floor of the dependencies here, ${highest.dep}'s ${highest.floor}`);

  const kernel = ctx.kernel?.version;
  if (kernel) assert.ok(!above(parts(declared), parts(`>=${kernel}`)), `the cert kernel ${kernel} meets ${declared}`);
  const r = await run(['autoconf', '--version'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `autoconf --version on slicc-kernel ${kernel}: rc=${r.status} ${r.stderr}`);
  console.log(`floor: wasix-autoconf ${own.version} declares ${declared}, takes ${PERL} from ${perlRange(own.dependencies[PERL]).floor} to ${perlRange(own.dependencies[PERL]).last} (${floors.map((f) => `${f.dep} ${f.floor}`).join(', ')}), and runs on slicc-kernel ${kernel}`);
}
