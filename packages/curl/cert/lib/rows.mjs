const first = (err) => String(err?.message ?? err).split('\n')[0];

export async function runRows(assert, spec, rows) {
  const failed = [];
  for (const [name, check] of rows) {
    try {
      await check();
    } catch (err) {
      failed.push(`  ${name} | ${first(err)}`);
    }
  }
  assert.equal(failed.length, 0, `${spec}: ${failed.length} of ${rows.length} rows failed\n${failed.join('\n')}`);
  console.log(`${spec}: ${rows.length} rows pass\n${rows.map(([name]) => `  ${name}`).join('\n')}`);
}

export const rawPeer = (reply) => ({
  tcp: `({ tcp }) => (new TextDecoder().decode(tcp).includes('\\r\\n\\r\\n') ? ${JSON.stringify(reply)} : null)`,
});
