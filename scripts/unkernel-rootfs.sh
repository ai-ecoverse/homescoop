#!/usr/bin/env bash
# unkernel-rootfs.sh <recipe> <distro>: the build of slicc-alpine and
# slicc-debian. Takes <distro>.erofs from the GitHub release of the recipe's
# unkernel version into package/rootfs/, after checking it:
#   - the recipe's sha256 (homescoop_fetch), and the release's distros.json
#     (pinned too), whose entry for <distro> must give the same file, size
#     and sha256;
#   - fsck.erofs reads and decompresses every file of the image;
#   - the image's /usr/lib/kw-distro and /usr/lib/kw-image are the distro and
#     the image id distros.json names;
#   - package.json's slicc.rootfs is { distro, image, abi, base, id, size,
#     sha256 } with distros.json's abi and base, so slicc-linux can match it
#     against wasm-unkernel's slicc.unkernel.
# When packages/<recipe>/updates.json exists, the distribution's packages it
# pins are installed in the image first (scripts/guest-image/): unkernel's SDK
# boots the image without a network, and the result may differ from upstream's
# only in those packages' files and the package database. Its "base" must be
# the image id distros.json names, so a newer upstream image stops the build.
# It writes package/THIRD-PARTY-NOTICES.md, the image's package list from its own
# package database (apk's lib/apk/db/installed with each package's licence;
# dpkg's var/lib/dpkg/status with each source package).
set -euo pipefail
recipe="${1:?usage: unkernel-rootfs.sh <recipe> <distro>}"
distro="${2:?usage: unkernel-rootfs.sh <recipe> <distro>}"
ROOT="${HOMESCOOP_ROOT:?}"
# shellcheck source=./build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe "$recipe"
homescoop_load_recipe "$recipe" --source distros
PKGDIR="$ROOT/packages/$recipe/package"
UPDATES="$ROOT/packages/$recipe/updates.json"

IMG="$WORK/$recipe-$VERSION-$distro.erofs"
JSON="$WORK/$recipe-$VERSION-distros.json"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$IMG"
homescoop_fetch "$DISTROS_URL" "$DISTROS_SHA" "$JSON"
eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"

echo "== $recipe: fsck.erofs $distro.erofs"
fsck.erofs "$IMG" >&2
cat_file() { dump.erofs --cat --path="$1" "$IMG"; }
UPSTREAM="$IMG"
META="$WORK/$recipe-$VERSION-meta"
rm -rf "$META"
mkdir -p "$META"
cat_file /usr/lib/kw-image >"$META/kw-upstream"
if [[ -f "$UPDATES" ]]; then
  IMG="$WORK/$recipe-$VERSION-updated.erofs"
  bash "$ROOT/scripts/guest-image/build.sh" "$recipe" "$distro" "$UPSTREAM" "$IMG" "$(cat "$META/kw-upstream")" "$META/changes"
fi
cat_file /usr/lib/kw-distro >"$META/kw-distro"
cat_file /usr/lib/kw-image >"$META/kw-image"
case "$distro" in
  alpine) cat_file /lib/apk/db/installed >"$META/packages" ;;
  debian) cat_file /var/lib/dpkg/status >"$META/packages" ;;
  *) echo "unkernel-rootfs: no package database for $distro" >&2; exit 1 ;;
esac

node - "$distro" "$VERSION" "$SRC_SHA" "$UPSTREAM" "$JSON" "$META" "$PKGDIR/package.json" "$PKGDIR/THIRD-PARTY-NOTICES.md" "$RECIPE_LICENSE" "$IMG" "$UPDATES" <<'JS'
const { existsSync, readFileSync, statSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const [distro, version, sha, img, json, meta, pkgPath, notices, license, built, updatesPath] = process.argv.slice(2);
const fail = (m) => { console.error(`unkernel-rootfs: ${m}`); process.exit(1); };
const index = JSON.parse(readFileSync(json, 'utf8'));
const entry = index.distros.find((d) => d.name === distro);
if (!entry) fail(`distros.json has no ${distro}`);
const size = statSync(img).size;
if (entry.file !== `${distro}.erofs` || entry.size !== size || entry.sha256 !== sha) fail(`distros.json says ${JSON.stringify(entry)}; the image is ${size} bytes, sha256 ${sha}`);
const text = (f) => readFileSync(`${meta}/${f}`, 'utf8').trim();
if (text('kw-distro') !== distro) fail(`the image's /usr/lib/kw-distro is ${text('kw-distro')}, not ${distro}`);
if (text('kw-upstream') !== entry.image) fail(`the image's /usr/lib/kw-image is ${text('kw-upstream')}, distros.json says ${entry.image}`);
const updates = existsSync(updatesPath) ? JSON.parse(readFileSync(updatesPath, 'utf8')) : null;
const id = text('kw-image');
if ((id === entry.image) !== !updates) fail(`the image built is ${id}, upstream's is ${entry.image}`);
const bytes = readFileSync(built);
const want = { distro, image: `rootfs/${distro}.erofs`, abi: index.abi, base: index.base, id, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
if (JSON.stringify(pkg.slicc?.rootfs) !== JSON.stringify(want)) fail(`package.json slicc.rootfs is ${JSON.stringify(pkg.slicc?.rootfs)}, want ${JSON.stringify(want)}`);
const stanzas = readFileSync(`${meta}/packages`, 'utf8').split(/\n\s*\n/).filter((s) => s.trim());
const field = (s, re) => (s.match(re) || [])[1];
let rows;
let head;
if (distro === 'alpine') {
  rows = stanzas.map((s) => ({ name: field(s, /^P:(.*)$/m), version: field(s, /^V:(.*)$/m), license: field(s, /^L:(.*)$/m), origin: field(s, /^o:(.*)$/m) }));
  const ids = new Set(rows.flatMap((r) => r.license.split(/\s+(?:AND|OR)\s+|[()]/).map((t) => t.trim()).filter(Boolean)));
  const ours = new Set(license.split(/\s+AND\s+/));
  const missing = [...ids].filter((id) => !ours.has(id));
  if (missing.length) fail(`the image's packages are under ${[...ids].sort().join(', ')}; the recipe's licence lacks ${missing.join(', ')}`);
  head = ['| Package | Version | Licence | aports origin |', '| --- | --- | --- | --- |'];
  rows = rows.sort((a, b) => a.name.localeCompare(b.name)).map((r) => `| ${r.name} | ${r.version} | ${r.license} | ${r.origin} |`);
} else {
  rows = stanzas
    .map((s) => ({ name: field(s, /^Package: (.*)$/m), version: field(s, /^Version: (.*)$/m), source: field(s, /^Source: (.*)$/m), status: field(s, /^Status: (.*)$/m) }))
    .filter((r) => r.status === 'install ok installed');
  head = ['| Package | Version | Source package | Copyright in the image |', '| --- | --- | --- | --- |'];
  rows = rows.sort((a, b) => a.name.localeCompare(b.name)).map((r) => `| ${r.name} | ${r.version} | ${(r.source || r.name).replace(/ \(.*\)$/, '')} | /usr/share/doc/${r.name.replace(/:.*$/, '')}/copyright |`);
}
if (rows.length < 10) fail(`only ${rows.length} packages in the image's database`);
const label = distro === 'alpine' ? 'Alpine Linux' : 'Debian';
writeFileSync(notices, [
  `# Third-party software in ${distro}.erofs`,
  '',
  `\`rootfs/${distro}.erofs\` is unkernel's ${label} image \`${entry.image}\` from the GitHub release`,
  `v${version} of [pithings/unkernel](https://github.com/pithings/unkernel), ${updates ? `with ${label}'s updates of ${updates.date}` : 'unchanged'}.`,
  `It holds these ${rows.length} ${label} packages (from the image's own package database),`,
  'each under its own licence, plus the files unkernel adds to the image (see that release\'s',
  'THIRD-PARTY.md, "The distro images").',
  '',
  ...head,
  ...rows,
  '',
  ...(updates ? [`## Updated in this package`, '', `These ${updates.packages.length} packages are newer than in upstream's image, as ${label} publishes them:`, '', ...updates.packages.map((u) => `- ${u.name} ${u.version}: ${distro === 'debian' ? u.mirror : u.url} (sha256 ${u.sha256})`), '', ...(updates.source ? [`The source of the updated packages: ${updates.source.url} (sha256 ${updates.source.sha256}).`, ''] : [])] : []),
].join('\n'));
console.log(`== ${distro}: ${id}, abi ${index.abi}, ${index.base}, ${bytes.length} bytes, ${rows.length} packages`);
JS

rm -rf "$PKGDIR/rootfs"
mkdir -p "$PKGDIR/rootfs"
cp "$IMG" "$PKGDIR/rootfs/$distro.erofs"
chmod 644 "$PKGDIR/rootfs/$distro.erofs" "$PKGDIR/THIRD-PARTY-NOTICES.md"
homescoop_assert_no_package_links "$PKGDIR"
