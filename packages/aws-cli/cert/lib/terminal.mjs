async function session(argv, replies, limitMs) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const decoder = new TextDecoder();
  let raw = '';
  let out = '';
  let answered = 0;
  let from = 0;
  const terminal = await window.kernel.openTerminal(argv, { cols: 200, rows: 40, cwd: '/home', env: {} });
  terminal.onData = (bytes) => {
    raw += decoder.decode(bytes, { stream: true });
    const asked = raw.split('\x1b[6n').length - 1;
    for (; answered < asked; answered++) terminal.write('\x1b[1;1R');
    out = raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
  };
  let exited = null;
  terminal.exited.then((status) => {
    exited = status;
  });
  for (const [expect, reply] of replies) {
    const until = Date.now() + limitMs;
    let found;
    while (!(found = new RegExp(expect).exec(out.slice(from))) && exited === null && Date.now() < until) await sleep(50);
    if (!found) {
      if (exited === null) terminal.close();
      return { status: exited, missing: expect, out };
    }
    from += found.index + found[0].length;
    await sleep(500);
    const state = /[?&]state=([0-9a-f-]+)/.exec(out)?.[1];
    terminal.write(reply === null ? `${btoa(`code=cert-code&state=${state}`)}\r` : reply);
  }
  const status = await Promise.race([terminal.exited, sleep(limitMs).then(() => null)]);
  if (status === null) terminal.close();
  await sleep(50);
  return { status, out };
}

export const CODE = ['Enter the authorization code', null];

export async function onTerminal(ctx, argv, replies) {
  const r = await ctx.page.evaluate(session, argv, replies, 90000);
  ctx.assert.equal(r.missing, undefined, `${argv.join(' ')}: no /${r.missing}/ (exited ${r.status}):\n${r.out}`);
  ctx.assert.doesNotMatch(r.out, /Traceback/, r.out);
  return { status: r.status, text: r.out };
}
