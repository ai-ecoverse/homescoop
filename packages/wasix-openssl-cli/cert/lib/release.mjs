import { readFileSync } from 'node:fs';

const RECIPE = new URL('../../recipe.yaml', import.meta.url);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const RELEASE_DATE = /^([1-9]|[12]\d|3[01]) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})$/;

export function recipeVersion(text = readFileSync(RECIPE, 'utf8')) {
  const m = /^version: "(\d+\.\d+\.\d+)"$/m.exec(text);
  if (!m) throw new Error('wasix-openssl-cli: recipe.yaml names no X.Y.Z version');
  return m[1];
}

export function releaseEpoch(date) {
  const m = RELEASE_DATE.exec(date ?? '');
  const t = m ? Date.UTC(Number(m[3]), MONTHS.indexOf(m[2]), Number(m[1])) : NaN;
  if (!m || new Date(t).getUTCDate() !== Number(m[1])) {
    throw new Error(`wasix-openssl-cli: ${JSON.stringify(date)} is not an OpenSSL release date (D Mon YYYY)`);
  }
  return t / 1000;
}

export function builtOnLine(epoch) {
  const d = new Date(epoch * 1000);
  const two = (n) => String(n).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, ' ');
  return `built on: ${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${day} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} ${d.getUTCFullYear()} UTC`;
}

export function versionHead(date, want = recipeVersion()) {
  return `OpenSSL ${want} ${date} (Library: OpenSSL ${want} ${date})\n${builtOnLine(releaseEpoch(date))}\nplatform: linux-generic32\n`;
}

export function checkVersionA(assert, stdout, want = recipeVersion()) {
  const date = /^OpenSSL \S+ (\S+ \S+ \S+) \(Library: /.exec(stdout)?.[1] ?? '';
  assert.match(date, RELEASE_DATE, `openssl version -a names no release date (D Mon YYYY)\n${stdout}`);
  if (!RELEASE_DATE.test(date)) return;
  const head = versionHead(date, want);
  assert.equal(
    stdout.slice(0, head.length),
    head,
    `openssl version -a: recipe.yaml's OpenSSL ${want} for the library and the command, built on its release date ${date} (SOURCE_DATE_EPOCH from VERSION.dat), platform linux-generic32\n${stdout}`,
  );
}
