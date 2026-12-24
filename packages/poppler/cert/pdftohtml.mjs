import { pdf } from './lib/pdf.mjs';

const HOME = '/home/pphtml';
const hex = (name) => name.replace(/[^A-Za-z0-9-]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

function document({ font, link, info, outline }) {
  const text = Buffer.from('BT /F1 18 Tf 20 60 Td (Read more & enjoy) Tj ET');
  return pdf([
    { dict: `/Type /Catalog /Pages 2 0 R /Outlines 7 0 R` },
    { dict: '/Type /Pages /Kids [3 0 R] /Count 1' },
    { dict: '/Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R /Annots [6 0 R]' },
    { dict: '', stream: text },
    { dict: `/Type /Font /Subtype /Type1 /BaseFont /${hex(font)}` },
    { dict: `/Type /Annot /Subtype /Link /Rect [10 50 190 85] /A << /S /URI /URI (${link}) >>` },
    { dict: '/Type /Outlines /First 8 0 R /Last 8 0 R /Count 1' },
    { dict: `/Title (${outline}) /Parent 7 0 R /Dest [3 0 R /Fit]` },
  ], Object.entries(info).map(([k, v]) => `/${k} (${v})`).join(' '));
}

const PLAIN = {
  font: 'Garamond-Italic',
  link: 'https://example.org/a?b=1',
  outline: 'Chapter one',
  info: { Title: 'A plain title', Author: 'An author', Keywords: 'one, two', ModDate: 'D:20261224083000Z' },
};
const ODD = '<b> & "c"';
const SAFE = '&lt;b&gt; &amp; "c"';
const MARKED = {
  font: `Gara${ODD}`,
  link: `https://example.org/${ODD}`,
  outline: `Chapter ${ODD}`,
  info: { Title: `Title ${ODD}`, Author: `Author ${ODD}`, Keywords: `Keywords ${ODD}`, ModDate: `Date ${ODD}` },
};

export default async function (ctx) {
  const { run, assert } = ctx;
  const go = async (argv, stdin) => {
    const r = await run(argv, { cwd: HOME, stdin });
    assert.equal(r.status, 0, `${argv.join(' ')}: rc=${r.status} ${r.stderr}`);
    return r.stdout;
  };
  const made = await run(['mkdir', '-p', HOME], { cwd: '/home' });
  assert.equal(made.status, 0, made.stderr);
  const convert = async (name, document, flags) => {
    await go(['bash', '-c', 'base64 -d > "$1.pdf"', 'sh', name], document.toString('base64'));
    await go(['pdftohtml', '-q', ...flags, `${name}.pdf`, `${name}.html`]);
    return go(['bash', '-c', 'cat "$1"*.html', 'sh', name]);
  };

  const values = (html) => {
    const all = (re) => [...new Set([...html.matchAll(re)].map((m) => m[1].replaceAll('&#34;', '"').replaceAll('&quot;', '"')))].sort();
    return { titles: all(/<title>(.*?)<\/title>/g), metas: all(/<meta name="((?:author|keywords|date)" content="[^"]*)"\/>/g), links: all(/<a href="([^"]*)"/g), sources: all(/<(?:img|frame) [^>]*src="([^"]*)"/g), fonts: all(/font-family:(.*?);color:#/g) };
  };
  const metas = (author, date, keywords) => [`author" content="${author}`, `date" content="${date}`, `keywords" content="${keywords}`];
  const expected = (mode, { name, title, meta, link, font }) => ({
    simple: { titles: [title], metas: meta, links: [link, `${name}.html#1`], sources: [], fonts: [] },
    frames: { titles: ['', title], metas: meta, links: [link, `${name}s.html#1`, `${name}s.html#outline`], sources: [`${name}_ind.html`, `${name}s.html`], fonts: [] },
    complex: { titles: ['', 'Document Outline', 'Page 1', title], metas: meta, links: [link, `${name}-1.html`, `${name}-outline.html`], sources: [`${name}-1.html`, `${name}001.png`, `${name}_ind.html`], fonts: [font] },
    single: { titles: ['', `${name}-html.html`], metas: [], links: [link, `${name}s.html#1`], sources: [`${name}001.png`], fonts: [font] },
  }[mode]);
  const sorted = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v].sort()]));

  for (const [mode, flags] of Object.entries({ simple: ['-noframes'], frames: [], complex: ['-c'], single: ['-s'] })) {
    const plain = await convert(`plain-${mode}`, document(PLAIN), flags);
    assert.deepEqual(values(plain), sorted(expected(mode, {
      name: `plain-${mode}`, title: 'A plain title', link: 'https://example.org/a?b=1', font: 'Garamond',
      meta: metas('An author', '2026-12-24T08:30:00+00:00', 'one, two'),
    })), `${mode}: a plain document keeps its values`);
    assert.match(plain, /<i>Read more &amp; enjoy<\/i>/, `${mode}: and its text`);

    const marked = await convert(`odd & ${mode}`, document(MARKED), flags);
    assert.deepEqual(values(marked), sorted(expected(mode, {
      name: `odd &amp; ${mode}`, title: `Title ${SAFE}`, link: `https://example.org/${SAFE}`, font: `Gara${SAFE}`,
      meta: metas(`Author ${SAFE}`, `Date ${SAFE}`, `Keywords ${SAFE}`),
    })), `${mode}: & < > and quotes in a value come out escaped`);
    assert.doesNotMatch(marked, /<b>/, `${mode}: no value adds a tag`);
  }

  await go(['pdftohtml', '-q', '-xml', 'odd & simple.pdf', 'odd.xml']);
  assert.match(await go(['cat', 'odd.xml']), /<fontspec id="0" size="\d+" family="Gara&lt;b&gt; &amp; &quot;c&quot;" color="#000000"\/>/, '-xml: the font name is escaped too');
  await go(['bash', '-c', 'base64 -d > css.pdf'], document({ ...PLAIN, font: 'Gara;(m):{o}nd' }).toString('base64'));
  await go(['pdftohtml', '-q', '-c', 'css.pdf', 'css.html']);
  assert.match(await go(['cat', 'css-1.html']), /;font-family:Garamond;color:/, 'a font name keeps only characters that a font name can have in CSS');
  console.log('pdftohtml: title, author, keywords, date, link, outline, font and file name come out escaped, in four HTML modes and -xml; a plain document keeps its values');
}
