import { pyImport } from '../../../scripts/browser-cert/py-import.mjs';

export default async function (ctx) {
  await pyImport(ctx, { pkg: 'py-numpy', module: 'numpy', version: '2.5.5', minExt: 19 });
}
