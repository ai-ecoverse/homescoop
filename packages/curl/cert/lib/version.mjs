import { readFileSync } from 'node:fs';

const RECIPE = new URL('../../recipe.yaml', import.meta.url);

export function recipeVersions(text = readFileSync(RECIPE, 'utf8')) {
  const pick = (what, re) => {
    const m = re.exec(text);
    if (!m) throw new Error(`curl: recipe.yaml names no X.Y.Z version for ${what}`);
    return m[1];
  };
  return {
    curl: pick('curl', /^version: "(\d+\.\d+\.\d+)"$/m),
    mbedtls: pick('Mbed TLS', /^ {2}mbedtls:\n(?: {4}#.*\n)* {4}version: "(\d+\.\d+\.\d+)"$/m),
    zlib: pick('zlib', /^ {4}- "@ai-ecoverse\/wasm-zlib@(\d+\.\d+\.\d+)-\d+"$/m),
  };
}

export function reportsVersions(assert, text, want = recipeVersions()) {
  const first = text.split('\n')[0];
  const words = first.replace(/ zlib\/(\d+\.\d+)$/, ' zlib/$1.0').split(' ');
  assert.equal(words.slice(0, 2).join(' '), `curl ${want.curl}`, `curl --version names recipe.yaml's curl ${want.curl}: ${first}`);
  assert.deepEqual(
    words.slice(3),
    [`libcurl/${want.curl}`, `mbedTLS/${want.mbedtls}`, `zlib/${want.zlib}`],
    `curl --version names libcurl ${want.curl}, Mbed TLS ${want.mbedtls} and zlib ${want.zlib} from recipe.yaml, and no other library: ${first}`,
  );
}
