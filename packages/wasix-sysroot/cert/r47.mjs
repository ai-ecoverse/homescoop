import { readFileSync } from 'node:fs';

const NAMESERVER = '100.100.100.100';
const state = { healed: false, dialled: [], asked: [] };

function question(q) {
  let at = 12;
  const labels = [];
  while (at < q.length && q[at] !== 0) {
    labels.push(Buffer.from(q.subarray(at + 1, at + 1 + q[at])).toString('latin1'));
    at += 1 + q[at];
  }
  return { name: labels.join('.').toLowerCase(), type: (q[at + 1] << 8) | q[at + 2], end: at + 5 };
}

function answer(q) {
  const { name, type, end } = question(q);
  state.asked.push(name);
  if (!state.healed && name.startsWith('silent.')) return null;
  const rcode = state.healed ? 0 : name.startsWith('servfail.') ? 2 : name.startsWith('nxdomain.') ? 3 : 0;
  const last = state.healed ? 8 : 7;
  const rr = rcode === 0 && type === 1 ? [0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 100, 64, 7, last] : [];
  const msg = [q[0], q[1], 0x80 | (q[2] & 0x01), 0x80 | rcode, 0, 1, 0, rr.length ? 1 : 0, 0, 0, 0, 0, ...q.subarray(12, end), ...rr];
  return Uint8Array.from([msg.length >> 8, msg.length & 0xff, ...msg]);
}

function peer(host, port) {
  let got = new Uint8Array(0);
  const out = [];
  let closed = false;
  let wake = null;
  const poke = () => {
    const w = wake;
    wake = null;
    if (w) w();
  };
  return {
    localAddr: '100.64.0.2:40000',
    remoteAddr: `${host}:${port}`,
    async write(bytes) {
      const next = new Uint8Array(got.length + bytes.length);
      next.set(got);
      next.set(bytes, got.length);
      got = next;
      const size = got.length >= 2 ? (got[0] << 8) | got[1] : -1;
      if (size >= 0 && got.length >= 2 + size) {
        const reply = answer(got.subarray(2, 2 + size));
        got = new Uint8Array(0);
        if (reply) out.push(reply);
        poke();
      }
      return bytes.length;
    },
    async read() {
      for (;;) {
        if (out.length) return out.shift();
        if (closed) return null;
        await new Promise((r) => {
          wake = r;
        });
      }
    },
    closeWrite() {},
    close() {
      closed = true;
      poke();
    },
  };
}

export const kernelOptions = {
  network: {
    uplink: {
      traits: { tcp: true, udp: false, ipv6: false },
      routes: { prefixes: ['100.64.0.0/10'], exit: false },
      nameserver: NAMESERVER,
      async dial({ host, port }) {
        state.dialled.push(`${host}:${port}`);
        if (host !== NAMESERVER || port !== 53) throw Object.assign(new Error(`nothing listens on ${host}:${port}`), { code: 'ECONNREFUSED' });
        return peer(host, port);
      },
    },
  },
};

const AGAIN = 'EAI_AGAIN Try again';
const NONAME = 'EAI_NONAME Name does not resolve';

export default async function ({ assert, kernelVersion, run, wasm }) {
  const baseline = process.env.R47_BASELINE === '1';
  const [maj, min] = String(kernelVersion).split('.').map(Number);
  assert.ok(maj > 1 || min >= 195, `slicc-kernel ${kernelVersion}: the uplink nameserver needs 1.195.29 or later here`);
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  if (baseline) assert.equal(marker, 'wasix-sysroot 2025.9.30-46');
  else {
    assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
    assert.ok(Number(marker.split('-').pop()) >= 47, marker);
  }
  const failed = baseline ? NONAME : AGAIN;
  const lines = (r) => {
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    return r.stdout.trimEnd().split('\n');
  };
  const first = await run(['r47', 'servfail.cert.test', 'nxdomain.cert.test', 'ok.cert.test', '*servfail.cert.test', '=servfail.cert.test', '=nxdomain.cert.test', '=ok.cert.test'], { cwd: '/tmp' });
  console.log(`slicc.libc: ${marker}\n${first.stdout.trimEnd()}`);
  assert.deepEqual(lines(first), [
    `getaddrinfo inet servfail.cert.test: ${failed}`,
    `getaddrinfo inet nxdomain.cert.test: ${NONAME}`,
    'getaddrinfo inet ok.cert.test: ok 100.64.7.7',
    `getaddrinfo unspec servfail.cert.test: ${failed}`,
    `gethostbyname servfail.cert.test: ${baseline ? 'HOST_NOT_FOUND' : 'TRY_AGAIN'}`,
    'gethostbyname nxdomain.cert.test: HOST_NOT_FOUND',
    'gethostbyname ok.cert.test: ok 100.64.7.7',
  ]);
  assert.ok(state.dialled.length > 0 && state.dialled.every((d) => d === `${NAMESERVER}:53`), `the kernel forwarded every lookup to the uplink's nameserver over TCP: ${state.dialled.join(', ')}`);
  for (const name of ['servfail.cert.test', 'nxdomain.cert.test', 'ok.cert.test']) assert.ok(state.asked.includes(name), `the nameserver was asked for ${name}: ${state.asked.join(', ')}`);
  const t0 = Date.now();
  const silent = await run(['r47', 'silent.cert.test'], { cwd: '/tmp' });
  const waited = Date.now() - t0;
  console.log(`${silent.stdout.trimEnd()} (after ${waited} ms)`);
  assert.deepEqual(lines(silent), [`getaddrinfo inet silent.cert.test: ${failed}`]);
  assert.ok(state.asked.includes('silent.cert.test'), `the nameserver was asked for silent.cert.test: ${state.asked.join(', ')}`);
  assert.ok(waited >= 5000, `a nameserver that never answers is a resolver timeout, not an at-once failure: ${waited} ms`);
  state.healed = true;
  const healed = await run(['r47', 'servfail.cert.test', 'silent.cert.test', '=servfail.cert.test'], { cwd: '/tmp' });
  console.log(healed.stdout.trimEnd());
  assert.deepEqual(lines(healed), [
    'getaddrinfo inet servfail.cert.test: ok 100.64.7.8',
    'getaddrinfo inet silent.cert.test: ok 100.64.7.8',
    'gethostbyname servfail.cert.test: ok 100.64.7.8',
  ]);
}
