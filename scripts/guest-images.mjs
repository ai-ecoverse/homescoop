import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registry } from './crate-libraries.mjs';
import { compareUpstream, network } from './advisories.mjs';

const KERNELS = 'https://www.kernel.org/releases.json';

export function packagesIn(guest, texts) {
  const all = texts.join('\n');
  const found = new Map();
  if (guest.table) {
    for (const line of all.split('\n').filter((l) => l.startsWith('|'))) {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (/^(?:\d+:)?\d/.test(cells[1] ?? '')) found.set(`${cells[guest.table - 1]} ${cells[1]}`, { name: cells[guest.table - 1], version: cells[1] });
    }
  }
  for (const [name, pattern] of Object.entries(guest.packages ?? {})) {
    const version = new RegExp(pattern, 'm').exec(all)?.slice(1).filter(Boolean).join('');
    if (!version) throw new Error(`nothing says which ${name} it has`);
    found.set(`${name} ${version}`, { name, version });
  }
  if (!found.size) throw new Error('nothing lists its packages');
  return [...found.values()];
}

async function cves(guest, packages, net) {
  const debian = /^Debian:/.test(guest.ecosystem) ? await net.debian() : {};
  const answers = await net.batch(packages.map(({ name, version }) => ({ package: { name, ecosystem: guest.ecosystem }, version })));
  const fixed = new Map();
  const open = new Set();
  await Promise.all(packages.map(async ({ name }, i) => {
    for (const vuln of await Promise.all(answers[i].map((id) => net.vuln(id)))) {
      const id = /CVE-\d{4}-\d+/.exec(vuln?.id ?? '')?.[0];
      if (!id || vuln.withdrawn) continue;
      if (debian[name]?.[id]?.releases?.[guest.release]?.urgency === 'unimportant') continue;
      const here = vuln.affected.filter((a) => a.package?.name === name && a.package.ecosystem === guest.ecosystem);
      if (here.some((a) => (a.ranges ?? []).some((r) => r.events.some((e) => e.fixed)))) fixed.set(name, (fixed.get(name) ?? new Set()).add(id));
      else open.add(`${name} ${id}`);
    }
  }));
  return { fixed: [...fixed].map(([name, ids]) => [name, ids.size]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), open: open.size };
}

export function kernelSays(version, releases) {
  const line = version.split('.').slice(0, 2).join('.');
  const newest = releases.map((r) => r.version).filter((v) => v === line || v.startsWith(`${line}.`)).sort(compareUpstream).at(-1);
  if (!newest) return `Linux ${version}, a series that kernel.org no longer lists`;
  return compareUpstream(newest, version) > 0 ? `Linux ${version}, newest of its series ${newest}` : `Linux ${version}, the newest of its series`;
}

export async function guestImages(dir, guests, { pack = registry.pack, text = registry.text, net = network() } = {}) {
  const out = [];
  let releases;
  for (const [owner, guest] of Object.entries(guests)) {
    if (guest.unread) {
      out.push({ name: owner, problem: `not checked: ${guest.unread}` });
      continue;
    }
    const says = [];
    let urgent = false;
    try {
      const { name, version } = JSON.parse(readFileSync(join(dir, 'packages', owner, 'package/package.json'), 'utf8'));
      const { texts, binaries } = guest.recipe ? { texts: [readFileSync(join(dir, 'packages', owner, 'recipe.yaml'), 'utf8')], binaries: [] } : await pack({ name, version });
      if (guest.ecosystem) {
        const { fixed, open } = await cves(guest, packagesIn(guest, texts), net);
        const sum = fixed.reduce((n, [, k]) => n + k, 0);
        urgent = sum > 0 && !guest.offline;
        says.push(sum ? `${sum} ${sum > 1 ? 'CVEs' : 'CVE'} with a fix in ${guest.ecosystem.replace(':v', ' ').replace(':', ' ')}: ${fixed.map(([n, k]) => `${n} ${k}`).join(', ')}` : `no CVE with a fix in ${guest.ecosystem.replace(':v', ' ').replace(':', ' ')}`);
        if (open) says.push(`${open} without a fix`);
      }
      if (guest.kernel) {
        const kernel = [...binaries, ...texts].map((t) => new RegExp(guest.kernel).exec(t)?.[1]).find(Boolean);
        if (!kernel) throw new Error('nothing says which Linux it has');
        releases ??= JSON.parse(await text(KERNELS)).releases;
        says.push(kernelSays(kernel, releases));
      }
    } catch (err) {
      urgent = true;
      says.push(`not checked: ${err.message}`);
    }
    out.push({ name: owner, problem: [...says, ...(guest.offline ? ['no network'] : [])].join('; '), ...(urgent && { urgent }) });
  }
  return out;
}
