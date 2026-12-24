import { SITE } from './lib/az.mjs';

const FIXED = [3, 1, 3];
const PY = `import json, sys, warnings
sys.path.insert(0, sys.argv[1])
import semver
warnings.filterwarnings("error", module="azure")
from azure.cli.command_modules.resource._bicep_version import parse_bicep_version_constraint as constraint
from azure.cli.command_modules.acs._helpers import sort_asm_revisions
releases = [semver.VersionInfo.parse(v) for v in ["0.9.1", "0.30.23", "0.41.2", "0.41.2-rc.1", "1.0.0"]]
print(json.dumps({
    "bump": str(semver.Version.parse("1.2.3+build.9").bump_build()),
    "constraints": {c: [str(r) for r in releases if constraint(c).is_satisfied_by(r)] for c in ["0.30.23", ">=0.30, <1", ">0.41.2"]},
    "newest": str(max(releases)),
    "asm": sort_asm_revisions(["asm-1-20", "asm-1-9", "asm-1-18"]),
}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const meta = await run(['bash', '-c', `cat ${SITE}/semver-*.dist-info/METADATA`], { cwd: '/root' });
  const version = /^Version: (\d+)\.(\d+)\.(\d+)$/m.exec(meta.stdout)?.slice(1).map(Number);
  const at = version?.findIndex((n, i) => n !== FIXED[i]);
  assert.ok(version && (at < 0 || version[at] > FIXED[at]), `semver is 3.1.3 or later: ${version?.join('.')}`);

  await write('/root/azure-cert-semver.py', PY);
  const r = await run(['python3', '-B', '/root/azure-cert-semver.py', SITE], { cwd: '/root' });
  assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  assert.deepEqual(JSON.parse(r.stdout), {
    bump: '1.2.3+build.10',
    constraints: { '0.30.23': ['0.30.23'], '>=0.30, <1': ['0.30.23', '0.41.2'], '>0.41.2': ['1.0.0'] },
    newest: '1.0.0',
    asm: ['asm-1-9', 'asm-1-18', 'asm-1-20'],
  });
  console.log(`semver ${version.join('.')}: az's own Bicep version constraints and its order of service mesh revisions`);
}
