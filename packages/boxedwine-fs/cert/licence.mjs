const PKG = '/node_modules/@ai-ecoverse/boxedwine-fs';

export default async function ({ read, assert }) {
  const licence = await read(`${PKG}/LICENSE`);
  assert.match(licence, /Copyright \(c\) 1993-2026 the Wine project authors/, "LICENSE has Wine's licence");
  assert.match(licence, /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1, February 1999/, 'and the LGPL 2.1');
  assert.match(licence, /GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/, 'and the GPL 2');
  assert.match(licence, /MIT License\s+Copyright \(c\) 2022 github\.com\/FunkyFr3sh\s+Permission is hereby granted/, "and cnc-ddraw's copyright and MIT permission notice (C:\\ddraw\\ddraw.dll)");
  const sources = await read(`${PKG}/SOURCES.md`);
  for (const where of ['db11d0fe6a169c457e23d007e20404643d067aa8', 'TinyCore15WineBase.zip', 'tinycorelinux.net/15.x/x86/tcz/src', 'cnc-ddraw', '0fa70a84992fb5bf638f05eaf889e0b465282d90']) {
    assert.ok(sources.includes(where), `SOURCES.md names ${where}`);
  }
  const manifest = JSON.parse(await read(`${PKG}/package.json`));
  assert.equal(manifest.slicc.boxedwine.zip, 'fs/TinyCore15Wine11.0-web.zip');
  assert.equal(manifest.slicc.boxedwine.filesystem, 48);
}
