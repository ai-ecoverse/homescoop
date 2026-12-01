import { checkGroups } from '../spawn-attributes.mjs';

export default async function (ctx) {
  ctx.assert.equal(ctx.installed[0].version, '3.4.11-26');
  ctx.assert.equal(ctx.kernel.version, '1.195.29');
  await checkGroups(ctx, { own: 'inherited', existing: 'inherited', missing: 'inherited' });
}
