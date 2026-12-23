import { pyDeps } from '../../../scripts/browser-cert/py-deps.mjs';

export default async function (ctx) {
  await pyDeps(ctx, { pkg: 'py-matplotlib' });
}
