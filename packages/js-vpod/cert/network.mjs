import { asUser, output, serveRegistry } from './lib/vpod.mjs';

const PROBE = `
import json, socket
SERVER = socket.create_server(("127.0.0.1", 0))
def ask(f):
    try:
        return f()
    except OSError as e:
        return f"{type(e).__name__} {e.errno}"
def tcp(address, port):
    with socket.create_connection((address, port), 10):
        return "connected"
print(json.dumps({
    "name": ask(lambda: socket.gethostbyname("example.com")),
    "port 80": ask(lambda: tcp("1.1.1.1", 80)),
    "port 443": ask(lambda: tcp("1.1.1.1", 443)),
    "gateway port 443": ask(lambda: tcp("10.0.2.2", 443)),
    "itself": ask(lambda: tcp("127.0.0.1", SERVER.getsockname()[1])),
}))
`;
const WANT = {
  name: 'gaierror -2',
  'port 80': 'ConnectionRefusedError 111',
  'port 443': 'ConnectionRefusedError 111',
  'gateway port 443': 'ConnectionRefusedError 111',
  itself: 'connected',
};

export default async function (ctx) {
  const { assert } = ctx;
  const vpod = await asUser(ctx);
  await serveRegistry(ctx);
  for (const session of ['a new session', 'a resumed session']) {
    const r = await vpod(['vpod', 'run', '-n', 'network', 'python3', '-c', PROBE]);
    assert.equal(r.status, 0, `${session}: ${output(r)}`);
    assert.deepEqual(JSON.parse(r.stdout), WANT, `network: ${session} reaches nothing outside the guest`);
  }
  const r = await vpod(['vpod', 'rm', 'network']);
  assert.equal(r.status, 0, output(r));
  console.log('network: in a new and in a resumed session a name does not resolve, and ports 80 and 443 outside and the gateway refuse the connection; the guest still reaches itself');
}
