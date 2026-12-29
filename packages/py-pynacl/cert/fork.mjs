const SCRIPT = String.raw`
import json, os
import nacl.bindings as b, nacl.public, nacl.pwhash, nacl.secret, nacl.signing, nacl.utils
key = nacl.public.PrivateKey.generate()
def stream():
    return b.crypto_secretstream_xchacha20poly1305_init_push(b.crypto_secretstream_xchacha20poly1305_state(), b"k" * 32)
draws = {
    "randombytes": lambda: b.randombytes(16),
    "crypto_box_keypair": lambda: b.crypto_box_keypair()[0],
    "crypto_sign_keypair": lambda: b.crypto_sign_keypair()[0],
    "SealedBox.encrypt": lambda: nacl.public.SealedBox(key.public_key).encrypt(b"x")[:32],
    "secretstream": stream,
    "pwhash.str": lambda: nacl.pwhash.argon2id.str(b"x", opslimit=1, memlimit=8192).split(b"$")[4],
    "utils.random": lambda: nacl.utils.random(16),
    "PrivateKey.generate": lambda: bytes(nacl.public.PrivateKey.generate()),
    "SigningKey.generate": lambda: bytes(nacl.signing.SigningKey.generate()),
    "Box.encrypt": lambda: nacl.public.Box(key, key.public_key).encrypt(b"x")[:24],
    "SecretBox.encrypt": lambda: nacl.secret.SecretBox(b"k" * 32).encrypt(b"x")[:24],
}
out = {}
for name, draw in draws.items():
    draw()
    r, w = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.write(w, draw())
        os._exit(0)
    os.close(w)
    own = draw()
    _, status = os.waitpid(pid, 0)
    child = os.read(r, 256)
    os.close(r)
    out[name] = [os.waitstatus_to_exitcode(status) == 0, len(child) == len(own) > 0, child != own]
print(json.dumps(out))
`;

export default async function ({ run, write, assert }) {
  await write('/tmp/nacl_fork.py', SCRIPT);
  const r = await run(['python3', '/tmp/nacl_fork.py'], { cwd: '/tmp', env: { PYTHON_FORK: 'true' } });
  assert.equal(r.status, 0, `rc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(Object.keys(out).length, 11);
  assert.ok(Object.values(out).every((got) => got.every((ok) => ok === true)), 'a forked child draws its own random numbers');
  console.log('a forked child draws its own random numbers');
}
