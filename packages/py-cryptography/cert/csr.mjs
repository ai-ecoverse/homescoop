const SCRIPT = String.raw`
import json
from cryptography import x509
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa
from cryptography.x509.oid import NameOID
out = {}
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "csr.example.test"), x509.NameAttribute(NameOID.ORGANIZATION_NAME, "ai-ecoverse")])
spki = lambda k: k.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
def csr_row(key, algorithm):
    csr = x509.CertificateSigningRequestBuilder().subject_name(name).sign(key, algorithm)
    pem = csr.public_bytes(serialization.Encoding.PEM)
    back = x509.load_pem_x509_csr(pem)
    der = bytearray(back.public_bytes(serialization.Encoding.DER))
    der[-1] ^= 1
    tampered = x509.load_der_x509_csr(bytes(der))
    alg = back.signature_hash_algorithm
    return [pem.splitlines()[0].decode(), back.is_signature_valid, tampered.is_signature_valid, back.subject.rfc4514_string(), alg.name if alg else None, spki(back.public_key()) == spki(key.public_key())]
key = rsa.generate_private_key(65537, 2048)
out["rsa"] = [key.key_size, key.public_key().public_numbers().e] + csr_row(key, hashes.SHA256())
legacy = rsa.generate_private_key(public_exponent=65537, key_size=2048, backend=default_backend())
out["rsa_backend"] = [legacy.key_size] + csr_row(legacy, hashes.SHA256())
out["p256"] = csr_row(ec.generate_private_key(ec.SECP256R1()), hashes.SHA256())
out["ed25519"] = csr_row(ed25519.Ed25519PrivateKey.generate(), None)
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/crypto_csr.py', SCRIPT);
  const r = await run(['python3', '/tmp/crypto_csr.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  const row = (alg) => ['-----BEGIN CERTIFICATE REQUEST-----', true, false, 'O=ai-ecoverse,CN=csr.example.test', alg, true];
  assert.deepEqual(out.rsa, [2048, 65537, ...row('sha256')], o);
  assert.deepEqual(out.rsa_backend, [2048, ...row('sha256')], o);
  assert.deepEqual(out.p256, row('sha256'), o);
  assert.deepEqual(out.ed25519, row(null), o);
  console.log('csr (homescoop#2476): rsa.generate_private_key(65537, 2048), with and without backend=, then a CertificateSigningRequestBuilder CSR signed with SHA-256, as PEM and loaded back: its signature verifies, a flipped signature byte does not, subject and public key match; the same for EC P-256 (SHA-256) and Ed25519');
}
