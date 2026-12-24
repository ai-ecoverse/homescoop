const SCRATCH = 65536;
const RANDOM_AT = 11;
const RANDOM_BYTES = 32;

function api(m) {
  const scratch = m._malloc(SCRATCH);
  const lend = (bytes, fn) => {
    const at = m._malloc(bytes.length + 1);
    m.HEAPU8.set(bytes, at);
    m.HEAPU8[at + bytes.length] = 0;
    const got = fn(at, bytes.length);
    m._free(at);
    return got;
  };
  const take = (session) => {
    const parts = [];
    while (m._tls_out_size(session) > 0) {
      const n = m._tls_out_take(session, scratch, SCRATCH);
      parts.push(...m.HEAPU8.slice(scratch, scratch + n));
    }
    return Uint8Array.from(parts);
  };
  const text = (session) => {
    const n = m._tls_read(session, scratch, SCRATCH);
    return n > 0 ? new TextDecoder().decode(m.HEAPU8.slice(scratch, scratch + n)) : '';
  };
  const error = () => {
    m._tls_strerror(m._tls_last_error(), scratch, 256);
    return new TextDecoder().decode(m.HEAPU8.slice(scratch, m.HEAPU8.indexOf(0, scratch)));
  };
  return { lend, take, text, error };
}

function newClient(m, { ca, host }) {
  const { lend } = api(m);
  const store = m._tls_ca_new();
  if (!store || lend(ca, (at, n) => m._tls_ca_add_der(store, at, n)) !== 0) return 0;
  return lend(new TextEncoder().encode(host), (at, n) => m._tls_client_new_name(store, at, n, 0, 0, 0));
}

function handshake(m, given) {
  const { lend, take, text, error } = api(m);
  const leaf = lend(given.chain, (c, cn) => lend(given.key, (k, kn) => m._tls_leaf_import(c, cn, k, kn, 0, 0)));
  const client = newClient(m, given);
  const server = leaf && m._tls_server_new(leaf, 0, 0, 0, 0);
  if (!client || !server) throw new Error(`no session: ${error()}`);
  let hello;
  for (let i = 0; i < 20 && !(m._tls_handshake_done(client) && m._tls_handshake_done(server)); i++) {
    m._tls_handshake(client);
    const out = take(client);
    hello ??= out;
    if (out.length) lend(out, (at, n) => m._tls_feed(server, at, n));
    m._tls_handshake(server);
    const back = take(server);
    if (back.length) lend(back, (at, n) => m._tls_feed(client, at, n));
  }
  const say = (from, to, words) => {
    lend(new TextEncoder().encode(words), (at, n) => m._tls_write(from, at, n));
    const out = take(from);
    lend(out, (at, n) => m._tls_feed(to, at, n));
    return text(to);
  };
  const random = Array.from(hello.slice(RANDOM_AT, RANDOM_AT + RANDOM_BYTES), (b) => b.toString(16).padStart(2, '0')).join('');
  return { verify: m._tls_verify_result(client), said: say(client, server, 'ping') + say(server, client, 'pong'), random };
}

async function without(change, load, given) {
  const undo = change();
  try {
    const m = await load();
    const leaf = m._tls_leaf_new();
    const first = leaf ? 'a key' : api(m).error();
    const client = newClient(m, given);
    return [first, client ? 'a client session' : api(m).error()];
  } finally {
    undo();
  }
}

const replace = (getRandomValues) => {
  const real = globalThis.crypto.getRandomValues;
  Object.defineProperty(globalThis.crypto, 'getRandomValues', { configurable: true, value: getRandomValues });
  return () => {
    delete globalThis.crypto.getRandomValues;
    if (globalThis.crypto.getRandomValues !== real) Object.defineProperty(globalThis.crypto, 'getRandomValues', { configurable: true, value: real });
  };
};
const failing = () => replace(() => { throw new Error('no entropy'); });
const missing = () => {
  const own = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const real = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
  return () => {
    if (own) Object.defineProperty(globalThis, 'crypto', own);
    else delete globalThis.crypto;
    if (globalThis.crypto !== real) Object.defineProperty(globalThis, 'crypto', { configurable: true, value: real });
  };
};

async function counted(load, given) {
  let calls = 0;
  let next = 1;
  const undo = replace((bytes) => {
    calls++;
    for (let i = 0; i < bytes.length; i++) bytes[i] = next = (next * 75 + 74) % 65537 & 255;
    return bytes;
  });
  try {
    return { random: handshake(await load(), given).random, calls };
  } finally {
    undo();
  }
}

export async function probe(load, given) {
  const m = await load();
  const runs = [handshake(m, given), handshake(m, given), handshake(await load(), given)];
  return { runs, counted: [await counted(load, given), await counted(load, given)], failing: await without(failing, load, given), missing: await without(missing, load, given), after: handshake(await load(), given).said };
}
