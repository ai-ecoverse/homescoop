import { createHash, createSign, generateKeyPairSync } from 'node:crypto';

const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const number = (bytes) => BigInt(`0x${Buffer.from(bytes, 'base64url').toString('hex')}`);
const mpi = (x) => {
  const hex = x.toString(16);
  return Buffer.concat([u16(x.toString(2).length), Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex')]);
};
const packet = (tag, ...body) => {
  const all = Buffer.concat(body);
  return Buffer.concat([Buffer.from([0xc0 | tag, 255]), u32(all.length), all]);
};
const hashedKey = (pub) => Buffer.concat([Buffer.from([0x99]), u16(pub.length), pub]);
const secret = (pub, ...mpis) => {
  const all = Buffer.concat(mpis);
  return [pub, Buffer.from([0]), all, u16(all.reduce((a, b) => (a + b) & 0xffff, 0))];
};
const inverse = (a, m) => {
  let [r0, r1, s0, s1] = [a % m, m, 1n, 0n];
  while (r1) [r0, r1, s0, s1] = [r1, r0 % r1, s1, s0 - (r0 / r1) * s1];
  return ((s0 % m) + m) % m;
};

function cv448(first) {
  for (;;) {
    const jwk = generateKeyPairSync('x448').privateKey.export({ format: 'jwk' });
    const [q, d] = [jwk.x, jwk.d].map((x) => Buffer.from(x, 'base64url'));
    if (q[0] === first && d[0]) return { q: number(jwk.x), d: number(jwk.d) };
  }
}

export function secretKey(uid, { largerPrimeFirst = false, cv448StartsWith } = {}) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = privateKey.export({ format: 'jwk' });
  const [n, e, d] = [jwk.n, jwk.e, jwk.d].map(number);
  const [p, q] = [jwk.p, jwk.q].map(number).sort((a, b) => ((a < b) !== largerPrimeFirst ? -1 : 1));
  const made = 0x60000000;
  const pub = Buffer.concat([Buffer.from([4]), u32(made), Buffer.from([1]), mpi(n), mpi(e)]);
  const id = createHash('sha1').update(hashedKey(pub)).digest().subarray(12);
  const signature = (type, usage, signed) => {
    const area = Buffer.concat([Buffer.from([5, 2]), u32(made + 1), Buffer.from([2, 27, usage])]);
    const head = Buffer.concat([Buffer.from([4, type, 1, 8]), u16(area.length), area]);
    const data = Buffer.concat([hashedKey(pub), signed, head, Buffer.from([4, 255]), u32(head.length)]);
    const sig = createSign('sha256').update(data).sign(privateKey);
    return packet(2, head, Buffer.from([0, 10, 9, 16]), id, createHash('sha256').update(data).digest().subarray(0, 2), mpi(number(sig)));
  };
  const name = Buffer.from(uid);
  const out = [packet(5, ...secret(pub, mpi(d), mpi(p), mpi(q), mpi(inverse(p, q)))), packet(13, name), signature(0x13, cv448StartsWith ? 0x03 : 0x0f, Buffer.concat([Buffer.from([0xb4]), u32(name.length), name]))];
  if (cv448StartsWith) {
    const key = cv448(cv448StartsWith);
    const sub = Buffer.concat([Buffer.from([4]), u32(made), Buffer.from([18, 3, 0x2b, 0x65, 0x6f]), mpi(key.q), Buffer.from([3, 1, 10, 9])]);
    out.push(packet(7, ...secret(sub, mpi(key.d))), signature(0x18, 0x0c, hashedKey(sub)));
  }
  return Buffer.concat(out);
}
