export default async function (ctx) {
  const { assert, read } = ctx
  const readme = await read('node_modules/@ai-ecoverse/wasi-ntfy/README.md')
  assert.ok(readme, 'README.md is installed')
  assert.match(readme, /The command runs as the user who started `ntfy sub`, with that user's\nprivileges/)
  assert.match(readme, /Treat everything in a message \(`NTFY_\*`\)\nas untrusted input/)
  assert.match(readme, /On seven, `slicc ntfy setup` gives `ntfy` its token/)
  assert.match(readme, /`slicc ntfy hook add <name>` makes a webhook URL/)
  assert.match(readme, /the vault doesn't fill a\s+placeholder sent there/)
  assert.doesNotMatch(readme, /Keep the token in the vault/)
  assert.match(readme, /@reboot ntfy sub --from-config/)
  assert.match(readme, /`ntfy` sends `client\.yml`'s `default-token`, the\s+gateway's, to that server too/)
  assert.doesNotMatch(readme, /several topics \(`a,b`\)/)
  assert.match(readme, /`ntfy sub https:\/\/ntfy\.sliccy\.ai\/a,b '<command>'`/)
  assert.match(readme, /ntfy refuses a bare `a,b`/)
}
