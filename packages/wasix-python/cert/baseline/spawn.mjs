import { observe } from '../spawn-attributes.mjs';

export default async function (ctx) {
  ctx.assert.equal(ctx.installed[0].version, '3.15.2-1');
  ctx.assert.equal(ctx.kernel.version, '1.195.29');
  const { parent, session, group, newgroup, mask, empty } = await observe(ctx);
  ctx.assert.equal(session.session, parent.session);
  ctx.assert.notEqual(session.session, session.pid);
  ctx.assert.equal(group, 'ENOTSUP');
  ctx.assert.equal(newgroup.group, parent.group);
  ctx.assert.notEqual(newgroup.group, newgroup.pid);
  ctx.assert.deepEqual(mask.mask, parent.mask);
  ctx.assert.deepEqual(empty.mask, parent.mask);
  console.log('spawn-attributes NEGATIVE: 3.15.2-1 kept the parent session, group and mask and rejected process_group=0');
}
