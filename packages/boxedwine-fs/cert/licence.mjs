const PKG = '/node_modules/@ai-ecoverse/boxedwine-fs';

export default async function ({ read, assert }) {
  const licence = await read(`${PKG}/LICENSE`);
  assert.match(licence, /Copyright \(c\) 1993-2026 the Wine project authors/, "LICENSE has Wine's licence");
  assert.match(licence, /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1, February 1999/, 'and the LGPL 2.1');
  assert.match(licence, /GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/, 'and the GPL 2');
  assert.match(licence, /MIT License\s+Copyright \(c\) 2022 github\.com\/FunkyFr3sh\s+Permission is hereby granted/, "and cnc-ddraw's copyright and MIT permission notice (C:\\ddraw\\ddraw.dll)");
  for (const where of [
    'https://github.com/wine-mirror/wine/tree/db11d0fe6a169c457e23d007e20404643d067aa8',
    'https://github.com/danoon2/Boxedwine/tree/0fa70a84992fb5bf638f05eaf889e0b465282d90/tools/buildWine',
    'https://github.com/danoon2/Boxedwine/tree/0fa70a84992fb5bf638f05eaf889e0b465282d90/tools/d3dToWebGL',
    'https://github.com/FunkyFr3sh/cnc-ddraw/tree/v6.9.0.0',
    'http://tinycorelinux.net/15.x/x86/release/src/',
    'http://tinycorelinux.net/15.x/x86/tcz/src/',
    'tools/fs_passthrough/x11/Xxf86vm.c',
    'build_media_base.py',
  ]) assert.ok(licence.includes(where), `LICENSE points at ${where}`);
  const patches = [
    'tools/buildWine/wine_builds.json',
    'tools/buildWine/filesystem_wine11.json',
    'tools/buildWine/patches/wine11_x11_initial_focus_time.patch',
    'tools/d3dToWebGL/webgl-build-config-against-wine-11.0.patch',
    'tools/third_party/cnc-ddraw/patches/0001-load-glGetIntegerv-from-opengl32.patch',
  ];
  for (const p of patches) assert.ok((await read(`${PKG}/patches/${p}`))?.length > 100, `patches/${p} is in the tarball`);
  const v58 = JSON.parse(await read(`${PKG}/patches/tools/testing/wine/webgl-test-divergences-v58.json`));
  assert.equal(v58.production_patches.length, 80);
  for (const x of v58.production_patches) assert.ok(await read(`${PKG}/patches/${x.path}`), `patches/${x.path} (the v58 series) is in the tarball`);
  const builds = JSON.parse(await read(`${PKG}/patches/tools/buildWine/wine_builds.json`));
  const applied = [];
  (function walk(o) {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) k === 'apply_patch' ? applied.push(v) : walk(v);
  })(builds);
  assert.ok(applied.length > 40);
  for (const p of applied) assert.ok(await read(`${PKG}/patches/tools/buildWine/patches/${p}`), `patches/tools/buildWine/patches/${p} (wine_builds.json applies it) is in the tarball`);
  const sources = await read(`${PKG}/SOURCES.md`);
  for (const where of ['db11d0fe6a169c457e23d007e20404643d067aa8', 'TinyCore15WineBase.zip', 'tinycorelinux.net/15.x/x86/tcz/src', 'cnc-ddraw', '0fa70a84992fb5bf638f05eaf889e0b465282d90']) {
    assert.ok(sources.includes(where), `SOURCES.md names ${where}`);
  }
  for (const text of [licence, sources]) assert.match(text, /changed by homescoop on 27 December 2026/, 'both say what homescoop changed, and when');
  assert.match(await read(`${PKG}/patches/homescoop/fix-exit-codes.py`), /wldap32\.dll\.so/, 'and patches/ has how');
  const manifest = JSON.parse(await read(`${PKG}/package.json`));
  assert.equal(manifest.slicc.boxedwine.zip, 'fs/TinyCore15Wine11.0-web.zip');
  assert.equal(manifest.slicc.boxedwine.filesystem, 48);
}
