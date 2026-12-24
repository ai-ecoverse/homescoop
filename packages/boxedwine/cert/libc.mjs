import { count, verdict } from '../../../scripts/musl-qsort.mjs';

const PKG = '/node_modules/@ai-ecoverse/wasm-boxedwine';
const PATCH = '0003-current-qsort.patch';

export default async function ({ read, readBytes, assert }) {
  const { ok, line } = verdict('engine/boxedwine.wasm', count(Buffer.from(await readBytes(`${PKG}/engine/boxedwine.wasm`))));
  assert.ok(ok, line);
  const patch = await read(`${PKG}/patches/${PATCH}`);
  assert.match(patch, /^\+\+\+ b\/lib\/musl\/qsort\.c$/m, `patches/${PATCH} adds the source of qsort()`);
  assert.match(patch, /Copyright \(C\) 2011 by Lynn Ochs/, 'with its licence');
  const notices = await read(`${PKG}/THIRD-PARTY-NOTICES.md`);
  const section = notices.split(/^## /m).find((text) => text.startsWith('qsort() from musl'));
  assert.match(section ?? '', /Copyright \(C\) 2011 by Lynn Ochs[\s\S]*Permission is hereby granted, free of charge/, "THIRD-PARTY-NOTICES.md has qsort()'s licence");
  console.log(`${line}; its source is in patches/${PATCH}, its licence in THIRD-PARTY-NOTICES.md`);
}
