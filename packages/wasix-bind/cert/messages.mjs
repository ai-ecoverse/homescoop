const NS = '100.100.100.100';

const zone = (req) => {
  const b = req.tcp;
  if (b.length < 2 || b.length < 2 + ((b[0] << 8) | b[1])) return null;
  const q = b.slice(2);
  const u16 = (n) => [(n >> 8) & 255, n & 255];
  const text = (s) => [...new TextEncoder().encode(s)];
  let i = 12;
  const labels = [];
  while (q[i]) {
    labels.push(new TextDecoder().decode(q.slice(i + 1, i + 1 + q[i])));
    i += q[i] + 1;
  }
  const uri = (target) => [0xc0, 0x0c, ...u16(256), 0, 1, 0, 0, 0, 60, ...u16(4 + target.length), ...u16(10), ...u16(1), ...text(target)];
  const ede = (code) => [0, ...u16(41), ...u16(1232), 0, 0, 0, 0, ...u16(6), ...u16(15), ...u16(2), ...u16(code)];
  const [ans, opt] = {
    'uri.test': [uri('https://example.test/'), []],
    'empty-uri.test': [uri(''), []],
    'ede.test': [[], ede(30)],
  }[labels.join('.').toLowerCase()];
  const a = new Uint8Array([
    q[0], q[1], 0x81, 0x80, ...u16(1), ...u16(ans.length ? 1 : 0), 0, 0, ...u16(opt.length ? 1 : 0),
    ...q.slice(12, i + 5), ...ans, ...opt,
  ]);
  return new Uint8Array([...u16(a.length), ...a]);
};

export default async function (ctx) {
  const { run, assert, uplink } = ctx;
  await uplink({ peers: { [`${NS}:53`]: { tcp: zone.toString() } } });
  const dig = async (name, type) => {
    const r = await run(['timeout', '20', 'dig', '+tcp', '+tries=1', '+time=5', `@${NS}`, name, type], { cwd: '/home' });
    return `rc=${r.status}\n${r.stdout}${r.stderr}`;
  };
  const good = await dig('uri.test', 'URI');
  assert.match(good, /^uri\.test\.\t+60\tIN\tURI\t10 1 "https:\/\/example\.test\/"$/m, `a URI record prints: ${good}`);
  const empty = await dig('empty-uri.test', 'URI');
  assert.match(empty, /^;; Warning: Message parser reports malformed message packet\.$/m, `a URI record with an empty target is malformed: ${empty}`);
  assert.doesNotMatch(empty, /ANSWER SECTION/, empty);
  const ede = await dig('ede.test', 'A');
  assert.match(ede, /^; EDE: 30 \(Invalid Query Type\)$/m, `extended error 30 has its name: ${ede}`);
  console.log('messages: a URI record prints, one with an empty target is reported as malformed and left out, and extended DNS error 30 is named');
}
