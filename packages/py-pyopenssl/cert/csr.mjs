const SCRIPT = String.raw`
import json
from OpenSSL import crypto
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
out = {}
k = crypto.PKey()
k.generate_key(crypto.TYPE_RSA, 2048)
out["pkey"] = [k.type() == crypto.TYPE_RSA, k.bits(), k.check()]
spki = crypto.dump_publickey(crypto.FILETYPE_PEM, k)
csr = x509.CertificateSigningRequestBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "csr.example.test")])).sign(k.to_cryptography_key(), hashes.SHA256())
back = x509.load_pem_x509_csr(csr.public_bytes(serialization.Encoding.PEM))
out["csr"] = [back.is_signature_valid, back.subject.rfc4514_string(), back.signature_hash_algorithm.name, back.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo) == spki]
def self_signed(pkey, cn, digest):
    cert = crypto.X509()
    cert.get_subject().CN = cn
    cert.set_serial_number(1000)
    cert.gmtime_adj_notBefore(0)
    cert.gmtime_adj_notAfter(365 * 24 * 3600)
    cert.set_issuer(cert.get_subject())
    cert.set_pubkey(pkey)
    cert.sign(pkey, digest)
    c = x509.load_pem_x509_certificate(crypto.dump_certificate(crypto.FILETYPE_PEM, cert))
    c.verify_directly_issued_by(c)
    return [cert.get_signature_algorithm().decode(), c.signature_hash_algorithm.name, c.subject.rfc4514_string(), c.serial_number]
out["x509_rsa"] = self_signed(k, "CLI-Login", "sha256")
out["x509_p384"] = self_signed(crypto.PKey.from_cryptography_key(ec.generate_private_key(ec.SECP384R1())), "CLI-Login", "sha384")
out["removed"] = {}
for attr in ("X509Req", "load_certificate_request", "dump_certificate_request"):
    try:
        getattr(crypto, attr)
        out["removed"][attr] = "present"
    except AttributeError as e:
        out["removed"][attr] = str(e)
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/pyopenssl_csr.py', SCRIPT);
  const r = await run(['python3', '-W', 'ignore::DeprecationWarning', '/tmp/pyopenssl_csr.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  assert.deepEqual(out.pkey, [true, 2048, true], o);
  assert.deepEqual(out.csr, [true, 'CN=csr.example.test', 'sha256', true], o);
  assert.deepEqual(out.x509_rsa, ['sha256WithRSAEncryption', 'sha256', 'CN=CLI-Login', 1000], o);
  assert.deepEqual(out.x509_p384, ['ecdsa-with-SHA384', 'sha384', 'CN=CLI-Login', 1000], o);
  assert.deepEqual(out.removed, {
    X509Req: "module 'OpenSSL.crypto' has no attribute 'X509Req'",
    load_certificate_request: "module 'OpenSSL.crypto' has no attribute 'load_certificate_request'",
    dump_certificate_request: "module 'OpenSSL.crypto' has no attribute 'dump_certificate_request'",
  }, o);
  console.log('csr (homescoop#2476): crypto.PKey().generate_key(TYPE_RSA, 2048) passes check(); its key signs a SHA-256 CSR through cryptography\'s CertificateSigningRequestBuilder that loads back with a valid signature and the same public key; pyOpenSSL signs a self-signed sha256 X509 with that RSA key and a sha384 one with an EC P-384 key, and cryptography verifies them; X509Req, load_certificate_request and dump_certificate_request are gone (removed upstream in pyOpenSSL 26.3.0) and raise AttributeError');
}
