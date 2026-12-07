import { readFileSync } from 'node:fs';

const RECIPE = new URL('../../recipe.yaml', import.meta.url);

export function recipeVersion (text = readFileSync(RECIPE, 'utf8')) {
  const m = /^version: "(\d+\.\d+\.\d+)"$/m.exec(text);
  if (!m) throw new Error('wasi-uv: recipe.yaml names no X.Y.Z version');
  return m[1];
}

export const esc = (v) => v.replaceAll('.', '\\.');

export const REPORTS = {
  'uv --version': (v) => new RegExp(`^uv ${esc(v)} \\((?:.+ )?wasm32-wasip1-threads\\)$`, 'm'),
  'pyvenv.cfg': (v) => new RegExp(`^uv = ${esc(v)}$`, 'm'),
  'uvx --version': (v) => new RegExp(`^uvx ${esc(v)}(?: |$)`, 'm'),
};

export function reportsVersion (assert, what, text, want = recipeVersion()) {
  const pattern = REPORTS[what];
  if (!pattern) throw new Error(`wasi-uv: no version pattern for ${what}`);
  assert.match(text, pattern(want), `${what} names uv ${want}, recipe.yaml's version: ${text}`);
}

export function olderThan (a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

export const PYTHON = '@ai-ecoverse/wasix-python';
const RELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-(0|[1-9]\d*)$/;

export function pythonRelease (version) {
  const m = RELEASE.exec(String(version));
  if (!m) throw new Error(`wasi-uv: ${PYTHON} ${JSON.stringify(version)} is not an X.Y.Z-N release`);
  return { version, minor: `${m[1]}.${m[2]}`, patch: `${m[1]}.${m[2]}.${m[3]}` };
}

export function pythonPin (manifest) {
  const pin = manifest?.dependencies?.[PYTHON];
  if (typeof pin !== 'string' || !RELEASE.test(pin)) {
    throw new Error(`wasi-uv: ${manifest?.name}@${manifest?.version} takes ${PYTHON} as ${JSON.stringify(pin ?? null)}, not one exact X.Y.Z-N`);
  }
  return pin;
}

export async function pythonUnderTest (read) {
  const text = await read(`/node_modules/${PYTHON}/package.json`);
  if (!text) throw new Error(`wasi-uv: no ${PYTHON} beside uv in the kernel (cert/meta.json needsInstall)`);
  return pythonRelease(JSON.parse(text).version);
}
