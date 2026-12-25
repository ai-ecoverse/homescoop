import base64
import hashlib
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import threading

server_pem, script, log_file = sys.argv[1:]
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(server_pem)
log = []
objects = {'greeting.txt': b'hello from the bucket\n'}
uploads = {}

FIELDS = [{'name': 'name', 'type': 'STRING', 'mode': 'NULLABLE'}, {'name': 'n', 'type': 'INTEGER', 'mode': 'NULLABLE'}]
ROWS = [{'f': [{'v': 'one'}, {'v': '1'}]}, {'f': [{'v': 'two'}, {'v': '2'}]}]
DATASET = {'projectId': 'demo', 'datasetId': 'shop'}
TABLE = {**DATASET, 'tableId': 'orders'}


def job(kind, jid='job_1'):
    config = {'jobType': 'QUERY', 'query': {'query': 'q', 'destinationTable': TABLE, 'useLegacySql': False}} if kind == 'query' else {'jobType': 'LOAD', 'load': {'destinationTable': TABLE}}
    return {'kind': 'bigquery#job', 'id': f'demo:US.{jid}', 'jobReference': {'projectId': 'demo', 'jobId': jid, 'location': 'US'}, 'configuration': config, 'status': {'state': 'DONE'}, 'statistics': {'creationTime': '1766000000000', 'startTime': '1766000000000', 'endTime': '1766000001000', **({'query': {'statementType': 'SELECT'}} if kind == 'query' else {})}}


def reply(method, host, path, query, headers, body):
    if method == 'GET' and host == 'cloudresourcemanager.googleapis.com' and path == '/v1/projects':
        return {'projects': [{'projectId': 'demo', 'name': 'Demo', 'projectNumber': '1234567890', 'lifecycleState': 'ACTIVE'}]}
    if host == 'storage.googleapis.com':
        m = re.fullmatch(r'(/download|/upload|/resumable/upload)?/storage/v1/b/([^/]+)(?:/o(?:/(.*))?)?', path)
        if m and m[2] != 'demo-bucket':
            return 404, {'error': {'code': 404, 'message': 'The specified bucket does not exist.'}}
        if path == '/storage/v1/b/demo-bucket/storageLayout':
            return {'kind': 'storage#storageLayout', 'bucket': 'demo-bucket', 'location': 'US', 'locationType': 'multi-region', 'hierarchicalNamespace': {'enabled': False}}
        if m and not m[1] and m[3] is None and path.endswith('/o'):
            return {'kind': 'storage#objects', 'items': [resource(n) for n in sorted(objects)]}
        if m and not m[1] and m[3] is None:
            return {'kind': 'storage#bucket', 'id': m[2], 'name': m[2], 'location': 'US', 'storageClass': 'STANDARD'}
        if m and m[3] and m[3] in objects:
            return objects[m[3]] if m[1] or 'alt=media' in query else resource(m[3])
        if m and m[3]:
            return 404, {'error': {'code': 404, 'message': 'No such object'}}
        if m and m[1] == '/upload' and method == 'POST':
            boundary = re.search(r'boundary=[\'"]?([^\'";]+)', headers['content-type'])[1].encode()
            parts = [p.split(b'\r\n\r\n', 1) if b'\r\n\r\n' in p else p.split(b'\n\n', 1) for p in body.split(b'--' + boundary)[1:-1]]
            name = json.loads(parts[0][1])['name']
            data = parts[1][1]
            objects[name] = data[:-2] if data.endswith(b'\r\n') else data[:-1]
            return resource(name)
    if host == 'bigquery.googleapis.com':
        if path.startswith('/discovery') or path.startswith('/$discovery'):
            return 404, {'error': {'code': 404, 'message': 'none'}}
        path = path.replace('/bigquery/v2', '')
        if path == '/projects/demo/datasets':
            return {'datasets': [{'id': 'demo:shop', 'datasetReference': DATASET}]}
        if path == '/projects/demo/datasets/shop/tables/orders':
            return {'kind': 'bigquery#table', 'id': 'demo:shop.orders', 'tableReference': TABLE, 'type': 'TABLE', 'schema': {'fields': FIELDS}, 'numRows': '2'}
        if path == '/projects/demo/datasets/shop/tables/orders/data':
            return {'totalRows': '2', 'rows': ROWS}
        if path == '/projects/demo/queries' and method == 'POST':
            return {'kind': 'bigquery#queryResponse', 'schema': {'fields': FIELDS}, 'jobReference': job('query')['jobReference'], 'totalRows': '2', 'rows': ROWS, 'jobComplete': True}
        if path.startswith('/projects/demo/queries/'):
            return {'kind': 'bigquery#getQueryResultsResponse', 'schema': {'fields': FIELDS}, 'jobReference': job('query')['jobReference'], 'totalRows': '2', 'rows': ROWS, 'jobComplete': True}
        if path == '/projects/demo/jobs' and method == 'POST':
            return job('query')
        if path.startswith('/projects/demo/jobs/'):
            return job('load' if uploads else 'query')
        if '/upload' in path and method == 'POST':
            uploads['job'] = b''
            return 200, {}, [f'Location: https://bigquery.googleapis.com{path}?uploadType=resumable&upload_id=1']
        if '/upload' in path and method == 'PUT':
            uploads['job'] += body
            return job('load')
        if '/datasets/none' in path:
            return 404, {'error': {'code': 404, 'message': 'Not found: Dataset demo:none', 'errors': [{'reason': 'notFound', 'message': 'Not found: Dataset demo:none'}]}}
    return 501, {'error': {'code': 501, 'message': f'no answer for {method} {host}{path}?{query}'}}


def resource(name):
    data = objects[name]
    return {'kind': 'storage#object', 'bucket': 'demo-bucket', 'name': name, 'size': str(len(data)), 'generation': '1', 'metageneration': '1', 'contentType': 'text/plain', 'storageClass': 'STANDARD', 'timeCreated': '2026-01-01T00:00:00Z', 'updated': '2026-01-01T00:00:00Z', 'etag': 'e', 'mediaLink': f'https://storage.googleapis.com/download/storage/v1/b/demo-bucket/o/{name}?generation=1&alt=media', 'md5Hash': base64.b64encode(hashlib.md5(data).digest()).decode()}


def until(conn, data, end):
    while end not in data:
        got = conn.recv(65536)
        if not got:
            return None, b''
        data += got
    return data.split(end, 1)


def request(conn, rest=b''):
    head, body = until(conn, rest, b'\r\n\r\n')
    if head is None:
        return None
    lines = head.decode('latin-1').split('\r\n')
    headers = {k.lower(): v.strip() for k, v in (line.split(':', 1) for line in lines[1:])}
    if headers.get('transfer-encoding', '').lower() == 'chunked':
        data = b''
        while True:
            size, body = until(conn, body, b'\r\n')
            n = int(size, 16)
            while len(body) < n + 2:
                body += conn.recv(65536)
            data, body = data + body[:n], body[n + 2:]
            if not n:
                return lines[0].split(' ')[:2], headers, data, body
    n = int(headers.get('content-length', 0))
    while len(body) < n:
        body += conn.recv(65536)
    return lines[0].split(' ')[:2], headers, body[:n], body[n:]


class Inner:
    def __init__(self, conn):
        self.conn, self.incoming, self.outgoing = conn, ssl.MemoryBIO(), ssl.MemoryBIO()
        self.tls = context.wrap_bio(self.incoming, self.outgoing, server_side=True)
        self.step(self.tls.do_handshake)

    def step(self, call, *args):
        while True:
            try:
                got = call(*args)
                self.conn.sendall(self.outgoing.read())
                return got
            except ssl.SSLWantReadError:
                self.conn.sendall(self.outgoing.read())
                data = self.conn.recv(65536)
                if not data:
                    raise ConnectionError('closed')
                self.incoming.write(data)

    def recv(self, n):
        return self.step(self.tls.read, n)

    def sendall(self, data):
        self.step(self.tls.write, data)


def serve(conn):
    try:
        conn.settimeout(120)
        (method, target), _, _, _ = request(conn)
        log.append(f'{method} {target}')
        if method != 'CONNECT':
            conn.sendall(b'HTTP/1.1 405 No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            return
        conn.sendall(b'HTTP/1.1 200 OK\r\n\r\n')
        link, rest = Inner(conn), b''
        while True:
            got = request(link, rest)
            if got is None:
                return
            (method, target), headers, body, rest = got
            path, _, query = target.partition('?')
            log.append(' '.join([method, headers['host'].split(':')[0] + target, headers.get('authorization', 'anonymous')]))
            answer = reply(method, headers['host'].split(':')[0], path, query, headers, body)
            status, answer, *more = answer if isinstance(answer, tuple) else (200, answer)
            data = answer if isinstance(answer, bytes) else json.dumps(answer).encode()
            kind = 'text/plain' if isinstance(answer, bytes) else 'application/json'
            lines = [f'HTTP/1.1 {status} X', f'Content-Type: {kind}', f'Content-Length: {len(data)}', *(more[0] if more else [])]
            link.sendall('\r\n'.join(lines).encode() + b'\r\n\r\n' + data)
    except (OSError, TypeError, ConnectionError) as e:
        log.append(f'closed {type(e).__name__}')
    finally:
        conn.close()


listener = socket.socket()
listener.bind(('127.0.0.1', 0))
listener.listen(16)


def loop():
    while True:
        threading.Thread(target=serve, args=(listener.accept()[0],), daemon=True).start()


threading.Thread(target=loop, daemon=True).start()
proxy = f'http://127.0.0.1:{listener.getsockname()[1]}'
env = {k: v for k, v in os.environ.items() if not k.lower().endswith('_proxy')}
env.update(HTTPS_PROXY=proxy, https_proxy=proxy)
results = []
for name, command, extra in json.load(open(script)):
    log.clear()
    r = subprocess.run(command, env={**env, **extra}, stdin=subprocess.DEVNULL, capture_output=True, text=True)
    results.append({'name': name, 'rc': r.returncode, 'stdout': r.stdout, 'stderr': r.stderr, 'log': list(log)})
with open(log_file, 'w') as f:
    json.dump({'results': results, 'objects': {k: v.decode() for k, v in objects.items()}, 'uploads': {k: v.decode() for k, v in uploads.items()}}, f)
os._exit(0)
