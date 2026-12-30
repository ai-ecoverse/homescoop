const BASE = 0x400000;
const RVA = 0x1000;
const RAW = 0x200;

export function program({ code, socket = false, ldap = false }) {
  const imports = [['KERNEL32.dll', ['ExitProcess']]];
  if (socket) imports.push(['WS2_32.dll', ['WSAStartup', 'socket']]);
  if (ldap) imports.push(['WLDAP32.dll', ['ldap_unbind']]);
  const body = Buffer.alloc(0x800);
  let at = 0x100;
  const put = (bytes) => {
    const here = at;
    bytes.copy(body, at);
    at = (at + bytes.length + 3) & ~3;
    return RVA + here;
  };
  const slots = {};
  const table = 0x80;
  imports.forEach(([dll, names], i) => {
    const thunks = Buffer.alloc(4 * (names.length + 1));
    names.forEach((name, n) => thunks.writeUInt32LE(put(Buffer.from(`\0\0${name}\0`, 'latin1')), 4 * n));
    const lookup = put(thunks);
    const bound = put(thunks);
    names.forEach((name, n) => {
      slots[name] = BASE + bound + 4 * n;
    });
    [lookup, 0, 0, put(Buffer.from(`${dll}\0`, 'latin1')), bound].forEach((value, n) => body.writeUInt32LE(value, table + 20 * i + 4 * n));
  });
  const u32 = (value) => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24];
  const call = (name) => [0xff, 0x15, ...u32(slots[name])];
  const text = [0x81, 0xec, ...u32(0x200)];
  if (socket) text.push(0x54, 0x68, ...u32(0x202), ...call('WSAStartup'), 0x6a, 6, 0x6a, 1, 0x6a, 2, ...call('socket'));
  text.push(0x6a, code, ...call('ExitProcess'));
  Buffer.from(text).copy(body, 0);
  const head = Buffer.alloc(RAW);
  head.write('MZ', 0, 'latin1');
  head.writeUInt32LE(0x40, 0x3c);
  head.write('PE\0\0', 0x40, 'latin1');
  [0x14c, 1].forEach((value, n) => head.writeUInt16LE(value, 0x44 + 2 * n));
  head.writeUInt16LE(0xe0, 0x54);
  head.writeUInt16LE(0x103, 0x56);
  const optional = 0x58;
  head.writeUInt16LE(0x10b, optional);
  const fields = { 4: body.length, 16: RVA, 20: RVA, 24: RVA, 28: BASE, 32: 0x1000, 36: RAW, 56: 0x2000, 60: RAW, 72: 0x100000, 76: 0x1000, 80: 0x100000, 84: 0x1000, 92: 16, 104: RVA + table, 108: 20 * (imports.length + 1) };
  for (const [offset, value] of Object.entries(fields)) head.writeUInt32LE(value, optional + Number(offset));
  [[0x28, 4], [0x30, 4], [0x44, 3]].forEach(([offset, value]) => head.writeUInt16LE(value, optional + offset));
  const section = optional + 0xe0;
  head.write('.text', section, 'latin1');
  [body.length, RVA, body.length, RAW].forEach((value, n) => head.writeUInt32LE(value, section + 8 + 4 * n));
  head.writeUInt32LE(0xe0000060, section + 36);
  return Buffer.concat([head, body]);
}
