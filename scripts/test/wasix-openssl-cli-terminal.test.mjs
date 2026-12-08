import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ptySession } from '../browser-cert/context.mjs';
import { CHAIN, NOECHO_SETTLE_MS, passPhraseSteps, sClientWwwSteps } from '../../packages/wasix-openssl-cli/cert/lib/terminal.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OLD_S_CLIENT_STEPS = [{ expect: 'verify return:1\r\n' }, { write: 'GET / HTTP/1.0\r' }, { write: '\r', sleepMs: 200 }, { expect: 'Ciphers supported in s_server binary' }];
const OLD_PASS_PHRASE_STEPS = [{ expect: 'Enter PEM pass phrase:' }, { write: 'sekrit\r' }, { expect: 'Verifying - Enter PEM pass phrase:' }, { write: 'sekrit\r' }];

function fakeKernel(program) {
  return {
    async openTerminal() {
      const enc = new TextEncoder();
      let onData = () => {};
      let echo = true;
      let input = '';
      const waiters = [];
      let exit;
      const exited = new Promise((r) => (exit = r));
      const emit = (s) => onData(enc.encode(s));
      const io = {
        emit,
        sleep,
        setEcho: (v) => (echo = v),
        async readUntil(s) {
          while (!input.includes(s)) await new Promise((r) => waiters.push(r));
          const end = input.indexOf(s) + s.length;
          const got = input.slice(0, end);
          input = input.slice(end);
          return got;
        },
      };
      setTimeout(() => program(io).then(exit), 10);
      return {
        set onData(f) {
          onData = f;
        },
        write(s) {
          if (echo) emit(s.replaceAll('\r', '\r\n'));
          input += s;
          for (const w of waiters.splice(0)) w();
        },
        close: () => exit(null),
        resize() {},
        exited,
      };
    },
  };
}

const sClient = async (io) => {
  io.emit('depth=1 O=homescoop, CN=throwaway test CA\r\nverify return:1\r\n');
  await io.sleep(150);
  io.emit('depth=0 CN=tls');
  await io.sleep(100);
  io.emit('.test\r\nverify return:1\r\n');
  await io.readUntil('\r\r');
  io.emit('HTTP/1.0 200 ok\r\nContent-type: text/html\r\n\r\n<pre>\r\nCiphers supported in s_server binary\r\n');
  return 0;
};

const genpkey = async (io) => {
  for (const prompt of ['Enter PEM pass phrase:', 'Verifying - Enter PEM pass phrase:']) {
    io.emit(prompt);
    await io.sleep(NOECHO_SETTLE_MS / 2);
    io.setEcho(false);
    await io.readUntil('\r');
    io.emit('\r\n');
    io.setEcho(true);
  }
  return 0;
};

test('kernel.mjs and checklist.mjs type through cert/lib/terminal.mjs, not inline steps', () => {
  const kernel = read('packages/wasix-openssl-cli/test/kernel.mjs');
  const checklist = read('packages/wasix-openssl-cli/cert/checklist.mjs');
  assert.ok(kernel.includes('steps: sClientWwwSteps()'));
  assert.ok(kernel.includes("steps: passPhraseSteps('sekrit')"));
  assert.ok(kernel.includes('assert.match(t.out, CHAIN,'));
  assert.ok(checklist.includes("steps: passPhraseSteps('sekrit')"));
  for (const [f, s] of [['kernel.mjs', kernel], ['checklist.mjs', checklist]]) {
    assert.doesNotMatch(s, /expect: 'verify return:1/, `${f} types after the first verify line`);
    assert.doesNotMatch(s, /\{ expect: 'Enter PEM pass phrase:' \}/, `${f} types the pass phrase as soon as the prompt shows`);
  }
});

test("the s_client steps wait for the leaf's verify line: the typed request's echo comes after the whole chain (homescoop#2458)", async () => {
  const t = await ptySession(fakeKernel(sClient), ['openssl', 's_client'], { steps: sClientWwwSteps(), timeoutMs: 5000 });
  assert.equal(t.status, 0, t.out);
  assert.match(t.out, CHAIN, t.out);
  assert.match(t.out, /depth=0 CN=tls\.test\r\nverify return:1\r\nGET \/ HTTP\/1\.0\r\n\r\nHTTP\/1\.0 200 ok\r\n/, t.out);
});

test("NEGATIVE: the old s_client steps type after the CA's verify line, and the echo splits the chain (homescoop#2458)", async () => {
  const t = await ptySession(fakeKernel(sClient), ['openssl', 's_client'], { steps: OLD_S_CLIENT_STEPS, timeoutMs: 5000 });
  assert.equal(t.status, 0, t.out);
  assert.doesNotMatch(t.out, CHAIN, t.out);
  assert.match(t.out, /CN=throwaway test CA\r\nverify return:1\r\nGET \/ HTTP\/1\.0\r\n/, t.out);
});

test('the pass phrase steps wait for the program to turn the echo off before typing', async () => {
  const steps = passPhraseSteps('sekrit');
  assert.deepEqual(steps.filter((s) => s.write).map((s) => s.write), ['sekrit\r', 'sekrit\r']);
  assert.ok(steps.filter((s) => s.expect).every((s) => s.sleepMs === NOECHO_SETTLE_MS));
  const t = await ptySession(fakeKernel(genpkey), ['openssl', 'genpkey'], { steps, timeoutMs: 5000 });
  assert.equal(t.status, 0, t.out);
  assert.equal(t.out, 'Enter PEM pass phrase:\r\nVerifying - Enter PEM pass phrase:\r\n');
  assert.doesNotMatch(t.out, /sekrit/);
});

test("NEGATIVE: the old pass phrase steps type before the echo is off, and the pass phrase shows", async () => {
  const t = await ptySession(fakeKernel(genpkey), ['openssl', 'genpkey'], { steps: OLD_PASS_PHRASE_STEPS, timeoutMs: 5000 });
  assert.equal(t.status, 0, t.out);
  assert.match(t.out, /sekrit/);
});
