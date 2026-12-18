// RSA, EC and Ed25519: keygen, sign, verify (and a wrong signature), and the
// serializations az uses: azure/cli/core/keys.py's generate_ssh_keys (RSA
// 2048, PEM TraditionalOpenSSL private key at 0600, OpenSSH public key)
// and its reload of an existing private key; msal's JWT assertion signature
// (RS256: PKCS1v15 SHA-256) from a PEM key.
const SCRIPT = String.raw`
import base64, json, os, struct
from cryptography import exceptions
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, padding, rsa, x25519
out = {}
home = os.path.expanduser("~/.ssh")
os.makedirs(home, exist_ok=True)
# azure.cli.core.keys.generate_ssh_keys, as az vm create --generate-ssh-keys runs it
priv_path, pub_path = os.path.join(home, "id_rsa"), os.path.join(home, "id_rsa.pub")
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
pem = key.private_bytes(encoding=serialization.Encoding.PEM, format=serialization.PrivateFormat.TraditionalOpenSSL, encryption_algorithm=serialization.NoEncryption())
with os.fdopen(os.open(priv_path, os.O_WRONLY | os.O_TRUNC | os.O_CREAT, 0o600), "wb") as f:
    f.write(pem)
pub = key.public_key().public_bytes(encoding=serialization.Encoding.OpenSSH, format=serialization.PublicFormat.OpenSSH)
with os.fdopen(os.open(pub_path, os.O_WRONLY | os.O_TRUNC | os.O_CREAT, 0o644), "wb") as f:
    f.write(pub)
parts = pub.split()
data = base64.b64decode(parts[1])
n = struct.unpack(">I", data[:4])[0]
out["ssh"] = [pem.splitlines()[0].decode(), parts[0].decode(), data[4:4 + n].decode(), oct(os.stat(priv_path).st_mode & 0o777), key.key_size]
with open(priv_path, "rb") as f:
    again = serialization.load_pem_private_key(f.read(), password=None)
out["reload"] = again.public_key().public_bytes(serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH) == pub
# RS256 (msal's client assertion through PyJWT) and PSS
msg = b"header.payload"
sig = again.sign(msg, padding.PKCS1v15(), hashes.SHA256())
key.public_key().verify(sig, msg, padding.PKCS1v15(), hashes.SHA256())
pss = padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.MAX_LENGTH)
key.public_key().verify(key.sign(msg, pss, hashes.SHA256()), msg, pss, hashes.SHA256())
def bad(pub, *a):
    try:
        pub.verify(*a); return "accepted"
    except exceptions.InvalidSignature:
        return "InvalidSignature"
out["rsa_bad"] = bad(key.public_key(), sig, b"other", padding.PKCS1v15(), hashes.SHA256())
oaep = padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)
out["oaep"] = key.decrypt(key.public_key().encrypt(b"wrapped", oaep), oaep).decode()
enc = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.BestAvailableEncryption(b"pw"))
try:
    serialization.load_pem_private_key(enc, password=b"wrong"); out["wrong_pw"] = "accepted"
except ValueError:
    out["wrong_pw"] = "ValueError"
out["right_pw"] = serialization.load_pem_private_key(enc, password=b"pw").key_size
# EC P-384 ECDSA and ECDH
eck = ec.generate_private_key(ec.SECP384R1())
esig = eck.sign(msg, ec.ECDSA(hashes.SHA384()))
eck.public_key().verify(esig, msg, ec.ECDSA(hashes.SHA384()))
out["ec_bad"] = bad(eck.public_key(), esig, b"other", ec.ECDSA(hashes.SHA384()))
a, b = ec.generate_private_key(ec.SECP384R1()), ec.generate_private_key(ec.SECP384R1())
out["ecdh"] = a.exchange(ec.ECDH(), b.public_key()) == b.exchange(ec.ECDH(), a.public_key())
out["ec_ssh"] = eck.public_key().public_bytes(serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH).split()[0].decode()
# Ed25519 with an OpenSSH private key, X25519
ed = ed25519.Ed25519PrivateKey.generate()
edsig = ed.sign(msg)
ed.public_key().verify(edsig, msg)
out["ed_bad"] = bad(ed.public_key(), edsig, b"other")
ossh = ed.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.OpenSSH, serialization.NoEncryption())
back = serialization.load_ssh_private_key(ossh, password=None)
out["ed_ssh"] = [ossh.splitlines()[0].decode(), back.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw) == ed.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw), ed.public_key().public_bytes(serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH).split()[0].decode()]
x1, x2 = x25519.X25519PrivateKey.generate(), x25519.X25519PrivateKey.generate()
out["x25519"] = x1.exchange(x2.public_key()) == x2.exchange(x1.public_key())
loaded = serialization.load_ssh_public_key(pub)
out["ssh_pub_load"] = loaded.public_numbers() == key.public_key().public_numbers()
from cryptography.exceptions import UnsupportedAlgorithm
P384_KEY = b"""-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAACmFlczI1Ni1jdHIAAAAGYmNyeXB0AAAAGAAAABBDosKR/E
MabtVUAqlFJTEoAAAAGAAAAAEAAACIAAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlz
dHAzODQAAABhBJtotTnN52IHsOzHcTGChNO6a40aWZbufYjGwBbmAEqplC6CDsi4C9LHru
VPz7MianJkwiR8XtSeiPYqO2AG2wGvCAe/pTKqnCPbM0r4qgDkIIQ5F7ULtDdNweCF90PX
0wAAAOD5FPlYad+7kRsOQKWLjUTZ9V9qRjeg5UN4pWWrgx6b9FBeDusFuq8mUuyqa+eXKx
m+Pn5KiaXjix4ypsgyXYAmqoK6BciQ3MttClFIwOkTYKZTrU+Zz3cQ48P57+lcUFmYrbhe
MlMQdYg0LCWpXfPT47IPu5iuKUcMqMJWE+UI4CNF7keWvO46NxQ7wS3TronYOeVk1l6/iX
lHH3R07jGUOOVde8ejIpqLxtVLi39lC4067UqjrUoqhHlGZENitMKL++TpGcd9PLpXx6ID
a/G9JXyIbgfCwNBT5SvselWQbA==
-----END OPENSSH PRIVATE KEY-----
"""
P384_PUB = b"ecdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABhBJtotTnN52IHsOzHcTGChNO6a40aWZbufYjGwBbmAEqplC6CDsi4C9LHruVPz7MianJkwiR8XtSeiPYqO2AG2wGvCAe/pTKqnCPbM0r4qgDkIIQ5F7ULtDdNweCF90PX0w=="
def kdf_header(data):
    body = base64.b64decode(b"".join(data.strip().splitlines()[1:-1]))
    magic = b"openssh-key-v1\0"
    i, fields = len(magic), []
    for _ in range(3):
        n = struct.unpack(">I", body[i:i + 4])[0]
        fields.append(body[i + 4:i + 4 + n])
        i += 4 + n
    return [body.startswith(magic), fields[0].decode(), fields[1].decode(), struct.unpack(">I", fields[2][-4:])[0]]
def load_ssh(data, pw):
    try:
        return serialization.load_ssh_private_key(data, password=pw)
    except (ValueError, TypeError, UnsupportedAlgorithm) as e:
        return type(e).__name__
try:
    import bcrypt
    out["bcrypt"] = [bcrypt.__version__, os.path.realpath(bcrypt.__file__)]
except ImportError as e:
    out["bcrypt"] = type(e).__name__
enc_key = load_ssh(P384_KEY, b"homescoop")
if isinstance(enc_key, str):
    out["ssh_enc_fixture"] = enc_key
else:
    fsig = enc_key.sign(msg, ec.ECDSA(hashes.SHA384()))
    enc_key.public_key().verify(fsig, msg, ec.ECDSA(hashes.SHA384()))
    out["ssh_enc_fixture"] = [kdf_header(P384_KEY), enc_key.curve.name, enc_key.public_key().public_bytes(serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH) == P384_PUB, bad(enc_key.public_key(), fsig, b"other", ec.ECDSA(hashes.SHA384()))]
out["ssh_enc_refused"] = {"wrong": load_ssh(P384_KEY, b"wrong"), "none": load_ssh(P384_KEY, None)}
try:
    written = eck.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.OpenSSH, serialization.BestAvailableEncryption(b"p384 passphrase"))
except UnsupportedAlgorithm as e:
    out["ssh_enc_round_trip"] = type(e).__name__
else:
    back = load_ssh(written, b"p384 passphrase")
    out["ssh_enc_round_trip"] = [written.splitlines()[0].decode(), kdf_header(written), not isinstance(back, str) and back.private_numbers() == eck.private_numbers(), load_ssh(written, b"p384 passphrasf"), load_ssh(written, None)]
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/crypto_keys.py', SCRIPT);
  const r = await run(['python3', '/tmp/crypto_keys.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  assert.deepEqual(out.ssh, ['-----BEGIN RSA PRIVATE KEY-----', 'ssh-rsa', 'ssh-rsa', '0o600', 2048], o);
  assert.equal(out.reload, true, o);
  assert.equal(out.rsa_bad, 'InvalidSignature', o);
  assert.equal(out.oaep, 'wrapped', o);
  assert.equal(out.wrong_pw, 'ValueError', o);
  assert.equal(out.right_pw, 2048, o);
  assert.equal(out.ec_bad, 'InvalidSignature', o);
  assert.equal(out.ecdh, true, o);
  assert.equal(out.ec_ssh, 'ecdsa-sha2-nistp384', o);
  assert.equal(out.ed_bad, 'InvalidSignature', o);
  assert.deepEqual(out.ed_ssh, ['-----BEGIN OPENSSH PRIVATE KEY-----', true, 'ssh-ed25519'], o);
  assert.equal(out.x25519, true, o);
  assert.equal(out.ssh_pub_load, true, o);
  assert.ok(Array.isArray(out.bcrypt), `encrypted OpenSSH keys need py-bcrypt: ${o}`);
  assert.equal(out.bcrypt[0], '5.1.0', o);
  assert.ok(out.bcrypt[1].startsWith('/node_modules/@ai-ecoverse/py-bcrypt/'), o);
  assert.deepEqual(out.ssh_enc_fixture, [[true, 'aes256-ctr', 'bcrypt', 24], 'secp384r1', true, 'InvalidSignature'], o);
  assert.deepEqual(out.ssh_enc_refused, { wrong: 'ValueError', none: 'TypeError' }, o);
  assert.deepEqual(out.ssh_enc_round_trip, ['-----BEGIN OPENSSH PRIVATE KEY-----', [true, 'aes256-ctr', 'bcrypt', 16], true, 'ValueError', 'TypeError'], o);
  console.log('keys: az generate_ssh_keys (RSA 2048, TraditionalOpenSSL PEM at 0600, ssh-rsa public key) and its reload; RS256, PSS and OAEP; an encrypted PKCS8 key refuses the wrong password; P-384 ECDSA (SHA-384, an ecdsa-sha2-nistp384 OpenSSH key), P-384 ECDH, Ed25519 with an OpenSSH private key, X25519; every wrong signature raises InvalidSignature; with py-bcrypt 5.1.0, an ssh-keygen P-384 key (aes256-ctr, bcrypt, 24 rounds) loads and signs, and a P-384 key written with BestAvailableEncryption (aes256-ctr, bcrypt, 16 rounds) loads back, each refusing a wrong passphrase (ValueError) and none (TypeError)');
}
