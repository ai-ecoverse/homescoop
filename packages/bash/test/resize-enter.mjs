import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const tarball = arg('--tarball');
const kernelSpec = arg('--kernel') ?? '@ai-ecoverse/slicc-kernel@1.206.2';
const rounds = Number(arg('--rounds') ?? 3);
assert.ok(tarball, 'usage: resize-enter.mjs --tarball <package.tgz> [--kernel <spec>] [--rounds <n>]');
const sh = (cmd, argv) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const PROMPT = 'slicc:/home# ';
const CMD = "printf '%044d\\n' $LINES >&2; : @";
const LINE = PROMPT + CMD;

function cells(cols, text) {
  const rows = [[]];
  let r = 0;
  let c = 0;
  let wrap = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\x1b') {
      const m = /^\x1b\[([?0-9;]*)([A-Za-z])/.exec(text.slice(i)) ?? /^\x1b\][^\x07]*\x07/.exec(text.slice(i));
      if (!m) continue;
      i += m[0].length - 1;
      const n = Number(m[1]) || 1;
      rows[r] ??= [];
      if (m[2] === 'K' && (m[1] === '' || m[1] === '0')) rows[r].length = Math.min(rows[r].length, c);
      else if (m[2] === 'C') c = Math.min(cols - 1, c + n);
      else if (m[2] === 'D') c = Math.max(0, c - n);
      else if (m[2] === 'A') r = Math.max(0, r - n);
      else if (m[2] === 'B') r += n;
      wrap = false;
      continue;
    }
    if (ch === '\r' || ch === '\n' || ch === '\b') {
      if (ch === '\r') c = 0;
      else if (ch === '\n') r++;
      else c = Math.max(0, c - 1);
      wrap = false;
      continue;
    }
    if (ch === '\x07') continue;
    if (wrap) {
      r++;
      c = 0;
      wrap = false;
    }
    const row = (rows[r] ??= []);
    while (row.length < c) row.push(' ');
    row[c] = ch;
    if (c === cols - 1) wrap = true;
    else c++;
  }
  return Array.from(rows, (row) => (row ?? []).join(''));
}

const work = mkdtempSync(join(tmpdir(), 'bash-resize-enter-'));
let k;
try {
  const pkg = join(work, 'pkg');
  mkdirSync(pkg);
  sh('tar', ['xzf', resolve(tarball), '-C', pkg]);
  const nm = join(work, 'nm');
  mkdirSync(nm);
  sh('npm', ['install', '--prefix', nm, '--no-fund', '--no-audit', '--silent', kernelSpec]);
  const kroot = join(nm, 'node_modules/@ai-ecoverse/slicc-kernel');
  const kver = JSON.parse(readFileSync(join(kroot, 'package.json'), 'utf8')).version;
  const { createNodeKernel } = await import(pathToFileURL(join(kroot, 'dist/node.js')).href);
  const bashVer = JSON.parse(readFileSync(join(pkg, 'package/package.json'), 'utf8')).version;

  const session = async (name, argv, when) => {
    k = await createNodeKernel({ users: 'enforce' });
    const copyTree = async (src, dest) => {
      for (const e of readdirSync(src)) {
        const p = join(src, e);
        if (statSync(p).isDirectory()) await copyTree(p, `${dest}/${e}`);
        else await k.writeFile(`${dest}/${e}`, readFileSync(p));
      }
    };
    await copyTree(join(pkg, 'package'), '/node_modules/@ai-ecoverse/wasm-bash');
    const d = new TextDecoder();
    let out = '';
    let armed = false;
    let resizedAt = -1;
    let term;
    const until = async (text, from) => {
      for (let i = 0; i < 1500 && !out.slice(from).includes(text); i++) await settle(10);
      assert.ok(out.slice(from).includes(text), `${name}: no ${JSON.stringify(text)} in ${JSON.stringify(out.slice(-400))}`);
    };
    term = await k.openTerminal(argv, {
      cwd: '/home',
      cols: 80,
      rows: 24,
      env: { PS1: 'slicc:\\w\\$ ' },
      onData: (b) => {
        const s = d.decode(b, { stream: true });
        out += s;
        if (armed && s.includes('\r\n')) {
          armed = false;
          resizedAt = out.length;
          term.resize(80, 25);
        }
      },
    });
    await until(PROMPT, 0);
    await settle(200);
    term.write(CMD);
    await until('@', 0);
    await settle(200);
    let edited = '';
    if (when === 'edit') {
      const from = out.length;
      term.resize(80, 25);
      await until(LINE, from);
      edited = out.slice(from);
    }
    armed = when === 'enter';
    const enter = out.length;
    term.write('\r');
    await until(PROMPT, enter);
    await settle(300);
    const shown = out;
    term.close();
    await Promise.race([term.exited.catch(() => undefined), settle(5000)]);
    k.terminate();
    k = undefined;
    const rows = cells(80, shown);
    const at = rows.findIndex((row) => row === LINE);
    assert.ok(at >= 0, `${name}: no row holds the accepted line ${JSON.stringify(LINE)}: ${JSON.stringify(rows)}`);
    return { rows, at, after: shown.slice(enter), edited, resizedAt };
  };

  const want = (lines) => '0'.repeat(44 - String(lines).length) + lines;
  const results = [];
  for (let round = 0; round < rounds; round++) {
    const s = await session('resize at Enter', ['bash', '-i'], 'enter');
    assert.ok(s.resizedAt >= 0, `round ${round + 1}: the terminal never printed the Enter CRLF`);
    assert.equal(s.rows[s.at + 1], want(25), `round ${round + 1}: resize to 80x25 while bash writes the Enter CRLF: the row under the accepted line must hold the command's 44 cells (LINES=25: readline saw the resize before the command ran) and nothing after them\n${JSON.stringify(s.after)}`);
    assert.ok(!s.after.includes(PROMPT + 'printf'), `round ${round + 1}: readline drew the accepted line again after Enter: ${JSON.stringify(s.after)}`);
    results.push(s.rows[s.at + 1].length);
  }
  const plain = await session('no resize', ['bash', '-i'], 'none');
  assert.equal(plain.rows[plain.at + 1], want(24), `no resize: ${JSON.stringify(plain.after)}`);
  const edit = await session('resize while editing', ['bash', '-i'], 'edit');
  assert.ok(edit.edited.startsWith('\r\x1b[K\r'), `resize while editing: readline must still clear and redraw the line it edits: ${JSON.stringify(edit.edited)}`);
  assert.equal(edit.rows[edit.at + 1], want(25), `resize while editing: ${JSON.stringify(edit.after)}`);
  const noedit = await session('--noediting', ['bash', '--noediting', '-i'], 'enter');
  assert.match(noedit.rows[noedit.at + 1], /^\d{44}$/, `--noediting, resize at Enter: ${JSON.stringify(noedit.after)}`);
  assert.ok(!noedit.after.includes(PROMPT + 'printf'), `--noediting: ${JSON.stringify(noedit.after)}`);
  console.log(`wasm-bash ${bashVer} on slicc-kernel ${kver} (users enforce): ${rounds} rounds of an 80x24 -> 80x25 resize while bash writes the Enter CRLF leave the command's 44 stderr cells alone on their row (LINES=25, no second prompt); no resize, a resize while editing (still redrawn) and --noediting stay clean (homescoop#2596)`);
} finally {
  k?.terminate();
  rmSync(work, { recursive: true, force: true });
}
