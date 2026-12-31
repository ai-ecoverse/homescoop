import { features } from '../test/goldens.mjs';

export default async function (ctx) {
  const { run, assert } = ctx;
  const differ = [];
  for (const c of features) {
    const r = await run(['html-to-markdown', ...c.args], { stdin: c.input(), cwd: '/home' });
    if (r.status !== 0 || r.stderr !== '' || r.stdout !== c.expected) {
      differ.push(c.name);
      console.log(`features: ${c.name}: rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`);
    }
  }
  assert.equal(differ.length, 0, `rows that differ from native html2markdown: ${differ.join('; ')}`);
  console.log(`features: ${features.map((c) => c.name).join(', ')} match native html2markdown byte for byte`);
}
