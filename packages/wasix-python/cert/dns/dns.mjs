function dnsPeer({ tcp }) {
  if (tcp.length < 2 || tcp.length < 2 + ((tcp[0] << 8) | tcp[1])) return null;
  const q = tcp.subarray(2, 2 + ((tcp[0] << 8) | tcp[1]));
  let at = 12;
  const labels = [];
  while (q[at] !== 0) {
    labels.push(String.fromCharCode(...q.subarray(at + 1, at + 1 + q[at])));
    at += 1 + q[at];
  }
  const end = at + 5;
  const name = labels.join('.').toLowerCase();
  const type = (q[at + 1] << 8) | q[at + 2];
  const rcode = name.startsWith('servfail.') ? 2 : name.startsWith('nxdomain.') ? 3 : 0;
  const answer = rcode === 0 && type === 1 ? [0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 100, 64, 7, 7] : [];
  const msg = [q[0], q[1], 0x80 | (q[2] & 0x01), 0x80 | rcode, 0, 1, 0, answer.length ? 1 : 0, 0, 0, 0, 0, ...q.subarray(12, end), ...answer];
  return new Uint8Array([msg.length >> 8, msg.length & 0xff, ...msg]);
}

function healedPeer({ tcp }) {
  if (tcp.length < 2 || tcp.length < 2 + ((tcp[0] << 8) | tcp[1])) return null;
  const q = tcp.subarray(2, 2 + ((tcp[0] << 8) | tcp[1]));
  let at = 12;
  while (q[at] !== 0) at += 1 + q[at];
  const end = at + 5;
  const type = (q[at + 1] << 8) | q[at + 2];
  const answer = type === 1 ? [0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 100, 64, 7, 8] : [];
  const msg = [q[0], q[1], 0x80 | (q[2] & 0x01), 0x80, 0, 1, 0, answer.length ? 1 : 0, 0, 0, 0, 0, ...q.subarray(12, end), ...answer];
  return new Uint8Array([msg.length >> 8, msg.length & 0xff, ...msg]);
}

const PROBE = String.raw`
import json, socket, sys
out = {"EAI_AGAIN": socket.EAI_AGAIN, "EAI_NONAME": socket.EAI_NONAME, "EAI_NODATA": getattr(socket, "EAI_NODATA", None), "names": {}}
for host in sys.argv[1:]:
    try:
        out["names"][host] = {"ok": sorted({a[4][0] for a in socket.getaddrinfo(host, 80, socket.AF_INET, socket.SOCK_STREAM)})}
    except socket.gaierror as e:
        out["names"][host] = {"errno": e.errno, "strerror": e.strerror}
try:
    out["gethostbyname"] = socket.gethostbyname(sys.argv[1])
except socket.gaierror as e:
    out["gethostbyname"] = [e.errno, e.strerror]
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, write, assert, uplink, uplinkLog } = ctx;
  await write('/tmp/dns_probe.py', PROBE);
  await uplink({ names: {}, peers: { '100.100.100.100:53': { tcp: dnsPeer.toString() } } });
  const names = ['servfail.cert.test', 'nxdomain.cert.test', 'ok.cert.test', 'servfail.cert.test'];
  const r = await run(['python3', '/tmp/dns_probe.py', ...names], { cwd: '/tmp' });
  assert.equal(r.status, 0, `dns probe: rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  const o = JSON.parse(r.stdout.trim());
  const show = JSON.stringify(o);
  const log = await uplinkLog();
  assert.ok(log.dialled.some((d) => d.host === '100.100.100.100' && d.port === 53), `the kernel forwarded the lookups to the uplink's nameserver over TCP: ${JSON.stringify(log)}`);
  assert.deepEqual(o.names['ok.cert.test'], { ok: ['100.64.7.7'] }, `a NOERROR answer resolves: ${show}`);
  assert.equal(o.names['servfail.cert.test'].errno, o.EAI_AGAIN, `SERVFAIL is socket.EAI_AGAIN (${o.EAI_AGAIN}), a temporary failure worth a retry, not a missing name (homescoop#2141): ${show}`);
  assert.match(o.names['servfail.cert.test'].strerror, /temporary failure/i, show);
  assert.deepEqual(o.gethostbyname, [o.EAI_AGAIN, o.names['servfail.cert.test'].strerror], `socket.gethostbyname of the SERVFAIL name: ${show}`);
  const nx = o.names['nxdomain.cert.test'];
  assert.ok(nx.errno !== undefined && nx.errno !== o.EAI_AGAIN, `NXDOMAIN stays a missing name, not EAI_AGAIN: ${show}`);
  assert.ok([o.EAI_NONAME, o.EAI_NODATA].includes(nx.errno), `NXDOMAIN is EAI_NONAME or EAI_NODATA: ${show}`);
  await uplink({ names: {}, peers: { '100.100.100.100:53': { tcp: healedPeer.toString() } } });
  const again = await run(['python3', '/tmp/dns_probe.py', 'servfail.cert.test'], { cwd: '/tmp' });
  assert.equal(again.status, 0, `dns probe after the server heals: rc=${again.status}\n${again.stdout}\n${again.stderr}`);
  const healed = JSON.parse(again.stdout.trim());
  assert.deepEqual(healed.names['servfail.cert.test'], { ok: ['100.64.7.8'] }, `the SERVFAIL wasn't cached: the retry gets the healed server's answer: ${again.stdout}`);
  console.log(`dns: through the uplink's nameserver, SERVFAIL gives socket.gaierror ${o.names['servfail.cert.test'].errno} '${o.names['servfail.cert.test'].strerror}' (socket.EAI_AGAIN is ${o.EAI_AGAIN}) from getaddrinfo and gethostbyname, NXDOMAIN ${nx.errno} '${nx.strerror}', NOERROR 100.64.7.7; a retry after the server heals resolves 100.64.7.8`);
}
