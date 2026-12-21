import { readFileSync } from 'node:fs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/fixtures.json', import.meta.url), 'utf8'));

const readelf = (machine, shoff) =>
  'ELF Header:\n' +
  '  Magic:   7f 45 4c 46 02 01 01 00 00 00 00 00 00 00 00 00 \n' +
  '  Class:                             ELF64\n' +
  "  Data:                              2's complement, little endian\n" +
  '  Version:                           1 (current)\n' +
  '  OS/ABI:                            UNIX - System V\n' +
  '  ABI Version:                       0\n' +
  '  Type:                              REL (Relocatable file)\n' +
  `  Machine:                           ${machine}\n` +
  '  Version:                           0x1\n' +
  '  Entry point address:               0x0\n' +
  '  Start of program headers:          0 (bytes into file)\n' +
  `  Start of section headers:          ${shoff} (bytes into file)\n` +
  '  Flags:                             0x0\n' +
  '  Size of this header:               64 (bytes)\n' +
  '  Size of program headers:           0 (bytes)\n' +
  '  Number of program headers:         0\n' +
  '  Size of section headers:           64 (bytes)\n' +
  '  Number of section headers:         10\n' +
  '  Section header string table index: 1\n';

const sizeA = (file, text, total) =>
  `${file}  :\n` +
  'section           size   addr\n' +
  `.text               ${text}      0\n` +
  '.rodata             26      0\n' +
  '.data                4      0\n' +
  '.bss                16      0\n' +
  '.note.GNU-stack      0      0\n' +
  '.llvm_addrsig        0      0\n' +
  `Total               ${total}\n\n\n`;

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const home = '/home/cone';
  const ids = `${cone.uid}:${cone.gid}`;
  const sh = (script, user, stdin) => run(['bash', '-c', script], { cwd: home, ...(user && { user }), ...(stdin && { stdin }) });
  const exp = async (script, user, status, stdout, stderr) => {
    const r = await sh(script, user);
    const who = user ?? 'root';
    assert.equal(r.status, status, `${who}: ${script}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stdout, stdout, `${who}: ${script}: stdout`);
    assert.equal(r.stderr, stderr, `${who}: ${script}: stderr`);
  };

  for (const [name, file] of [['x86_64', 'x86.o'], ['aarch64', 'arm.o'], ['mixed', 'mixed.bin']]) {
    const w = await sh(`base64 -d > ${file}`, 'cone', fx[name]);
    assert.equal(w.status, 0, `cone: write ${file}: rc=${w.status} stderr=${w.stderr}`);
  }
  await exp('stat -c "%a %u:%g %n" "$HOME" x86.o arm.o mixed.bin', 'cone', 0, `700 ${ids} ${home}\n644 ${ids} x86.o\n644 ${ids} arm.o\n644 ${ids} mixed.bin\n`, '');

  await exp('strings mixed.bin', 'cone', 0, 'hello world\nbinary-tail-string\n bar\n', '');
  await exp('size -A x86.o', 'cone', 0, sizeA('x86.o', 24, 70), '');
  await exp('size -A arm.o', 'cone', 0, sizeA('arm.o', 44, 90), '');
  await exp('readelf -h x86.o', 'cone', 0, readelf('Advanced Micro Devices X86-64', 456), '');
  await exp('readelf -h arm.o', 'cone', 0, readelf('AArch64', 624), '');

  await exp('strings mixed.bin > /etc/homescoop-strings', 'cone', 1, '', 'bash: line 1: /etc/homescoop-strings: Permission denied\n');
  await exp('readelf -h x86.o > /etc/homescoop-readelf', 'cone', 1, '', 'bash: line 1: /etc/homescoop-readelf: Permission denied\n');
  await exp('ls /etc/homescoop-strings /etc/homescoop-readelf', undefined, 2, '', "ls: cannot access '/etc/homescoop-strings': No such file or directory\nls: cannot access '/etc/homescoop-readelf': No such file or directory\n");
  await exp('strings mixed.bin > /etc/homescoop-strings && cat /etc/homescoop-strings && rm /etc/homescoop-strings', undefined, 0, 'hello world\nbinary-tail-string\n bar\n', '');

  await exp('cp x86.o /root/x86.o && chmod 600 /root/x86.o && stat -c "%a %u:%g %n" /root /root/x86.o', undefined, 0, '700 0:0 /root\n600 0:0 /root/x86.o\n', '');
  await exp('strings /root/x86.o', 'cone', 1, '', "strings: Warning: could not locate '/root/x86.o'.  reason: Permission denied\n");
  await exp('size -A /root/x86.o', 'cone', 1, '', "size: Warning: could not locate '/root/x86.o'.  reason: Permission denied\n");
  await exp('readelf -h /root/x86.o', 'cone', 1, '', "readelf: Error: Could not locate '/root/x86.o'.  System error message: Permission denied\n");
  await exp('readelf -h /root/x86.o', undefined, 0, readelf('Advanced Micro Devices X86-64', 456), '');
  console.log("users: cone's strings, size -A and readelf -h on its own files in its 0700 home match GNU binutils 2.47; its redirects into /etc are 'Permission denied', rc 1, and leave no file; on root's 0600 /root/x86.o the three are rc 1 'Permission denied', where root's readelf -h reads it");
}
