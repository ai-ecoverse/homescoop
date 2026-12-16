const SCRIPT = String.raw`
import datetime, ipaddress, json, threading, warnings
from cryptography import x509
from cryptography.exceptions import InvalidTag
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from cryptography.hazmat.primitives.serialization import pkcs7
from cryptography.x509 import verification
from cryptography.x509.oid import ExtensionOID, NameOID
out = {}
def outcome(fn):
    try:
        fn()
        return "accepted"
    except ValueError:
        return "ValueError"
def tlv(tag, body):
    n = len(body)
    head = bytes([n]) if n < 0x80 else bytes([0x80 | ((n.bit_length() + 7) // 8)]) + n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([tag]) + head + body
def fields(der):
    pos = 2 + (der[1] & 0x7F if der[1] & 0x80 else 0)
    items = []
    while pos < len(der):
        n, h = der[pos + 1], 2
        if n & 0x80:
            h = 2 + (n & 0x7F)
            n = int.from_bytes(der[pos + 2:pos + h], "big")
        items.append(der[pos:pos + h + n])
        pos += h + n
    return items
def one_asymmetric_key(priv, pub, version):
    info = fields(priv.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    bits = fields(pub.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo))[1]
    return tlv(0x30, tlv(0x02, bytes([version])) + info[1] + info[2] + b"\x81" + bits[1:])
now = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)
ca_key = ec.generate_private_key(ec.SECP384R1())
def certificate(*exts, name=None):
    n = name or x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "homescoop 51")])
    b = (x509.CertificateBuilder().subject_name(n).issuer_name(n).public_key(ca_key.public_key())
         .serial_number(51).not_valid_before(now).not_valid_after(now + datetime.timedelta(days=30)))
    for e in exts:
        b = b.add_extension(e, critical=False)
    return b.sign(ca_key, hashes.SHA384()).public_bytes(serialization.Encoding.DER)
out["empty_lists"] = {
    "SubjectAlternativeName": outcome(lambda: x509.SubjectAlternativeName([])),
    "IssuerAlternativeName": outcome(lambda: x509.IssuerAlternativeName([])),
    "ExtendedKeyUsage": outcome(lambda: x509.ExtendedKeyUsage([])),
    "CertificatePolicies": outcome(lambda: x509.CertificatePolicies([])),
}
def extensions(der):
    c = x509.load_der_x509_certificate(der)
    return outcome(lambda: c.extensions)
san = x509.load_der_x509_certificate(certificate(x509.UnrecognizedExtension(ExtensionOID.SUBJECT_ALTERNATIVE_NAME, tlv(0x30, tlv(0x82, b"a.example.test")))))
out["empty_parse"] = {
    "san": extensions(certificate(x509.UnrecognizedExtension(ExtensionOID.SUBJECT_ALTERNATIVE_NAME, b"\x30\x00"))),
    "ian": extensions(certificate(x509.UnrecognizedExtension(ExtensionOID.ISSUER_ALTERNATIVE_NAME, b"\x30\x00"))),
    "one_name": san.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.DNSName),
}
key = ec.generate_private_key(ec.SECP384R1())
other = ec.generate_private_key(ec.SECP384R1())
v2 = one_asymmetric_key(key, key.public_key(), 1)
def load_v2():
    a = serialization.load_der_private_key(v2, password=None)
    b = serialization.load_pem_private_key(b"-----BEGIN PRIVATE KEY-----\n" + __import__("base64").encodebytes(v2) + b"-----END PRIVATE KEY-----\n", password=None)
    return [a.curve.name, a.private_numbers() == key.private_numbers(), b.private_numbers() == key.private_numbers()]
rfc8410 = (b"-----BEGIN PRIVATE KEY-----\nMHICAQEwBQYDK2VwBCIEINTuctv5E1hK1bbY8fdp+K06/nwoy/HU++CXqI9EdVhC\n"
           b"oB8wHQYKKoZIhvcNAQkJFDEPDA1DdXJkbGUgQ2hhaXJzgSEAGb9ECWmEzf6FQbrB\nZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PRIVATE KEY-----\n")
def load_rfc8410():
    k = serialization.load_pem_private_key(rfc8410, password=None)
    return k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw).hex()
def kept(fn):
    try:
        return fn()
    except ValueError:
        return "ValueError"
out["pkcs8_v2"] = {
    "p384": kept(load_v2),
    "ed25519_rfc8410": kept(load_rfc8410),
    "other_public_key": outcome(lambda: serialization.load_der_private_key(one_asymmetric_key(key, other.public_key(), 1), password=None)),
    "v1_with_public_key": outcome(lambda: serialization.load_der_private_key(one_asymmetric_key(key, key.public_key(), 0), password=None)),
}
pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.BestAvailableEncryption(b"pw"))
dek = next(l for l in pem.split(b"\n") if l.startswith(b"DEK-Info: "))
alg, iv = dek[len(b"DEK-Info: "):].split(b",")
out["dek_info"] = {
    "cipher": alg.decode(),
    "right": outcome(lambda: serialization.load_pem_private_key(pem, password=b"pw")),
    "iv_too_long": outcome(lambda: serialization.load_pem_private_key(pem.replace(dek, b"DEK-Info: " + alg + b"," + iv + b"00000000"), password=b"pw")),
}
n384 = ec.SECP384R1.group_order
pn = key.private_numbers()
out["ec_numbers"] = {
    "value_plus_order": outcome(lambda: ec.EllipticCurvePrivateNumbers(pn.private_value + n384, pn.public_numbers).private_key()),
    "value": ec.EllipticCurvePrivateNumbers(pn.private_value, pn.public_numbers).private_key().private_numbers() == pn,
}
aes_key = bytes(range(32))
def ctr():
    return Cipher(algorithms.AES(aes_key), modes.CTR(bytes(16))).encryptor()
def overlapping():
    buf = bytearray(64)
    view = memoryview(buf)
    ctr().update_into(view[:32], view[16:])
def in_place():
    buf = bytearray(48)
    ctr().update_into(memoryview(buf)[:32], buf)
src, dst = bytes(32), bytearray(48)
out["update_into"] = {
    "overlapping": outcome(overlapping),
    "in_place": outcome(in_place),
    "disjoint": [ctr().update_into(src, dst), bytes(dst[:32]) == ctr().update(src)],
}
gcm = AESGCM(bytes(16))
ct = gcm.encrypt(bytes(12), b"sixteen byte msg", b"")
buf = bytearray(b"\xaa" * 16)
try:
    gcm.decrypt_into(bytes(12), ct[:-1] + bytes([ct[-1] ^ 1]), b"", buf)
    tag = "accepted"
except InvalidTag:
    tag = "InvalidTag"
good = bytearray(16)
gcm.decrypt_into(bytes(12), ct, b"", good)
out["decrypt_into"] = {"flipped_tag": tag, "buffer_after": bytes(buf).hex(), "good": bytes(good).decode()}
numeric = certificate(name=x509.Name([x509.NameAttribute(NameOID.SERIAL_NUMBER, "1234 5678", _type=x509.name._ASN1Type.NumericString)]))
out["names"] = {
    "ia5_non_ascii": outcome(lambda: certificate(name=x509.Name([x509.NameAttribute(NameOID.EMAIL_ADDRESS, "caf\u00e9@example.test")]))),
    "ia5_ascii": x509.load_der_x509_certificate(certificate(name=x509.Name([x509.NameAttribute(NameOID.EMAIL_ADDRESS, "cafe@example.test")]))).subject.rfc4514_string(),
    "numeric_build": outcome(lambda: certificate(name=x509.Name([x509.NameAttribute(NameOID.SERIAL_NUMBER, "1234-5678", _type=x509.name._ASN1Type.NumericString)]))),
    "numeric_ok": x509.load_der_x509_certificate(numeric).subject.rfc4514_string(),
    "numeric_parse": outcome(lambda: x509.load_der_x509_certificate(numeric.replace(b"1234 5678", b"1234-5678")).subject),
    "rfc4514_lower": kept(lambda: x509.Name.from_rfc4514_string("cn=homescoop,o=ai-ecoverse").rfc4514_string()),
    "rfc4514_override": kept(lambda: x509.Name.from_rfc4514_string("eMail=a@example.test", {"EMAIL": NameOID.EMAIL_ADDRESS}).rfc4514_string()),
}
store = verification.Store([x509.load_der_x509_certificate(certificate(x509.BasicConstraints(ca=True, path_length=None)))])
def server(name):
    return outcome(lambda: verification.PolicyBuilder().store(store).build_server_verifier(name))
out["server_verifier"] = {
    "dns_ip": server(x509.DNSName("192.0.2.1")),
    "dns": server(x509.DNSName("a.example.test")),
    "ip": server(x509.IPAddress(ipaddress.ip_address("192.0.2.1"))),
}
with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter("always")
    from cryptography.hazmat.primitives.asymmetric import dsa
    dsa.generate_private_key
out["dsa"] = sorted({f"{type(w.message).__name__}: {w.message}" for w in caught})
f = Fernet(b"cw_0x689RpI-jtRR7oE8h_eQsKImvJapLeSbXpwF4e4=")
token = f._encrypt_from_parts(b"homescoop", 1764892800, bytes(range(16)))
try:
    f.decrypt_at_time(token, ttl=60, current_time=1764892800 + 3600)
    expired = "accepted"
except InvalidToken:
    expired = "InvalidToken"
def typed(fn):
    try:
        fn()
        return "accepted"
    except TypeError:
        return "TypeError"
out["fernet"] = {
    "module": type(f).__module__,
    "token": token.decode(),
    "decrypt": f.decrypt_at_time(token, ttl=60, current_time=1764892830).decode(),
    "expired": expired,
    "round_trip": f.decrypt(f.encrypt(b"now")).decode(),
    "memoryview": typed(lambda: f.decrypt(f.encrypt(memoryview(b"abc")))),
    "str": typed(lambda: f.encrypt("text")),
}
cert = x509.load_der_x509_certificate(certificate())
extra = x509.load_der_x509_certificate(certificate(x509.BasicConstraints(ca=True, path_length=None)))
def signed(first):
    b = pkcs7.PKCS7SignatureBuilder()
    if first:
        b = b.add_certificate(extra).set_data(b"homescoop").add_signer(cert, ca_key, hashes.SHA384())
    else:
        b = b.set_data(b"homescoop").add_signer(cert, ca_key, hashes.SHA384()).add_certificate(extra)
    return len(pkcs7.load_der_pkcs7_certificates(b.sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.NoCapabilities])))
out["pkcs7_certificates"] = {"added_first": signed(True), "added_last": signed(False)}
def argon2():
    return Argon2id(salt=b"homescoop-salt-1", length=32, iterations=2, lanes=4, memory_cost=256).derive(b"password").hex()
alone = argon2()
results = [None] * 4
def derive(i):
    results[i] = argon2()
threads = [threading.Thread(target=derive, args=(i,)) for i in range(4)]
for t in threads:
    t.daemon = True
    t.start()
for t in threads:
    t.join(60)
out["argon2id"] = {"alone": alone, "threads": [r == alone for r in results]}
print(json.dumps(out))
`;

const SHORT_IV = String.raw`
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
key = ec.generate_private_key(ec.SECP384R1())
pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.BestAvailableEncryption(b"pw"))
dek = next(l for l in pem.split(b"\n") if l.startswith(b"DEK-Info: "))
alg, iv = dek[len(b"DEK-Info: "):].split(b",")
try:
    serialization.load_pem_private_key(pem.replace(dek, b"DEK-Info: " + alg + b"," + iv[:16]), password=b"pw")
    print("accepted")
except ValueError:
    print("ValueError")
`;

const EXPECTED = {
  empty_lists: { SubjectAlternativeName: 'ValueError', IssuerAlternativeName: 'ValueError', ExtendedKeyUsage: 'ValueError', CertificatePolicies: 'ValueError' },
  empty_parse: { san: 'ValueError', ian: 'ValueError', one_name: ['a.example.test'] },
  pkcs8_v2: { p384: ['secp384r1', true, true], ed25519_rfc8410: '19bf44096984cdfe8541bac167dc3b96c85086aa30b6b6cb0c5c38ad703166e1', other_public_key: 'ValueError', v1_with_public_key: 'ValueError' },
  dek_info: { cipher: 'AES-256-CBC', right: 'accepted', iv_too_long: 'ValueError' },
  ec_numbers: { value_plus_order: 'ValueError', value: true },
  update_into: { overlapping: 'ValueError', in_place: 'ValueError', disjoint: [32, true] },
  decrypt_into: { flipped_tag: 'InvalidTag', buffer_after: '00000000000000000000000000000000', good: 'sixteen byte msg' },
  names: { ia5_non_ascii: 'ValueError', ia5_ascii: '1.2.840.113549.1.9.1=cafe@example.test', numeric_build: 'ValueError', numeric_ok: '2.5.4.5=1234 5678', numeric_parse: 'ValueError', rfc4514_lower: 'CN=homescoop,O=ai-ecoverse', rfc4514_override: '1.2.840.113549.1.9.1=a@example.test' },
  server_verifier: { dns_ip: 'ValueError', dns: 'accepted', ip: 'accepted' },
  dsa: ['CryptographyDeprecationWarning: DSA is deprecated and support will be removed in a future release. Use a more modern signature algorithm.'],
  fernet: { module: 'cryptography.hazmat.bindings._rust.fernet', token: 'gAAAAABpMiCAAAECAwQFBgcICQoLDA0OD47XK8fks0uhcAz0Q3SQp3hskp-Bm3molsGP7QPtJ3R9hoWJglvauniSqx_NNWC3Gg==', decrypt: 'homescoop', expired: 'InvalidToken', round_trip: 'now', memoryview: 'accepted', str: 'TypeError' },
  pkcs7_certificates: { added_first: 2, added_last: 2 },
  argon2id: { alone: '2b11bc50d1f16faf5862ab4e99a777ce853c3722e80ad065c7b208ad28b95916', threads: [true, true, true, true] },
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/crypto_changes.py', SCRIPT);
  const r = await run(['python3', '/tmp/crypto_changes.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(out, EXPECTED, JSON.stringify(out));
  await write('/tmp/crypto_short_iv.py', SHORT_IV);
  const s = await run(['python3', '/tmp/crypto_short_iv.py'], { cwd: '/tmp' });
  assert.deepEqual([s.status, s.stdout.trim()], [0, 'ValueError'], `a DEK-Info IV shorter than the cipher's: rc=${s.status} stdout=${s.stdout} stderr=${s.stderr}`);
  console.log('changes: 51.0.0 refuses empty SubjectAlternativeName, IssuerAlternativeName, ExtendedKeyUsage and CertificatePolicies lists and empty GeneralNames when parsing; loads PKCS8 version 2 (OneAsymmetricKey) keys, P-384 and the RFC 8410 Ed25519 example, and refuses one whose public key is another key\'s; refuses a DEK-Info IV of the wrong length (a short one is a ValueError, not a panic); refuses EC private values at or above the order, overlapping update_into buffers, non-ASCII IA5String and bad NumericString names and an IP address as a DNSName server name; zeroes decrypt_into\'s buffer on a bad tag; reads lower-case RFC 4514 attribute names; warns on DSA; Fernet is _rust\'s with the same tokens; PKCS7 keeps a certificate added first; Argon2id with 4 lanes gives one answer from 4 threads at once');
}
