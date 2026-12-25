import { readFileSync } from 'node:fs';
import { PKG, ok } from './lib/aws.mjs';

const IDENTITY = 'arn:aws:iam::123456789012:user/local\n';
const AUTH = `Basic ${Buffer.from('user:p@ss').toString('base64')}`;
const LOCAL = '127.0.0.1:PLAIN';
const answered = { rc: 0, stdout: IDENTITY, stderr: '' };
const failed = (message) => ({ rc: 255, stdout: '', stderr: `\naws: [ERROR]: ${message}\n` });
const closed = (path) => failed(`Connection was closed before we received a valid response from endpoint URL: "http://${LOCAL}${path}".`);
const noProxy = (user) => failed(`Failed to connect to proxy URL: "${user}"`);
const post = (path, more = {}) => ({ method: 'POST', path, host: LOCAL, signed: true, ...more });
const forwarded = (path) => post(path, { host: 'sts.local.test', absolute: 'sts.local.test', auth: AUTH });
const tunnelled = [{ connect: 'sts.local.test:443', auth: AUTH }, post('/', { host: 'sts.local.test', tunnel: true })];
const object = (path, more) => ({ rc: 0, stdout: 'gzip\n', stderr: '', log: [{ method: 'GET', path, host: LOCAL, signed: false }], ...more });
const sent = (method, path) => ({ method, path, host: LOCAL, signed: true });
const uploaded = 'upload: ./whole to s3://upload/whole\n';
const lost = (verb, file, path) => ({ rc: 1, stderr: `${verb} failed: ./${file} to s3://upload/${file} Connection was closed before we received a valid response from endpoint URL: "http://${LOCAL}${path}".\n` });

const EXPECTED = {
  direct: { ...answered, log: [post('/')] },
  chunked: { ...answered, log: [post('/chunked')] },
  'http proxy': { ...answered, log: [forwarded('/')] },
  no_proxy: { ...answered, log: [post('/')] },
  'https through an http proxy': { ...answered, log: tunnelled },
  'https through an https proxy': { ...answered, log: tunnelled },
  'https proxy with another CA': { ...noProxy('https://***:***@127.0.0.1:SECURE'), log: [] },
  'https proxy, --no-verify-ssl': { ...answered, stderr: 'InsecureRequestWarning', log: tunnelled },
  'proxy refuses': { ...noProxy(`http://***:***@${LOCAL}`), log: [{ connect: 'sts.local.test:443', auth: `Basic ${Buffer.from('refused:x').toString('base64')}` }] },
  redirect: { ...failed('Unable to parse response (no element found: line 1, column 0), invalid XML received. Further retries may succeed:\nb\'\''), log: [post('/redirect')] },
  'redirect through a proxy': { ...failed('Unable to parse response (no element found: line 1, column 0), invalid XML received. Further retries may succeed:\nb\'\''), log: [forwarded('/redirect')] },
  'gzip object': object('/gzip-length/k', { object: 'zipped' }),
  'gzip object, chunked': object('/gzip-chunked/k', { object: 'zipped' }),
  'gzip answer': { rc: 255, stdout: '', stderr: 'Unable to parse response', log: [post('/gzip-api')] },
  dropped: { ...closed('/drop'), log: [post('/drop')] },
  'dropped once': { ...answered, log: [post('/drop-once'), post('/drop-once')] },
  'cut short': { ...closed('/short'), log: [post('/short')] },
  'cut short once': { ...answered, log: [post('/short-once'), post('/short-once')] },
  'object cut short': object('/short-object/k', { ...failed('419000 read, but total bytes expected is 420000.'), object: 419000 }),
  'chunk size of 70,000 digits': { ...closed('/chunk-line'), log: [post('/chunk-line')] },
  'negative chunk size': { ...closed('/negative-chunk'), log: [post('/negative-chunk')] },
  upload: { rc: 0, stdout: uploaded, stderr: '', log: [sent('PUT', '/upload/whole')], left: ['whole'] },
  'upload with a dropped part': {
    ...lost('upload', 'parts', '/upload/parts?uploadId=u&partNumber=2'),
    stdout: '',
    log: [sent('POST', '/upload/parts?uploads'), sent('PUT', '/upload/parts?uploadId=u&partNumber=1'), sent('PUT', '/upload/parts?uploadId=u&partNumber=2'), sent('DELETE', '/upload/parts?uploadId=u')],
    left: ['parts'],
  },
  'mv, dropped': { ...lost('move', 'dropped', '/upload/dropped'), stdout: '', log: [sent('PUT', '/upload/dropped')], left: ['dropped'] },
  'sync, one of two dropped': {
    ...lost('upload', 'dropped', '/upload/dropped'),
    stdout: uploaded,
    log: [sent('GET', '/upload?list-type=2&prefix=&encoding-type=url'), sent('PUT', '/upload/dropped'), sent('PUT', '/upload/whole')],
    left: ['dropped', 'whole'],
  },
  'result with an Error string': { rc: 0, stdout: 'ERROR: no such table\n', stderr: '', log: [post('/statement')] },
};
const PARTIAL = ['https proxy, --no-verify-ssl', 'gzip answer'];

export default async function (ctx) {
  const { assert, write, read } = ctx;
  await write('/tmp/transport.py', readFileSync(new URL('./lib/transport.py', import.meta.url)));
  await ok(ctx, `python3 -S /tmp/transport.py ${PKG}/bin/aws /tmp/transport.json </dev/null`);
  const got = JSON.parse(await read('/tmp/transport.json'));
  assert.deepEqual(Object.keys(got), Object.keys(EXPECTED));
  const differ = [];
  for (const [name, want] of Object.entries(EXPECTED)) {
    const row = structuredClone(got[name]);
    if (PARTIAL.includes(name) && row.stderr.includes(want.stderr)) row.stderr = want.stderr;
    try {
      assert.deepEqual(row, want);
    } catch {
      differ.push(name);
      console.log(`${name}: ${JSON.stringify(got[name])}`);
    }
  }
  assert.equal(differ.length, 0, `transport rows that differ: ${differ.join('; ')}\n${differ.map((n) => JSON.stringify(got[n])).join('\n')}`);
  console.log(`transport, against a server and proxy on the sandbox's loopback: ${Object.keys(got).join('; ')}`);
}
