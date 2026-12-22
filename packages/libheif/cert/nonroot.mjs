import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './lib/fixtures.mjs';
import { pagePngDigest } from './lib/page.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const REF = JSON.parse(readFileSync(join(here, 'fixtures', 'references.json'), 'utf8'));
const FATAL = /RuntimeError|Aborted|unreachable|memory access out of bounds|wasm trap/i;
const USER = 'hana';
const OTHER = 'ivo';
const HOME = `/home/${USER}`;
const SHARED = '/home/heifn';
const TOOLS = ['heif-dec', 'heif-convert'];
const CASES = [
  { input: 'rainbow-451x461.heic', shape: [451, 461, 8], host: REF.png['rainbow.png'].sha256 },
  { input: 'odd-1023x769.heic', shape: [1023, 769, 16], host: REF.png['odd.png'].sha256 },
  { input: 'gradient-61x47.avif', shape: [61, 47, 8], host: 'bc3b8fff05853a08e37001a96625bbfb7f66bc333c10c0dfb02a844f371d1ab5' },
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stem = (f) => f.replace(/\.[^.]+$/, '');

export default async function nonroot(ctx) {
  const { assert, page } = ctx;
  assert.equal(ctx.users, 'enforce', 'nonroot.mjs runs under users enforce (cert/meta.json)');
  await ctx.addUser({ name: USER });
  await ctx.addUser({ name: OTHER });
  for (const c of CASES) {
    const bytes = await fixture(c.input);
    await ctx.write(`${HOME}/${c.input}`, bytes);
    await ctx.write(`${SHARED}/${c.input}`, bytes);
  }
  const digest = (path) => page.evaluate(pagePngDigest, path, [], []);
  const as = (user, argv) => ctx.run(argv, { cwd: user ? `/home/${user}` : '/root', ...(user && { user }) });
  const decode = async (user, tool, input, out) => {
    const who = `${user ?? 'root'}: ${tool} ${input} ${out}`;
    const r = await as(user, [tool, input, out]);
    assert.equal(r.status, 0, `${who}: rc ${r.status} ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, new RegExp(`^File contains 1 image\\nWritten to ${esc(out)}\\n$`), `${who}: ${r.stdout}`);
    assert.doesNotMatch(r.stderr, FATAL, who);
    const got = await digest(out.startsWith('/') ? out : `/home/${user}/${out}`);
    assert.ok(got, `${who}: no PNG written`);
    return { width: got.width, height: got.height, depth: got.depth, colorType: got.colorType, sha256: got.sha256 };
  };

  const pixels = {};
  for (const c of CASES) {
    const s = stem(c.input);
    for (const tool of TOOLS) {
      const root = await decode(null, tool, `${SHARED}/${c.input}`, `/root/${tool}-${s}.png`);
      assert.deepEqual([root.width, root.height, root.depth], c.shape, `root's ${tool} ${c.input}: shape`);
      assert.equal(root.sha256, c.host, `root's ${tool} ${c.input}: pixels equal host libheif 1.23.6's`);
      pixels[c.input] = root;
      for (const out of [`${tool}-${s}.png`, `/tmp/${USER}-${tool}-${s}.png`]) {
        const got = await decode(USER, tool, c.input, out);
        assert.deepEqual(got, root, `${USER}'s ${tool} ${c.input} into ${out.startsWith('/') ? out : `${HOME}/${out}`}: the same pixels as root's run`);
      }
    }
  }

  const refused = async (argv, rc, re, what) => {
    const r = await as(OTHER, argv);
    assert.equal(r.status, rc, `${what}: rc ${r.status} ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re, `${what}: ${r.stderr}`);
    assert.doesNotMatch(r.stdout + r.stderr, FATAL, what);
    assert.doesNotMatch(r.stdout, /Written to/, `${what}: ${r.stdout}`);
  };
  const mine = `/tmp/${USER}-heif-dec-${stem(CASES[0].input)}.png`;
  for (const tool of TOOLS) {
    const out = `/tmp/${OTHER}-${tool}.png`;
    await refused([tool, `${HOME}/${CASES[0].input}`, out], 10, /^Input file does not exist\.\n$/, `${OTHER}'s ${tool} can't read ${USER}'s ${CASES[0].input} in her 0700 home`);
    assert.equal(await digest(out), null, `${out} not written`);
    const into = `${HOME}/${OTHER}-${tool}.png`;
    await refused([tool, `${SHARED}/${CASES[0].input}`, into], 1, /could not write image/, `${OTHER}'s ${tool} into ${USER}'s 0700 home must fail`);
    assert.equal(await digest(into), null, `${into} not written`);
    await refused([tool, `${SHARED}/${CASES[1].input}`, mine], 1, /could not write image/, `${OTHER}'s ${tool} over ${USER}'s ${mine} must fail`);
    const kept = await digest(mine);
    assert.equal(kept?.sha256, pixels[CASES[0].input].sha256, `${USER}'s ${mine} is left as it was`);
  }
  const again = await decode(USER, 'heif-dec', `${SHARED}/${CASES[1].input}`, mine);
  assert.deepEqual(again, pixels[CASES[1].input], `${USER} can write over her own ${mine}`);
  console.log(`nonroot: as ${USER}, heif-dec and heif-convert decode HEIC (8 and 16 bit) and AVIF into her 0700 home and into /tmp with the same pixels as root's run; ${OTHER} can't read her home, write into it, or write over her file in /tmp (rc 10 and 1, no trap)`);
}
