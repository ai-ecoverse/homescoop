const SCRIPT = String.raw`
import json, kiwisolver as k

def raised(fn, arg):
    try:
        fn()
    except Exception as e:
        t = type(e)
        return [t.__module__ + '.' + t.__name__, e.args[0] if isinstance(arg, str) else e.args[0] is arg]
    return None

out = {}
x = k.Variable('x')
s = k.Solver()
s.addConstraint(x >= 10)
c = (x <= 5) | 'required'
out['unsat'] = raised(lambda: s.addConstraint(c), c)
try:
    s.addConstraint(c)
except k.UnsatisfiableConstraint as e:
    out['unsat_str'] = str(e)
out['unsat_kept'] = s.hasConstraint(c)
s = k.Solver()
c = x >= 10
s.addConstraint(c)
out['dup'] = raised(lambda: s.addConstraint(c), c)
out['edit'] = raised(lambda: s.suggestValue(x, 1), x)
gone = x <= 3
out['unknown'] = raised(lambda: s.removeConstraint(gone), gone)
out['badedit'] = raised(lambda: s.addEditVariable(x, 'required'), '')
y = k.Variable('y')
out['rmedit'] = raised(lambda: s.removeEditVariable(y), y)
s.addEditVariable(x, 'strong')
out['dupedit'] = raised(lambda: s.addEditVariable(x, 'weak'), x)
s.suggestValue(x, 42)
s.updateVariables()
out['x'] = x.value()
z = k.Variable('z')
s3 = k.Solver()
s3.addConstraint(z == 7)
caught = 0
for i in range(2000):
    c = z == i + 8
    try:
        s3.addConstraint(c)
    except k.UnsatisfiableConstraint as e:
        caught += e.args[0] is c
s3.updateVariables()
out['loop'] = [caught, z.value(), s3.hasConstraint(c)]
vs = [k.Variable('v%d' % i) for i in range(300)]
s2 = k.Solver()
for a, b in zip(vs, vs[1:]):
    s2.addConstraint(b == a + 1)
s2.addConstraint(vs[0] == 0)
s2.updateVariables()
out['chain'] = vs[-1].value()
out['repr'] = repr(2 * x + 3)
out['create'] = k.strength.create(1, 2, 3)
print(json.dumps(out))
`;

const E = 'kiwisolver.exceptions.';

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/kiwi_errors.py', SCRIPT);
  const r = await run(['python3', '/tmp/kiwi_errors.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(
    out,
    {
      unsat: [`${E}UnsatisfiableConstraint`, true],
      unsat_str: '1 * x + -5 <= 0 | strength = 1.001e+09',
      unsat_kept: false,
      dup: [`${E}DuplicateConstraint`, true],
      edit: [`${E}UnknownEditVariable`, true],
      unknown: [`${E}UnknownConstraint`, true],
      badedit: [`${E}BadRequiredStrength`, 'A required strength cannot be used in this context.'],
      rmedit: [`${E}UnknownEditVariable`, true],
      dupedit: [`${E}DuplicateEditVariable`, true],
      x: 42,
      loop: [2000, 7, false],
      chain: 299,
      repr: '2 * x + 3',
      create: 1002003,
    },
    JSON.stringify(out),
  );
  console.log(
    'kiwisolver: UnsatisfiableConstraint, DuplicateConstraint, UnknownConstraint, UnknownEditVariable (suggestValue, removeEditVariable), DuplicateEditVariable and BadRequiredStrength (its C++ what()) reach python as kiwisolver.exceptions carrying their constraint or variable; 2000 UnsatisfiableConstraint throws in a row leave the solver solving; a 300-variable chain solves',
  );
}
