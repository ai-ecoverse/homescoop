const LINKED = { 'rustls-webpki': '0.103.16', 'webpki-roots': '1.0.12', serde_json: '1.0.157' };
const DISTRUSTED = {
  EMDVTLSCAG3B: 'MBAGByqGSM49AgEGBSuBBAAiA2IABOee2cBKl3PEc15RER2oWsK9XmSrN0uA4Sy8IDjsHk8OO4EvyYWeHmevsE4vi8l/dIW6ZaqRHuik5Fti1cwD1WvmeLPDjLTck3yiRg4jhFPIkpNdKdRPkeFWBrY8ztq0aA==',
  EMDVTLSCAG3C: 'MBAGByqGSM49AgEGBSuBBAAiA2IABDp6eGLIxE0yTd1pAzpngsDv7v5AVeaKEj+gNxujvZGUUU7hcqQz42MPAr0YgDfZ5RSfm3fblKKB35h7L+qIi3S9/o/aTBCZ7myhlWb+PvDl9rCaVWzMi6UFYd8bKkQdAQ==',
  EMEVTLSCAG3B: 'MBAGByqGSM49AgEGBSuBBAAiA2IABCXbqFpk05faCxBS6epUbkh77+qcnZ1ooMXq3P7vdaabtdb8AfQr+8putAvNZMB2fjb/0F2XqBPFqgxslTDnnPXwhmRo8TgGQgqlyFGECx4lJUDnkOS2VMOFLtZK8ehlfQ==',
  EMEVTLSCAG3C: 'MBAGByqGSM49AgEGBSuBBAAiA2IABC1W6Cmm+4LGSkaX2WCvlR6QZ66R+SbTQwbaSKiq63hptqZ+bSdCbgRCqgOzbhmI3/Y2UU7hzwf1uks/8qBmRa59MdWGatMao9JG6wsxd+6Zy3VmxRbOdICKZo+R8MR/yg==',
  EMOVTLSCAG3B: 'MBAGByqGSM49AgEGBSuBBAAiA2IABHOJeqDrPP3KixJAL/rwq8ThISuvje53isnuLW24P6woDF4FY4rnoqzXHDIqjjYc3rn2nEMCud2Nc9HMbKqyzAruTiFs6XndUYpK9LYm5WhM3WWAN+0MhU5MwS9M+GRtDQ==',
  EMOVTLSCAG3C: 'MBAGByqGSM49AgEGBSuBBAAiA2IABBOCUc1SrJKYwciq2XcyHeuX5wm9C0ygrKVdyK1R3PydFYmhWX46USDh79Yxxj4YNcrK4phppi4WMeiigYGrVmFtxF2RirwJ86sOY895KqTc7XOHvje7pWlUnxwCsnDtZw==',
  EMOVCSCAG3B: 'MBAGByqGSM49AgEGBSuBBAAiA2IABKq7D7Bmas/PAfrVK/z9TCvyyzw0l95zlQ5YGbYf5pUJh0HIxJFDmzSgQxyv/lv5tMHI6K4AAfn03IrYLFnzY56WzWw9TbDO/sJsPWJRezd2E3J0P46K3XexAGTyq+XgUA==',
  EMOVCSCAG3C: 'MBAGByqGSM49AgEGBSuBBAAiA2IABLnw4GNHAqacpqrdRDz9YsQbm6SyCSRpfXl052kaEm+5avs+NML9O8X0gwYfJl3CpYQ2NHMjUQQ2so8E84YjYwZ5gOJQPgJTLWVGI1pxZaJZoe9Jb3QbX97neHII5Lj67w==',
};
const EMSIGN_G3 = 'MBAGByqGSM49AgEGBSuBBAAiA2IABCOlDLgtEvUo87Gy3eICEoCeOV9JTZ/JJTRZdOy7BhznwHKv6K4v4UFUhxSoSrLofILmW2q13LN1zosG0IYjv0bVjg8/BPTXHJJ+9qVjwvVfji5PoRgZAisyCoJkfRaT0Q==';
const ISRG_X2 = 'MBAGByqGSM49AgEGBSuBBAAiA2IABM2b1Z+AgwrsCUrzFko+XM93rN5nBQ0dB7bcFvtaixTb4nFgxLpFlRGJjuoG3/cqFhykucXFMuAD4B6CGDiL10XYCmpu5gB3+wJRfSLYCm6aW3ff8PpB7DncdcpoBwwf6g==';

const atLeast = (have, want) => {
  const [a, b] = [have, want].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

export default async function (ctx) {
  const { assert } = ctx;
  const notices = await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`);
  const wasm = await ctx.readBytes(`/node_modules/${ctx.npmName}/bin/websocat.wasm`);
  assert.ok(notices, 'THIRD-PARTY-NOTICES.md is installed');
  assert.ok(wasm?.length > 1_000_000, `bin/websocat.wasm is installed: ${wasm?.length} bytes`);
  const embeds = (spki) => wasm.includes(Buffer.from(spki, 'base64'));
  const problems = [];
  for (const [crate, want] of Object.entries(LINKED)) {
    const linked = [...notices.matchAll(new RegExp(`^## ${crate} (\\d+\\.\\d+\\.\\d+)\\S* \\(`, 'gm'))].map((m) => m[1]);
    if (!linked.length || !linked.every((v) => atLeast(v, want))) problems.push(`links ${crate} ${linked.join(', ') || '(none)'}, at least ${want} wanted`);
  }
  if (!embeds(ISRG_X2)) problems.push('the root store lacks ISRG Root X2');
  if (embeds(EMSIGN_G3)) problems.push('the root store still trusts emSign ECC Root CA - G3');
  const missing = Object.keys(DISTRUSTED).filter((name) => !embeds(DISTRUSTED[name]));
  if (missing.length) problems.push(`${missing.length} of ${Object.keys(DISTRUSTED).length} compromised emSign intermediates are not on the distrust list: ${missing.join(', ')}`);
  console.log(`tls-trust: ${problems.length} problem(s)${problems.map((p) => `; ${p}`).join('')}`);
  assert.deepEqual(problems, [], `tls-trust: ${problems.join('; ')}`);
}
