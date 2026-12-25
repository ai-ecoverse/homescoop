import { createHash } from 'node:crypto';

const WHEELS = [
  ['https://files.pythonhosted.org/packages/51/39/1f5d8c8877a0fa327db959c19341d4be61660de1ab6b7391f9eb805bcd67/pytest-9.2.0-py3-none-any.whl', '07acdcf88ec174f907dc01af70bf52d49b014bbab03faeeade31c96b18c2e588'],
  ['https://files.pythonhosted.org/packages/40/9e/2b38731e0fc536806f16490e1a12d7f0dc2a1235aa8cc07bcc75416a7daa/pluggy-1.7.0-py3-none-any.whl', '7dd7b0d8832ba3cb632c306926ded123429211b83641b35dc5c41ad2d34f9bec'],
  ['https://files.pythonhosted.org/packages/56/43/4ca9e49d27a1fcf6bece6f6aec0ea46bb9112489b93d4b688fb415457bdb/iniconfig-2.3.1-py3-none-any.whl', '9121e2c1fdb355232495be3194c8dfe87ccc2d5dee45947b78e68f499790d7a7'],
  ['https://files.pythonhosted.org/packages/1e/69/7571ad1e4f4bc84a53d917d18e4cf0b75c2c71b2ee5baeb44637a91c47f6/pygments-2.21.1-py3-none-any.whl', '25abec17e464ad42ce80606a0f2f9d9097c59868e168ec41f28620c1d74f15e6'],
  ['https://files.pythonhosted.org/packages/ba/7b/5504f91c9c2733f693d7759e50ede5d27119d4da7e5836c46d3b5ff81d56/packaging-26.4-py3-none-any.whl', '81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2'],
];

const SUITE = String.raw`
import sys
import pytest

@pytest.fixture
def numbers(tmp_path):
    f = tmp_path / "n.txt"
    f.write_text("1 2 3")
    return [int(n) for n in f.read_text().split()]

def test_fixture(numbers):
    assert sum(numbers) == 6

@pytest.mark.parametrize("text, n", [("a", 1), ("bc", 2), ("", 0)])
def test_parametrize(text, n):
    assert len(text) == n

def test_raises(monkeypatch, capsys):
    monkeypatch.setenv("SUITE", "yes")
    print("captured")
    print("stderr too", file=sys.stderr)
    assert capsys.readouterr() == ("captured\n", "stderr too\n")
    with pytest.raises(ZeroDivisionError):
        1 / 0

@pytest.mark.skip(reason="skipped on purpose")
def test_skip():
    pass
`;

export default async function (ctx) {
  const { run, pty, write, assert } = ctx;
  const env = { PIP_NO_INDEX: '1', PIP_FIND_LINKS: '/home/ptwheels', PIP_DISABLE_PIP_VERSION_CHECK: '1' };
  const sh = (script, cwd = '/home') => run(['bash', '-c', script], { cwd, env });
  assert.equal((await sh('mkdir -p /home/ptwheels /home/suite/tests')).status, 0);
  for (const [url, sha] of WHEELS) {
    const name = url.split('/').at(-1);
    const res = await fetch(url);
    assert.ok(res.ok, `fetch ${name}: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, `${name} sha256`);
    await write(`/home/ptwheels/${name}.b64`, bytes.toString('base64'));
    const r = await sh(`base64 -d ${name}.b64 > ${name} && rm ${name}.b64`, '/home/ptwheels');
    assert.equal(r.status, 0, r.stderr);
  }
  const install = await sh('python3 -m venv --system-site-packages /home/ptenv && /home/ptenv/bin/python -m pip install -q pytest');
  assert.equal(install.status, 0, `pip install pytest: ${install.stdout}${install.stderr}`);
  await write('/home/suite/tests/test_suite.py', SUITE);
  const python = '/home/ptenv/bin/python';
  const good = await run([python, '-m', 'pytest', '-q'], { cwd: '/home/suite' });
  assert.equal(good.status, 0, `pytest starts and passes (homescoop#3236): rc=${good.status}\n${good.stdout}${good.stderr}`);
  assert.match(good.stdout, /^5 passed, 1 skipped in /m, good.stdout);
  const t = await pty([python, '-m', 'pytest'], { cols: 100, rows: 40, cwd: '/home/suite', steps: [{ expect: '5 passed' }], timeoutMs: 60000 });
  assert.ok(!t.failedStep, `pytest in a terminal: ${t.out}`);
  await write('/home/suite/tests/test_bad.py', 'def test_bad():\n    assert [1, 2] == [1, 3]\n');
  const bad = await run([python, '-m', 'pytest', '-q'], { cwd: '/home/suite' });
  assert.equal(bad.status, 1, `a failing test gives exit 1: rc=${bad.status}\n${bad.stdout}${bad.stderr}`);
  assert.match(bad.stdout, /At index 1 diff: 2 != 3/, bad.stdout);
  assert.match(bad.stdout, /^1 failed, 5 passed, 1 skipped in /m, bad.stdout);
  console.log('pytest 9.2.0 from pip in a venv: fixtures, parametrize, monkeypatch and capsys pass, with and without a terminal; a failing test is reported and gives exit 1 (homescoop#3236)');
}
