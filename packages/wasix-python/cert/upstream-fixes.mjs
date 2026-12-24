import { createHash } from 'node:crypto';

const PIP = ['https://files.pythonhosted.org/packages/81/58/267b69da183283de67d6f1567dca30b7725f556a5a96451a096e426097e4/pip-26.3.1-py3-none-any.whl', '5a08f47025d7d2502ca1434017098ba9ad26ab253cbfde8065aa4accc0d22afb'];

const SCRIPT = String.raw`
import datetime, http.client, http.server, io, os, ssl, subprocess, sys, threading, venv
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

now = datetime.datetime.now(datetime.timezone.utc)
def name(cn):
    return x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, cn)])
def pem(cert):
    return cert.public_bytes(serialization.Encoding.PEM)
def build(subject, key, issuer, issuer_key, *extensions):
    b = x509.CertificateBuilder().subject_name(name(subject)).issuer_name(name(issuer)).public_key(key.public_key())
    b = b.serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=1))
    for ext, critical in extensions:
        b = b.add_extension(ext, critical)
    return b.sign(issuer_key, hashes.SHA256())

ca_key, key = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
usage = dict.fromkeys(("digital_signature", "content_commitment", "key_encipherment", "data_encipherment", "key_agreement", "key_cert_sign", "crl_sign", "encipher_only", "decipher_only"), False)
ca = build("homescoop cert CA", ca_key, "homescoop cert CA", ca_key, (x509.BasicConstraints(True, None), True), (x509.KeyUsage(**{**usage, "key_cert_sign": True, "crl_sign": True}), True), (x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), False))
leaf = build("localhost", key, "homescoop cert CA", ca_key, (x509.SubjectAlternativeName([x509.DNSName("localhost")]), False), (x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), False))
open("/tmp/fixes-ca.pem", "wb").write(pem(ca))
open("/tmp/fixes-leaf.pem", "wb").write(pem(leaf) + key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "5")
        self.end_headers()
        self.wfile.write(b"hello")
    def log_message(self, *args):
        pass
class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def handle_error(self, request, address):
        pass
server = Server(("127.0.0.1", 0), Handler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain("/tmp/fixes-leaf.pem")
server.socket = context.wrap_socket(server.socket, server_side=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
address = ("localhost", server.server_port)

make = ssl._create_stdlib_context
asked = []
def record(*args, **kwargs):
    asked.append(bool(kwargs.get("check_hostname", False)))
    return make(*args, **kwargs)
ssl._create_stdlib_context = record
got = ssl.get_server_certificate(address, ca_certs="/tmp/fixes-ca.pem", timeout=20)
plain = ssl.get_server_certificate(address, timeout=20)
ssl._create_stdlib_context = make
print("get_server_certificate", got.encode() == pem(leaf), plain == got, "checks the name", asked)

https = http.client.HTTPSConnection(*address, timeout=20, context=ssl.create_default_context(cafile="/tmp/fixes-ca.pem"))
https.request("GET", "/")
response = https.getresponse()
print("http.client", response.status, response.length, response.read())
https.close()
server.shutdown()
class Sock:
    def makefile(self, mode):
        return io.BytesIO(b"HTTP/1.1 200 OK\r\nContent-Length: 5, 5\r\n\r\nhello")
repeated = http.client.HTTPResponse(Sock())
repeated.begin()
print("one length, listed twice", repeated.length, repeated.read())

seen = []
class Builder(venv.EnvBuilder):
    def _call_new_python(self, context, *args, **kwargs):
        call = subprocess.check_output
        def record(args, **kwargs):
            seen.append(kwargs["env"].get("PYTHONSAFEPATH"))
            return call(args, **kwargs)
        subprocess.check_output = record
        try:
            super()._call_new_python(context, *args, **kwargs)
        finally:
            subprocess.check_output = call
os.environ.update(PIP_NO_INDEX="1", PIP_FIND_LINKS="/tmp/fixes-wheels", PIP_DISABLE_PIP_VERSION_CHECK="1")
sys.stdout.flush()
saved = os.dup(1)
os.dup2(2, 1)
Builder(with_pip=True, upgrade_deps=True).create("/tmp/fixes-env")
os.dup2(saved, 1)
print("venv", len(seen) >= 2, set(seen), "one pass", "re" in vars(venv))
def out(*args):
    return subprocess.run(args, capture_output=True, text=True, check=True).stdout.strip()
print("activate", out("bash", "-c", ". /tmp/fixes-env/bin/activate && echo $VIRTUAL_ENV && python -c 'import sys; print(sys.prefix)' && python -m pip --version").replace("\n", " ").split(" from ")[0])
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const [url, sha] = PIP;
  const res = await fetch(url);
  assert.ok(res.ok, `fetch pip: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, 'pip wheel sha256');
  await write('/tmp/fixes-pip.b64', bytes.toString('base64'));
  const wheel = await run(['bash', '-c', `mkdir -p /tmp/fixes-wheels && base64 -d /tmp/fixes-pip.b64 > /tmp/fixes-wheels/${url.split('/').at(-1)}`], { cwd: '/tmp' });
  assert.equal(wheel.status, 0, wheel.stderr);
  await write('/tmp/upstream-fixes.py', SCRIPT);
  const r = await run(['python3', '/tmp/upstream-fixes.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    'get_server_certificate True True checks the name [True, False]',
    "http.client 200 5 b'hello'",
    "one length, listed twice 5 b'hello'",
    "venv True {'1'} one pass True",
    'activate /tmp/fixes-env /tmp/fixes-env pip 26.3.1',
  ], `${r.stdout}${r.stderr}`);
  console.log("CPython's fixes after 3.15.3: get_server_certificate checks the name with ca_certs and still works, http.client reads a normal response and a repeated equal length, and a venv is made, updates pip to 26.3.1 and activates");
}
