import base64
import contextlib
import datetime
import gzip
import io
import ipaddress
import json
import os
import runpy
import socket
import ssl
import sys
import tempfile
import threading

launcher, out_file = sys.argv[1:]
runpy.run_path(launcher, run_name='aws_transport')['setup']('aws')
for name in [n for n in os.environ if n.lower().endswith('_proxy')]:
    del os.environ[name]
work = tempfile.mkdtemp()
os.environ.update(
    AWS_ACCESS_KEY_ID='AKIAIOSFODNN7EXAMPLE',
    AWS_SECRET_ACCESS_KEY='wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    AWS_DEFAULT_REGION='us-east-1',
    AWS_EC2_METADATA_DISABLED='true',
    AWS_CONFIG_FILE=os.path.join(work, 'config'),
    AWS_SHARED_CREDENTIALS_FILE=os.path.join(work, 'credentials'),
)

from awscli.clidriver import AWSCLIEntryPoint, start_as_current_context  # noqa: E402
from cryptography import x509  # noqa: E402
from cryptography.hazmat.primitives import hashes, serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402

IDENTITY = (
    b'<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">'
    b'<GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/local</Arn>'
    b'<UserId>LOCAL</UserId><Account>123456789012</Account></GetCallerIdentityResult>'
    b'<ResponseMetadata><RequestId>local</RequestId></ResponseMetadata>'
    b'</GetCallerIdentityResponse>'
)
OBJECT = b'a line of the object\n' * 20000
ZIPPED = gzip.compress(OBJECT, mtime=0)
STATEMENT = b'{"Id": "s", "Status": "FAILED", "Error": "ERROR: no such table"}'


def authority(name):
    key = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, name)])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=30))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .add_extension(
            x509.SubjectAlternativeName([x509.DNSName('sts.local.test'), x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    path = os.path.join(work, f'{name}.pem')
    with open(path, 'wb') as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    chain = os.path.join(work, f'{name}-key.pem')
    with open(chain, 'wb') as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(chain)
    return path, context


CA, TLS = authority('local')
OTHER, _ = authority('other')
log = []


def answer(body, status='200 OK', headers=(), length=True):
    head = [f'HTTP/1.1 {status}', 'Connection: close', *headers]
    if length:
        head.append(f'Content-Length: {len(body)}')
    return '\r\n'.join(head).encode() + b'\r\n\r\n' + body


def chunked(chunks, headers=()):
    body = b''.join(b'%x\r\n%s\r\n' % (len(c), c) for c in chunks) + b'0\r\n\r\n'
    return answer(body, headers=['Transfer-Encoding: chunked', *headers], length=False)


def reply(path, count):
    if path == '/redirect':
        return answer(b'', '307 Temporary Redirect', [f'Location: http://elsewhere.test:{PLAIN}/stolen'])
    if path.startswith('/gzip-length/'):
        return answer(ZIPPED, headers=['Content-Encoding: gzip', 'ETag: "e"'])
    if path.startswith('/gzip-chunked/'):
        return chunked([ZIPPED[i:i + 700] for i in range(0, len(ZIPPED), 700)], ['Content-Encoding: gzip', 'ETag: "e"'])
    if path == '/gzip-api':
        return answer(gzip.compress(IDENTITY, mtime=0), headers=['Content-Encoding: gzip'])
    if path == '/chunked':
        return chunked([IDENTITY[:100], IDENTITY[100:]])
    if path == '/drop' or (path == '/drop-once' and count == 1):
        return b''
    if path == '/short' or (path == '/short-once' and count == 1):
        return answer(IDENTITY)[:-40]
    if path.startswith('/short-object/'):
        return answer(OBJECT, headers=['ETag: "e"'])[:-1000]
    if path == '/statement':
        return answer(STATEMENT, headers=['Content-Type: application/x-amz-json-1.1'])
    if path.startswith('/upload/'):
        if 'partNumber=2' in path or path.startswith('/upload/dropped'):
            return b''
        if path.endswith('?uploads'):
            return answer(b'<InitiateMultipartUploadResult><UploadId>u</UploadId></InitiateMultipartUploadResult>')
        return answer(b'', headers=['ETag: "e"'])
    if path.startswith('/upload?'):
        return answer(b'<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>')
    if path == '/chunk-line':
        return answer(b'0' * 70000 + b'%x\r\n%s\r\n0\r\n\r\n' % (len(IDENTITY), IDENTITY), headers=['Transfer-Encoding: chunked'], length=False)
    if path == '/negative-chunk':
        return answer(b'-1\r\n' + IDENTITY, headers=['Transfer-Encoding: chunked'], length=False)
    return answer(IDENTITY)


def request(conn):
    data = b''
    while b'\r\n\r\n' not in data:
        got = conn.recv(65536)
        if not got:
            return None
        data += got
    head, body = data.split(b'\r\n\r\n', 1)
    lines = head.decode('latin-1').split('\r\n')
    headers = {k.lower(): v.strip() for k, v in (line.split(':', 1) for line in lines[1:])}
    while len(body) < int(headers.get('content-length', 0)):
        body += conn.recv(65536)
    return lines[0].split(' ')[:2], headers


def over(conn):
    incoming, outgoing = ssl.MemoryBIO(), ssl.MemoryBIO()
    inner = TLS.wrap_bio(incoming, outgoing, server_side=True)

    class Inner:
        def step(self, call, *args):
            while True:
                try:
                    got = call(*args)
                    conn.sendall(outgoing.read())
                    return got
                except ssl.SSLWantReadError:
                    conn.sendall(outgoing.read())
                    data = conn.recv(65536)
                    if not data:
                        raise ConnectionError('closed')
                    incoming.write(data)

        def recv(self, n):
            return self.step(inner.read, n)

        def sendall(self, data):
            self.step(inner.write, data)

    wrapped = Inner()
    wrapped.step(inner.do_handshake)
    return wrapped


def serve(conn, secure):
    try:
        conn.settimeout(60)
        link = TLS.wrap_socket(conn, server_side=True) if secure else conn
        seen = {'proxy': 'https' if secure else 'http'}
        (method, target), headers = request(link)
        if method == 'CONNECT':
            log.append({'connect': target, 'auth': headers.get('proxy-authorization')})
            if headers.get('proxy-authorization') == 'Basic ' + base64.b64encode(b'refused:x').decode():
                link.sendall(answer(b'', '407 Proxy Authentication Required'))
                return
            link.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
            link = over(link)
            (method, target), headers = request(link)
            seen = {'tunnel': True}
        absolute = target.startswith('http://')
        path = '/' + target.split('/', 3)[3] if absolute else target
        count = sum(e.get('path') == path for e in log) + 1
        entry = {'method': method, 'path': path, 'host': headers.get('host'), 'signed': 'authorization' in headers}
        if absolute:
            entry['absolute'] = target.split('/')[2]
        if 'tunnel' in seen:
            entry['tunnel'] = True
        if 'proxy-authorization' in headers:
            entry['auth'] = headers['proxy-authorization']
        log.append(entry)
        data = reply(path, count)
        if data:
            link.sendall(data)
        if path == '/negative-chunk':
            link.recv(1)
    except (OSError, TypeError):
        pass
    finally:
        with contextlib.suppress(OSError):
            conn.shutdown(socket.SHUT_RDWR)
        conn.close()


def listen(secure):
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    s.listen(16)

    def loop():
        while True:
            conn, _ = s.accept()
            threading.Thread(target=serve, args=(conn, secure), daemon=True).start()

    threading.Thread(target=loop, daemon=True).start()
    return s.getsockname()[1]


PLAIN, SECURE = listen(False), listen(True)


def text():
    return io.TextIOWrapper(io.BytesIO(), encoding='utf-8', write_through=True)


def aws(*argv, **env):
    log.clear()
    before = dict(os.environ)
    os.environ.update({'AWS_MAX_ATTEMPTS': '1', **env})
    out, err = text(), text()
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                with start_as_current_context():
                    rc = AWSCLIEntryPoint().main(list(argv))
            except SystemExit as e:
                rc = e.code
    finally:
        os.environ.clear()
        os.environ.update(before)
    clean = lambda t: t.buffer.getvalue().decode('utf-8', 'replace').replace(str(PLAIN), 'PLAIN').replace(str(SECURE), 'SECURE').replace(work, 'WORK')
    return {'rc': rc, 'stdout': clean(out), 'stderr': clean(err), 'log': json.loads(json.dumps(log).replace(str(PLAIN), 'PLAIN').replace(str(SECURE), 'SECURE'))}


def sts(url, *argv, **env):
    return aws('sts', 'get-caller-identity', '--query', 'Arn', '--output', 'text', '--endpoint-url', url, *argv, **env)


def get(path, **env):
    target = os.path.join(work, 'object')
    with contextlib.suppress(FileNotFoundError):
        os.remove(target)
    r = aws('s3api', 'get-object', '--bucket', path, '--key', 'k', '--endpoint-url', DIRECT, '--no-sign-request', '--query', 'ContentEncoding', '--output', 'text', target, **env)
    if os.path.exists(target):
        with open(target, 'rb') as f:
            data = f.read()
        r['object'] = 'zipped' if data == ZIPPED else 'plain' if data == OBJECT else len(data)
    return r


def upload(command, sizes, target='s3://upload/'):
    source = tempfile.mkdtemp(dir=work)
    os.chdir(source)
    files = [os.path.join(source, name) for name in sizes]
    for file, size in zip(files, sizes.values()):
        with open(file, 'wb') as f:
            f.write(b'x' * size)
    r = aws('s3', command, source if command == 'sync' else files[0], target, '--endpoint-url', DIRECT, '--no-progress')
    r['left'] = sorted(os.listdir(source))
    return r


with open(os.environ['AWS_CONFIG_FILE'], 'w') as f:
    f.write('[default]\ns3 =\n  max_concurrent_requests = 1\n  multipart_threshold = 5MB\n  multipart_chunksize = 5MB\n')

DIRECT = f'http://127.0.0.1:{PLAIN}'
AT = f'user:p%40ss@127.0.0.1:{PLAIN}'
SAFE = f'user:p%40ss@127.0.0.1:{SECURE}'
REMOTE = 'http://sts.local.test'
rows = {
    'direct': lambda: sts(DIRECT),
    'chunked': lambda: sts(DIRECT + '/chunked'),
    'http proxy': lambda: sts(REMOTE, HTTP_PROXY='http://' + AT),
    'no_proxy': lambda: sts(DIRECT, HTTP_PROXY='http://127.0.0.1:1', NO_PROXY='127.0.0.1'),
    'https through an http proxy': lambda: sts('https://sts.local.test', '--ca-bundle', CA, HTTPS_PROXY='http://' + AT),
    'https through an https proxy': lambda: sts('https://sts.local.test', '--ca-bundle', CA, HTTPS_PROXY='https://' + SAFE),
    'https proxy with another CA': lambda: sts('https://sts.local.test', '--ca-bundle', OTHER, HTTPS_PROXY='https://' + SAFE),
    'https proxy, --no-verify-ssl': lambda: sts('https://sts.local.test', '--no-verify-ssl', HTTPS_PROXY='https://' + SAFE),
    'proxy refuses': lambda: sts('https://sts.local.test', '--ca-bundle', CA, HTTPS_PROXY=f'http://refused:x@127.0.0.1:{PLAIN}'),
    'redirect': lambda: sts(DIRECT + '/redirect'),
    'redirect through a proxy': lambda: sts(REMOTE + '/redirect', HTTP_PROXY='http://' + AT),
    'gzip object': lambda: get('gzip-length'),
    'gzip object, chunked': lambda: get('gzip-chunked'),
    'gzip answer': lambda: sts(DIRECT + '/gzip-api'),
    'dropped': lambda: sts(DIRECT + '/drop'),
    'dropped once': lambda: sts(DIRECT + '/drop-once', AWS_MAX_ATTEMPTS='2'),
    'cut short': lambda: sts(DIRECT + '/short'),
    'cut short once': lambda: sts(DIRECT + '/short-once', AWS_MAX_ATTEMPTS='2'),
    'object cut short': lambda: get('short-object'),
    'chunk size of 70,000 digits': lambda: sts(DIRECT + '/chunk-line'),
    'negative chunk size': lambda: sts(DIRECT + '/negative-chunk', '--cli-read-timeout', '5'),
    'upload': lambda: upload('cp', {'whole': 7}),
    'upload with a dropped part': lambda: upload('cp', {'parts': 6 * 1024 * 1024}),
    'mv, dropped': lambda: upload('mv', {'dropped': 7}),
    'sync, one of two dropped': lambda: upload('sync', {'dropped': 7, 'whole': 7}),
    'result with an Error string': lambda: aws('redshift-data', 'describe-statement', '--id', 's', '--query', 'Error', '--output', 'text', '--endpoint-url', DIRECT + '/statement'),
}
results = {}
for name, run in rows.items():
    results[name] = run()
with open(out_file, 'w') as f:
    json.dump(results, f, indent=1)
os._exit(0)
