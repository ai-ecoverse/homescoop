import { createHash } from 'node:crypto';

export const SIZE = 4000000;

export function noise (tag, size = SIZE) {
  const out = Buffer.alloc(size);
  for (let i = 0; i * 32 < size; i++) createHash('sha256').update(`${tag} ${i}`).digest().copy(out, i * 32);
  return out;
}

const noRsync = '[[ $\'\\n\'$p$\'\\n\' != *$\'\\n\'rsync$\'\\n\'* ]]';

export async function interrupt (sh, { from, to, file, opts, at, prep = 'true' }) {
  const script =
    `rm -rf ${to} && ${prep} || exit 9; timeout -s TERM 90 rsync -a ${opts} --bwlimit=250 ${from}/ ${to}/ & t=$!; s=0; ` +
    `for i in $(seq 1 600); do s=$(stat -c %s ${to}/${file} 2>/dev/null || echo 0); [ "$s" -ge ${at} ] && break; sleep 0.1; done; ` +
    'echo "seen=$s"; kill -TERM $t; wait $t; echo "rc=$?"; ' +
    `for i in $(seq 1 100); do p=$(ps -eo comm); ${noRsync} && break; sleep 0.1; done; ` +
    `${noRsync} && echo procs=none || echo "procs=$(echo $p)"`;
  const r = await sh(script);
  const field = (k) => new RegExp(`^${k}=(.*)$`, 'm').exec(r.stdout)?.[1];
  return {
    ...r,
    rc: Number(field('rc')),
    seen: Number(field('seen')),
    procs: field('procs'),
    what: `rsync -a ${opts} ${from}/ ${to}/ stopped at ${at} bytes of ${file}: rc=${r.status}\n${r.stdout}\n--- stderr\n${r.stderr}`,
  };
}

export function firstDiff (src, kept) {
  const n = Math.min(src.length, kept.length);
  for (let i = 0; i < n; i++) if (kept[i] !== src[i]) return i;
  return kept.length > src.length ? src.length : -1;
}
