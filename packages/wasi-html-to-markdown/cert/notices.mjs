import { noticesSpec } from '../../../scripts/browser-cert/notices.mjs';

const spec = noticesSpec(import.meta.url);
const NET_MINOR = 64;
const LICENCES = {
  'github.com/JohannesKaufmann/dom': 'MIT',
  'github.com/agnivade/levenshtein': 'MIT',
  'github.com/andybalholm/cascadia': 'BSD-2-Clause',
  'github.com/aymanbagabas/go-osc52/v2': 'MIT',
  'github.com/bmatcuk/doublestar/v4': 'MIT',
  'github.com/lucasb-eyer/go-colorful': 'MIT',
  'github.com/mattn/go-isatty': 'MIT',
  'github.com/muesli/termenv': 'MIT',
  'github.com/rivo/uniseg': 'MIT',
  'golang.org/x/net': 'BSD-3-Clause',
};

export default async function (ctx) {
  await spec(ctx);
  const { read, readBytes, assert, npmName, installed } = ctx;
  const wasm = Buffer.from(await readBytes(`/node_modules/${npmName}/bin/html2markdown.wasm`)).toString('latin1');
  const linked = Object.fromEntries([...wasm.matchAll(/\ndep\t(\S+)\t(v\S+)\t/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.keys(linked).sort(), Object.keys(LICENCES).sort(), 'the modules html2markdown.wasm links');
  const net = linked['golang.org/x/net'];
  assert.ok(Number(/^v0\.(\d+)\./.exec(net)?.[1]) >= NET_MINOR, `html2markdown.wasm links golang.org/x/net ${net}, older than v0.${NET_MINOR}.0`);
  const licence = await read(`/node_modules/${npmName}/LICENSE`);
  assert.match(licence, /^MIT License\n\nCopyright \(c\) 2018 Johannes Kaufmann\n/);
  assert.match(licence, /Permission is hereby granted, free of charge/);
  const notices = await read(`/node_modules/${npmName}/THIRD-PARTY-NOTICES.md`);
  assert.ok(notices.includes(`html2markdown.wasm is html-to-markdown ${installed[0].homescoop.upstream} (MIT; see LICENSE)`), notices.slice(0, 300));
  assert.deepEqual(notices.match(/^## .*$/gm), [
    '## Go 1.27.5 runtime and standard library (BSD-3-Clause)',
    ...Object.entries(LICENCES).map(([name, id]) => `## ${name} ${linked[name]} (${id})`),
  ]);
  console.log(`notices: LICENSE is html-to-markdown's MIT licence; THIRD-PARTY-NOTICES.md has Go and the ${Object.keys(linked).length} linked modules, at the versions in html2markdown.wasm, with their licence texts`);
}
