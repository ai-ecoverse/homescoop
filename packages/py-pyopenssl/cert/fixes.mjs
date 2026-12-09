const SERIAL = String.raw`
import json
from OpenSSL import crypto
x = crypto.X509()
out = {}
try:
    x.set_serial_number(-5)
    out["negative"] = ["accepted", x.get_serial_number()]
except ValueError as e:
    out["negative"] = ["ValueError", str(e)]
x.set_serial_number(0x1234567890abcdef1234)
out["big"] = x.get_serial_number() == 0x1234567890abcdef1234
print(json.dumps(out))
`;

const TLS = String.raw`
import datetime, json
from OpenSSL import SSL, crypto
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
now = datetime.datetime.now(datetime.timezone.utc)
def make(cn, key, issuer=None, issuer_key=None, ca=False):
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])
    b = (x509.CertificateBuilder().subject_name(name).issuer_name(issuer.subject if issuer else name)
         .public_key(key.public_key()).serial_number(x509.random_serial_number())
         .not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=30))
         .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True))
    if not ca:
        b = b.add_extension(x509.SubjectAlternativeName([x509.DNSName(cn)]), critical=False)
    return b.sign(issuer_key or key, hashes.SHA384())
ca_key = ec.generate_private_key(ec.SECP384R1())
ca = make("pyopenssl test CA", ca_key, ca=True)
srv_key = ec.generate_private_key(ec.SECP384R1())
srv = make("server.test", srv_key, ca, ca_key)
def server(maxv=None):
    ctx = SSL.Context(SSL.TLS_SERVER_METHOD)
    ctx.use_certificate(crypto.X509.from_cryptography(srv))
    ctx.use_privatekey(crypto.PKey.from_cryptography_key(srv_key))
    if maxv:
        ctx.set_max_proto_version(maxv)
    s = SSL.Connection(ctx, None)
    s.set_accept_state()
    return s
def client_ctx():
    ctx = SSL.Context(SSL.TLS_CLIENT_METHOD)
    ctx.get_cert_store().add_cert(crypto.X509.from_cryptography(ca))
    return ctx
def pump(c, s):
    for a, b in ((c, s), (s, c)):
        try:
            while True:
                d = a.bio_read(65536)
                if not d:
                    break
                b.bio_write(d)
        except SSL.WantReadError:
            pass
def outcome(f):
    try:
        return ["ok", f()]
    except SSL.WantReadError:
        return ["WantReadError"]
    except Exception as e:
        return [type(e).__name__, str(e)]
def handshake(c, s):
    c.set_connect_state()
    for _ in range(10):
        for conn in (c, s):
            r = outcome(conn.do_handshake)
            if r[0] not in ("ok", "WantReadError"):
                return ["client" if conn is c else "server", *r]
        pump(c, s)
    return None
class VerifyBoom(Exception):
    pass
class OcspBoom(Exception):
    pass
def verify_ok(conn, cert, errno, depth, ok):
    return bool(ok)
out = {}
for name, maxv in (("tls13", None), ("tls12", SSL.TLS1_2_VERSION)):
    cctx = client_ctx()
    cctx.set_verify(SSL.VERIFY_PEER, verify_ok)
    c, s = SSL.Connection(cctx, None), server(maxv)
    err = handshake(c, s)
    mk = outcome(c.master_key)
    out[name] = [c.get_protocol_version_name(), err, mk[0], (len(mk[1]) if isinstance(mk[1], bytes) else mk[1]) if mk[0] == "ok" else mk[1]]
def conn_boom(conn, cert, errno, depth, ok):
    raise VerifyBoom("Connection.set_verify callback")
cctx = client_ctx()
cctx.set_verify(SSL.VERIFY_PEER, verify_ok)
c = SSL.Connection(cctx, None)
c.set_verify(SSL.VERIFY_PEER, conn_boom)
out["conn_verify"] = handshake(c, server())
def shared_verify(conn, cert, errno, depth, ok):
    if conn.get_app_data() == "A":
        raise VerifyBoom("A's verify callback")
    return bool(ok)
def shared_ocsp(conn, data, arg):
    if conn.get_app_data() == "A":
        raise OcspBoom("A's OCSP callback")
    return True
shared = client_ctx()
shared.set_verify(SSL.VERIFY_NONE, shared_verify)
shared.set_ocsp_client_callback(shared_ocsp)
a = SSL.Connection(shared, None)
a.set_app_data("A")
a.request_ocsp()
first = handshake(a, server())
b, sb = SSL.Connection(shared, None), server()
b.set_app_data("B")
b.request_ocsp()
berr = handshake(b, sb)
data = None
if berr is None:
    b.send(b"B is clean")
    pump(b, sb)
    data = outcome(lambda: sb.recv(100).decode())
out["isolation"] = {"A": first, "B": berr, "B_tls": [b.get_protocol_version_name(), data], "A_again": outcome(a.do_handshake)}
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const py = async (name, script) => {
    await write(`/tmp/${name}.py`, script);
    const r = await run(['python3', '-W', 'ignore::DeprecationWarning', `/tmp/${name}.py`], { cwd: '/tmp' });
    assert.equal(r.status, 0, `${name}: rc=${r.status} stdout=${r.stdout.slice(-400)} stderr=${r.stderr.slice(-800)}`);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const serial = await py('pyopenssl_serial', SERIAL);
  const so = JSON.stringify(serial);
  assert.equal(serial.negative[0], 'ValueError', `X509.set_serial_number(-5) raises ValueError: ${so}`);
  assert.equal(serial.big, true, `a 10-byte serial number round-trips: ${so}`);
  const out = await py('pyopenssl_tls', TLS);
  const o = JSON.stringify(out);
  assert.deepEqual(out.tls13, ['TLSv1.3', null, 'ok', null], `master_key() of a TLS 1.3 connection is None: ${o}`);
  assert.deepEqual(out.tls12, ['TLSv1.2', null, 'ok', 48], `master_key() of a TLS 1.2 connection is its 48 bytes: ${o}`);
  assert.deepEqual(out.conn_verify, ['client', 'VerifyBoom', 'Connection.set_verify callback'], `an exception in a Connection.set_verify callback comes out of do_handshake: ${o}`);
  assert.deepEqual(out.isolation.A, ['client', 'VerifyBoom', "A's verify callback"], o);
  assert.equal(out.isolation.B, null, `B, on the same Context, is not handed A's pending OCSP exception: ${o}`);
  assert.deepEqual(out.isolation.B_tls, ['TLSv1.3', ['ok', 'B is clean']], o);
  assert.deepEqual(out.isolation.A_again, ['OcspBoom', "A's OCSP callback"], `A's second callback exception stays on A: ${o}`);
  console.log(`pyOpenSSL: set_serial_number(-5) raises ValueError (${serial.negative[1]}); master_key() is None on TLS 1.3 and 48 bytes on TLS 1.2; a Connection.set_verify callback's exception comes out of do_handshake; two exceptions from A's callbacks stay on A, and B on the same Context completes its handshake`);
}
