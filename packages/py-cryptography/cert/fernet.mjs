const SCRIPT = String.raw`
import json
from cryptography.fernet import Fernet, InvalidToken, MultiFernet
def outcome(fn):
    try:
        return fn()
    except (TypeError, ValueError, InvalidToken) as e:
        return type(e).__name__
def refused(fn):
    return outcome(lambda: (fn(), "accepted")[1])
canonical = b"dev0" * 10 + b"des="
first = b"dev1" * 10 + b"des="
ref = Fernet(canonical)
token = ref._encrypt_from_parts(b"homescoop", 1764892800, bytes(range(16)))
def at(f, t):
    return f.decrypt_at_time(t, ttl=60, current_time=1764892830).decode()
def same(key):
    f = Fernet(key)
    return [f._encrypt_from_parts(b"homescoop", 1764892800, bytes(range(16))) == token, at(f, token)]
with open("fernet.key", "wb") as fh:
    fh.write(canonical + b"\n")
def key_file():
    with open("fernet.key", "rb") as fh:
        return same(fh.read())
def trailing_bits(t):
    alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    body = t.rstrip(b"=")
    bits = {1: 2, 2: 4}[len(t) - len(body)]
    i = alphabet.index(body[-1]) | ((1 << bits) - 1)
    return body[:-1] + alphabet[i:i + 1] + t[len(body):]
wrapped = b"".join(token[i:i + 64] + b"\r\n" for i in range(0, len(token), 64))
def multi(m):
    fresh = m.encrypt(b"fresh")
    return [at(m, token), Fernet(first).decrypt(fresh).decode(), Fernet(first).decrypt(m.rotate(token)).decode()]
out = {
    "token": token.decode(),
    "keys": {
        "trailing_bits": outcome(lambda: same(b"dev0" * 10 + b"dev=")),
        "whitespace": outcome(lambda: same(b" " + b"dev0" * 8 + b"\r\ndev0dev0des=\n")),
        "whitespace_str": outcome(lambda: same("\t" + "dev0" * 10 + "des=\n")),
        "key_file": outcome(key_file),
    },
    "tokens": {
        "newline": outcome(lambda: at(ref, token + b"\n")),
        "newline_str": outcome(lambda: at(ref, token.decode() + "\n")),
        "wrapped": outcome(lambda: at(ref, wrapped)),
        "trailing_bits": outcome(lambda: at(ref, trailing_bits(token))),
        "extract_timestamp": outcome(lambda: ref.extract_timestamp(token + b"\n")),
    },
    "multifernet": {
        "generator": outcome(lambda: multi(MultiFernet(Fernet(k) for k in [first, canonical]))),
        "map": outcome(lambda: multi(MultiFernet(map(Fernet, [first, canonical])))),
        "list": outcome(lambda: multi(MultiFernet([Fernet(first), ref]))),
    },
    "refused": {
        "multifernet_not_fernet": refused(lambda: MultiFernet([1])),
        "multifernet_empty": refused(lambda: MultiFernet([])),
        "multifernet_empty_generator": refused(lambda: MultiFernet(f for f in [])),
        "garbage_token": refused(lambda: ref.decrypt(b"garbage")),
        "token_bad_char": refused(lambda: ref.decrypt(token[:40] + b"*" + token[40:])),
        "whitespace_token": refused(lambda: ref.decrypt(b" \r\n")),
        "key_bad_char": refused(lambda: Fernet(b"dev0" * 10 + b"de*=")),
        "key_short": refused(lambda: Fernet(b"dev0" * 10 + b"\n")),
    },
}
print(json.dumps(out))
`;

const OPENED = ['homescoop', 'fresh', 'homescoop'];

const EXPECTED = {
  token: 'gAAAAABpMiCAAAECAwQFBgcICQoLDA0OD-AV6kSJbHaTAUZ-Vfc03UQAe4TbBciYTjvSKP5SHFi3GinI2RWbfDOLO2fWVR-NEg==',
  keys: { trailing_bits: [true, 'homescoop'], whitespace: [true, 'homescoop'], whitespace_str: [true, 'homescoop'], key_file: [true, 'homescoop'] },
  tokens: { newline: 'homescoop', newline_str: 'homescoop', wrapped: 'homescoop', trailing_bits: 'homescoop', extract_timestamp: 1764892800 },
  multifernet: { generator: OPENED, map: OPENED, list: OPENED },
  refused: {
    multifernet_not_fernet: 'TypeError',
    multifernet_empty: 'ValueError',
    multifernet_empty_generator: 'ValueError',
    garbage_token: 'InvalidToken',
    token_bad_char: 'InvalidToken',
    whitespace_token: 'InvalidToken',
    key_bad_char: 'ValueError',
    key_short: 'ValueError',
  },
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/crypto_fernet.py', SCRIPT);
  const r = await run(['python3', '/tmp/crypto_fernet.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(out, EXPECTED, JSON.stringify(out));
  console.log('fernet: 51.0.1 takes Fernet keys and tokens whose url-safe base64 has non-zero trailing bits or ASCII whitespace (a key file\'s newline, a wrapped token) as the same key and token, and MultiFernet a generator or a map of Fernets; MultiFernet([1]) is still a TypeError, MultiFernet([]) and an empty generator a ValueError, a garbage token InvalidToken, and a key with a non-base64 character or 30 bytes a ValueError');
}
