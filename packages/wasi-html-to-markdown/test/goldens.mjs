import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const fixtures = new URL('./fixtures/', import.meta.url);
export const fixture = (name) => readFileSync(new URL(name, fixtures), 'utf8');
export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export function largeHtml() {
  const parts = ['<!doctype html><html><head><title>Large page</title><style>body{margin:0}</style></head><body>'];
  for (let i = 0; i < 5000; i++) {
    parts.push(
      `<section id="s${i}"><h2>Section ${i}: caf\u00e9 &amp; na\u00efve</h2>`,
      `<p>Paragraph ${i} links to <a href="https://example.com/docs/${i}?q=${i % 7}">page ${i}</a>, has <strong>bold</strong>, <em>emphasis</em> and <code>inline_${i}()</code>.</p>`,
      `<ul><li>item ${i}.1</li><li>item ${i}.2 <ol><li>nested ${i}</li></ol></li></ul>`,
      `<pre><code class="language-js">const x${i} = ${i} * 2;\nconsole.log(x${i} &lt; ${i * 3});\n</code></pre>`,
      `<table><thead><tr><th>key</th><th>value</th></tr></thead><tbody><tr><td>k${i}</td><td>${(i * 7919) % 10007}</td></tr></tbody></table>`,
      `<blockquote>Quote ${i}</blockquote><script>var s${i}=1;</script></section>`,
    );
  }
  parts.push('</body></html>');
  return parts.join('\n');
}

export const cases = [
  { name: 'page', args: [], input: () => fixture('tty.html'), golden: 'tty.md' },
  { name: 'page --plugin-table', args: ['--plugin-table'], input: () => fixture('tty.html'), golden: 'tty.table.md' },
  { name: 'invalid', args: [], input: () => fixture('invalid.html'), golden: 'invalid.md' },
  { name: 'large', args: [], input: largeHtml, digest: 'large.json' },
  { name: 'empty', args: [], input: () => '', expected: '\n' },
];

export const features = [
  {
    name: 'picture',
    args: [],
    input: () => '<p>Our cat: <picture><source srcset="/cat-phone.webp" media="(max-width: 600px)"><source srcset="/cat-small.webp 480w, /cat-large.webp 1080w"><img alt="A cat"></picture></p>',
    expected: 'Our cat: ![A cat](/cat-large.webp)\n',
  },
  {
    name: 'srcset',
    args: [],
    input: () => '<p><img srcset="/dog.jpg, /dog-2x.jpg 2x" alt="A dog"> and <img src="/bird.jpg" srcset="/bird-2x.jpg 2x" alt="A bird"></p>',
    expected: '![A dog](/dog-2x.jpg) and ![A bird](/bird.jpg)\n',
  },
  {
    name: '--plugin-lazyload',
    args: ['--plugin-lazyload'],
    input: () => '<p><img src="data:image/gif;base64,R0lGOD" data-src="/cat.png" alt="A cat"> and <img alt="A dog"><noscript><img src="/dog.png" alt="A dog"></noscript></p>',
    expected: '![A cat](/cat.png) and ![A dog](/dog.png)\n',
  },
  {
    name: '--plugin-footnote',
    args: ['--plugin-footnote'],
    input: () => '<p>Markdown was created in 2004.<sup id="fnref:1"><a href="#fn:1">1</a></sup></p><hr><ol><li id="fn:1"><p>By John Gruber. <a href="#fnref:1">\u21a9</a></p></li></ol>',
    expected: 'Markdown was created in 2004.[^1]\n\n* * *\n\n[^1]: By John Gruber.\n',
  },
  {
    name: '--opt-link-style=referenced_index',
    args: ['--opt-link-style=referenced_index'],
    input: () => '<p>Read the <a href="/docs">docs</a> or the <a href="/blog">blog</a>.</p>',
    expected: 'Read the [docs][1] or the [blog][2].\n\n[1]: /docs\n[2]: /blog\n',
  },
  {
    name: '--opt-table-newline-behavior=html',
    args: ['--plugin-table', '--opt-table-newline-behavior=html'],
    input: () => '<table><tr><th>Plan</th><th>Features</th></tr><tr><td>Pro</td><td><ul><li>Projects</li><li>Support</li></ul></td></tr></table>',
    expected: '| Plan | Features                                   |\n|------|--------------------------------------------|\n| Pro  | <ul><li>Projects</li><li>Support</li></ul> |\n',
  },
];

const MAX_BYTES = 50_000_000;
const COUNTED = ['html', 'head', 'body', 'p', 'some text', 'script'].join('').length;
export const limit = {
  before: '<p>some text</p><script>',
  after: '</script>',
  largest: MAX_BYTES - COUNTED,
  stdout: 'some text\n',
  stderr: '\nerror: the document or the output is too large\n\n',
};

export function expected(c) {
  if (c.golden) return { text: fixture(c.golden) };
  if (c.digest) return JSON.parse(fixture(c.digest));
  return { text: c.expected };
}

export function matches(c, stdout) {
  const want = expected(c);
  if (want.text !== undefined) return stdout === want.text;
  return sha256(stdout) === want.sha256 && Buffer.byteLength(stdout) === want.bytes;
}

