export default async function links(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'lin' });
  const as = (user, script) => ctx.run(['bash', '-c', script], { cwd: '/tmp', ...(user && { user }) });
  const stray = 'shopt -s nullglob dotglob; t=(/tmp/*~ /tmp/lnrd/*~ ~/ln/*~ ~/ln/*/*~); echo ${#t[@]}';
  const mk = await as('lin', 'mkdir -p ~/ln/src ~/ln/dst ~/ln/g && cd ~/ln && magick -size 10x10 xc:red dst/real.png && chmod 640 dst/real.png && chgrp users dst/real.png && ln -s ../dst/real.png src/l.png && magick -size 40x40 xc:red xc:blue g/anim.gif && chmod 640 g/anim.gif && chgrp users g/anim.gif && ln -s anim.gif g/la.gif');
  assert.equal(mk.status, 0, mk.stderr);
  const across = await as('lin', `cd ~/ln && magick -size 20x20 xc:blue src/l.png; echo rc=$?; stat -c "%F" src/l.png; readlink src/l.png; magick identify -format "%w %h %[pixel:p{0,0}]\\n" dst/real.png; stat -c "%F %U %G %a" dst/real.png; ls -A src dst; ${stray}`);
  assert.equal(across.stdout, 'rc=0\nsymbolic link\n../dst/real.png\n20 20 srgb(0,0,255)\nregular file lin users 640\ndst:\nreal.png\n\nsrc:\nl.png\n0\n', `magick writing through src/l.png -> ../dst/real.png keeps the link, and real.png in the other directory gets the image with its mode, group and owner, no stray files (homescoop#1209): ${across.stdout}${across.stderr}`);
  const frames = 'magick identify -format "%w %h\\n" g/anim.gif';
  const gif = await as('lin', `cd ~/ln && mogrify -resize 50% g/la.gif; echo rc=$?; ${frames}; magick g/la.gif -resize 50% g/la.gif; echo rc=$?; ${frames}; stat -c "%F" g/la.gif; readlink g/la.gif; stat -c "%F %U %G %a" g/anim.gif; ls -A g; ${stray}`);
  assert.equal(gif.stdout, 'rc=0\n20 20\n20 20\nrc=0\n10 10\n10 10\nsymbolic link\nanim.gif\nregular file lin users 640\nanim.gif\nla.gif\n0\n', `mogrify and magick through g/la.gif -> anim.gif keep the link, and the two-frame anim.gif keeps both frames, its mode, group and owner, no stray files (homescoop#1209): ${gif.stdout}${gif.stderr}`);
  const prep = await as(null, 'mkdir -m 755 /tmp/lnrd && magick -size 10x10 xc:red /tmp/lnrd/w.png && chmod 666 /tmp/lnrd/w.png');
  assert.equal(prep.status, 0, prep.stderr);
  const locked = await as('lin', `cd ~/ln && ln -s /tmp/lnrd/w.png w.png && magick -size 20x20 xc:blue w.png; echo rc=$?; stat -c "%F" w.png; magick identify -format "%w %h %[pixel:p{0,0}]\\n" /tmp/lnrd/w.png; stat -c "%U %G %a" /tmp/lnrd/w.png; ls -A /tmp/lnrd; ${stray}`);
  assert.equal(locked.stdout, 'rc=0\nsymbolic link\n20 20 srgb(0,0,255)\nroot root 666\nw.png\n0\n', `magick through ~/ln/w.png -> root's 0666 /tmp/lnrd/w.png in root's 0755 /tmp/lnrd keeps the link and writes the file through a temporary file in /tmp, still root's 0666, no stray files (homescoop#1209, #1608): ${locked.stdout}${locked.stderr}`);
  const dangling = await as('lin', 'mkdir -p ~/ln/d && cd ~/ln/d && ln -s nowhere.png d.png && magick -size 10x10 xc:red d.png; echo rc=$?; mogrify -resize 50% d.png; echo rc=$?; stat -c "%F" d.png; readlink d.png; ls -A');
  assert.equal(dangling.stdout, 'rc=1\nrc=1\nsymbolic link\nnowhere.png\nd.png\n', `magick and mogrify through a dangling link d.png -> nowhere.png are refused, the link stays and nowhere.png is not created (upstream since 7.1.2-36; 7.1.2-34 created nowhere.png): ${dangling.stdout}${dangling.stderr}`);
  assert.equal(dangling.stderr.match(/attempt to perform an operation not authorized by the security policy `d\.png'/g)?.length, 2, `both refusals name d.png: ${dangling.stderr}`);
  console.log('links: magick through a symlink into another directory, mogrify and magick through a symlink to a two-frame GIF, and magick through a symlink into a directory lin cannot write keep the link and give the target the image with its mode, group and owner, no stray files; a write through a dangling symlink is refused and creates nothing (upstream since 7.1.2-36)');
}
