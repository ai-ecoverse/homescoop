import { readFileSync } from 'node:fs';
import { pyImport } from '../../../scripts/browser-cert/py-import.mjs';

const VERSION = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8').match(/^version: "(\d+\.\d+\.\d+)"$/m)[1];

export default async function (ctx) {
  await pyImport(ctx, { pkg: 'py-cryptography', module: 'cryptography', version: VERSION, minExt: 1, dist: 'cryptography' });
}
