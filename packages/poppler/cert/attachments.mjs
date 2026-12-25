import { pdf } from './lib/pdf.mjs';

const HOME = '/home/ppatt';

function withFiles(files) {
  const names = files.map(([name], i) => `(${name}) ${5 + 2 * i} 0 R`).join(' ');
  return pdf([
    { dict: `/Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [${names}] >> >>` },
    { dict: '/Type /Pages /Kids [3 0 R] /Count 1' },
    { dict: '/Type /Page /Parent 2 0 R /MediaBox [0 0 200 100]' },
    ...files.flatMap(([name, text], i) => [
      { dict: '/Type /EmbeddedFile', stream: Buffer.from(text) },
      { dict: `/Type /Filespec /F (${name}) /UF (${name}) /EF << /F ${4 + 2 * i} 0 R >>` },
    ]),
  ]);
}

export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = async (script, stdin) => {
    const r = await run(['bash', '-c', script], { cwd: HOME, stdin });
    return `${r.stdout}${r.stderr}rc ${r.status}\n`;
  };
  const made = await run(['mkdir', '-p', HOME], { cwd: '/home' });
  assert.equal(made.status, 0, made.stderr);
  const files = [['a note.txt', 'one\n'], ['b..txt', 'two\n'], ['sub/c.txt', 'three\n'], ['sub/../d.txt', 'four\n']];
  assert.equal(await sh('base64 -d > files.pdf', withFiles(files).toString('base64')), 'rc 0\n');

  const saved = 'a note.txt\nb..txt\nd.txt\nsub\nsub/c.txt\none\ntwo\nfour\nthree\nrc 0\n';
  const show = 'cd "$d"; ls; ls -d sub/*; cat *.txt sub/*';
  for (const [why, dir, script] of [
    ['a relative folder', 'out', 'd=out; mkdir -p $d/sub; pdfdetach -saveall -o $d files.pdf'],
    ['an absolute folder', 'abs', 'd=$PWD/abs; mkdir -p $d/sub; pdfdetach -saveall -o $d files.pdf'],
    ['a folder with a slash after it', 'slash', 'd=slash; mkdir -p $d/sub; pdfdetach -saveall -o $d/ files.pdf'],
    ['a link to a folder', 'link', 'mkdir -p real/sub; ln -s real link; d=link; pdfdetach -saveall -o $d files.pdf'],
    ['the current folder', 'here', 'mkdir -p here/sub; cd here; d=.; pdfdetach -saveall ../files.pdf'],
    ['a second time, over the same files', 'out', 'd=out; pdfdetach -saveall -o $d files.pdf'],
    ['a folder inside that is a link to another one inside', 'inner', 'mkdir -p inner/other; ln -s other inner/sub; d=inner; pdfdetach -saveall -o $d files.pdf; mv inner/other inner/.other; rm inner/sub; mv inner/.other inner/sub'],
  ]) assert.equal(await sh(`${script}; ${show}`), saved, `-saveall into ${why} (${dir})`);

  assert.equal(await sh('mkdir one; cd one; pdfdetach -save 1 ../files.pdf; pdfdetach -savefile b..txt ../files.pdf; ls'), 'a note.txt\nb..txt\nrc 0\n', '-save and -savefile keep the name of the attachment');
  assert.equal(await sh('pdfdetach -save 4 -o own.txt files.pdf; cat own.txt'), 'three\nrc 0\n', '-o names the file for -save');
  assert.equal(await sh('mkdir -p keep full; echo mine > keep/mine.txt; ln -s ../keep/mine.txt "full/a note.txt"; pdfdetach -saveall -o full files.pdf; echo "rc $?"; cat keep/mine.txt'), 'rc 3\nmine\nI/O Error: Preventing directory traversal\nrc 0\n', 'a file outside stays as it is when a link in the folder points to it');
  console.log('attachments: pdfdetach saves plain and nested names inside the folder, given as relative, absolute, with a slash, as a link or as the current one, and leaves a file outside alone');
}
