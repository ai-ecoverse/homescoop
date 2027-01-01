import { readFileSync } from 'node:fs';

const SCRIPT = String.raw`
import ctypes as C, re, sys
lib = C.CDLL("/home/libside-structs.so")
BASE = {"char": C.c_byte, "int": C.c_int, "double": C.c_double}
ONLY = "char1 char4 char8 char12 char15 char16 char17 char20 char24 char64 int1 int2 int3 int4 int5 int6 int16 double1 double2 double3 double8".split()
MORE = [n for n in ONLY if n not in ("char1", "char12", "char15", "char20", "int3", "int5")]

def struct(name, *fields, base=C.Structure, **more):
    return type(name, (base,), {**more, "_fields_": list(zip("ab", fields))})

types = {}
for n in ONLY:
    t, count = re.fullmatch(r"([a-z]+)(\d+)", n).groups()
    types[n] = struct(n, BASE[t] * int(count))
    if n in MORE:
        types["in_" + n] = struct("in_" + n, types[n])
        types["two_" + n] = struct("two_" + n, BASE[t] * int(count), BASE[t])
for n, fields, more in (
    ("one_int", [C.c_int], {}),
    ("pair", [C.c_int] * 2, {}),
    ("two_arrays", [C.c_int * 4] * 2, {}),
    ("aligned_int", [C.c_int], {"_align_": 16}),
    ("aligned_double", [C.c_double], {"_align_": 16}),
    ("union_int", [C.c_int], {"base": C.Union}),
    ("union_double", [C.c_double], {"base": C.Union}),
    ("union_char17", [C.c_byte * 17], {"base": C.Union}),
    ("union_two", [C.c_int, C.c_byte * 4], {"base": C.Union}),
    ("union_big", [C.c_int, C.c_byte * 20], {"base": C.Union}),
):
    types[n] = struct(n, *fields, **more)
types["in_union_int"] = struct("in_union_int", types["union_int"])

def data(size, seed):
    return bytes((seed + i) & 255 for i in range(size))

def value(s):
    return C.string_at(C.addressof(s), C.sizeof(s))

def twice(name):
    return [f for f in (lib[name], lib[name]) for _ in range(3)]

def take(name, S, size):
    out, ok = C.create_string_buffer(size), []
    for seed, f in enumerate(twice("take_" + name), 1):
        f.argtypes = [C.c_int, S, C.c_int, C.c_void_p]
        ok.append(f(3, S.from_buffer_copy(data(size, seed)), 4, out) == 3004 and out.raw == data(size, seed))
    return all(ok)

def give(name, S, size):
    ok = []
    for seed, f in enumerate(twice("give_" + name), 30):
        f.argtypes, f.restype = [C.c_int], S
        ok.append(value(f(seed)) == data(size, seed))
    return all(ok)

def callback(name, S, size):
    CB, seen, ok = C.CFUNCTYPE(C.c_int, C.c_int, S, C.c_int), [], []
    for cb in [CB(lambda x, s, y: seen.append(value(s)) or x * 100 + y) for _ in range(2)]:
        for seed, f in enumerate(twice("callback_" + name), 90):
            f.argtypes = [CB, C.POINTER(S)]
            ok.append(f(cb, C.byref(S.from_buffer_copy(data(size, seed)))) == 709 and seen.pop() == data(size, seed))
    return all(ok)

def echo(name, S, size):
    ok = []
    for seed, f in enumerate(twice("echo_" + name), 60):
        f.argtypes, f.restype = [S], S
        ok.append(value(f(S.from_buffer_copy(data(size, seed)))) == data(size, seed))
    return all(ok)

for check in (take, give, callback, echo):
    for name, S in types.items():
        print("right" if check(name, S, C.sizeof(S)) else "WRONG", check.__name__, name, flush=True)
libc = C.CDLL(None)
address = struct("in_addr", C.c_uint32)
libc.inet_ntoa.argtypes, libc.inet_ntoa.restype = [address], C.c_char_p
names = [libc.inet_ntoa(address(0x0100007F)) for _ in range(5)]
print("right" if names == [b"127.0.0.1"] * 5 else "WRONG", "libc", "inet_ntoa", flush=True)
print(len(types), "types")
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/home/libside-structs.so', readFileSync(new URL('./fixtures/libside-structs.so', import.meta.url)));
  await write('/home/ctypes_structs.py', SCRIPT);
  for (const [binary, env] of [['python.wasm', {}], ['python-fork.wasm', { PYTHON_FORK: 'true' }]]) {
    const r = await run(['python', '/home/ctypes_structs.py'], { cwd: '/home', env });
    const lines = r.stdout.trim().split('\n');
    const wrong = lines.filter((l) => l.startsWith('WRONG ')).map((l) => l.slice(6));
    assert.equal(wrong.length, 0, `ctypes in ${binary} passes structures wrongly by value: ${wrong.join(', ')}; rc=${r.status} ${r.stderr.slice(-300)}`);
    assert.equal(r.status, 0, `ctypes_structs.py in ${binary}: rc=${r.status}\n${r.stdout.slice(-300)}\n${r.stderr}`);
    assert.equal(lines.at(-1), '62 types');
    assert.equal(lines.length, 62 * 4 + 2);
  }
  console.log('ctypes-structs, both binaries: 62 structures and unions by value, as an argument, a return value, in a callback and both ways in one call, each six times or more through two function objects; inet_ntoa five times');
}
