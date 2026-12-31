import { vendor } from '../../../scripts/browser-cert/crates.mjs';

const CRATES = [
  ['libsqlite3-sys', '0.41.0', '7afda52a0fe64b054cb7027592478e1121f85e3a81cb767e9920eeb4578572aa'],
  ['zstd-sys', '2.2.1+zstd.1.6.0', 'f2942abde77c8e89708627091e1001f664c8f50e4979ca99d0d30a4ee5f40127'],
  ['ring', '0.17.14', 'a4689e6c2294d81e88dc6261c768b63bc4fcdb852be6d1352498b114f61383b7'],
  ['cc', '1.16.0', '7739e4728d64ba8d226aaa7b43327ae0f9c96845bd55e846e2611132900b3be4'],
  ['find-msvc-tools', '0.1.18', '4bdf85a5bc8b49a7a104626cda0d7687a65acf630529b5486b88f92a0d1160c1'],
  ['shlex', '2.0.1', 'f8fadd59c855ef2080decdef8ff161eb6661b86933c9d82e5ba29dc602a55aba'],
  ['jobserver', '0.1.36', 'a1cd2b3c7d559deea925c21c9ec750b70fccb124d77d9d66bdaad54796a61be2'],
  ['pkg-config', '0.3.34', 'f6b464fbc74e149a392436b17d523f769e057cb6877f6a5c4618bc6f11800548'],
  ['vcpkg', '0.2.15', 'accd4ea62f7bb7a82fe23066fb0957d48ef677f6eeb8215f372f52e48bb32426'],
  ['untrusted', '0.9.0', '8ecb6da28b8a351d773b68d5825ac39017e680750f980f3a1a85cd8dd28a47c1'],
  ['cfg-if', '1.0.5', '4e7648175b45a9a48536d676f68d918270699102aa8dab5496df06904c914600'],
  ['getrandom', '0.2.17', 'ff2abc00be7fca6ebc474524697ae276ad847ad0a6b3faa4bcb027e9a4614ad0'],
  ['wasi', '0.11.1+wasi-snapshot-preview1', 'ccf3ec651a847eb01de73ccad15eb7d99f80485de043efb2f370cd654f4ea44b'],
];
const OTHER_SYSTEMS = [
  ['windows-sys', '0.52.0', ['Win32_Foundation', 'Win32_System_Threading']],
  ['libc', '0.2.192', []],
  ['getrandom', '0.4.4', ['std']],
];
const UNUSED = /^(?:sqlcipher|sqlite3mc|bindgen-bindings|zstd\/(?:legacy|programs|tests)|tests|examples|benches)\//;

const MAIN = `use std::ffi::{CStr, CString};
use std::ptr::null_mut;

fn main() {
    let text = "C code in slicc. ".repeat(5000);
    let mut packed = vec![0u8; unsafe { zstd_sys::ZSTD_compressBound(text.len()) }];
    let n = unsafe { zstd_sys::ZSTD_compress(packed.as_mut_ptr().cast(), packed.len(), text.as_ptr().cast(), text.len(), 3) };
    let mut back = vec![0u8; text.len()];
    let m = unsafe { zstd_sys::ZSTD_decompress(back.as_mut_ptr().cast(), back.len(), packed.as_ptr().cast(), n) };
    println!("zstd: smaller {} back {}", n < text.len(), m == text.len() && back == text.as_bytes());

    println!("ring: {:02x?}", &ring::digest::digest(&ring::digest::SHA256, b"abc").as_ref()[..4]);

    let mut db = null_mut();
    let mut statement = null_mut();
    unsafe {
        assert_eq!(libsqlite3_sys::sqlite3_open(c"t.db".as_ptr(), &mut db), 0);
        assert_eq!(libsqlite3_sys::sqlite3_exec(db, c"create table t(a); insert into t values (1), (2), (39)".as_ptr(), None, null_mut(), null_mut()), 0);
        let query = CString::new("select sum(a) from t").unwrap();
        assert_eq!(libsqlite3_sys::sqlite3_prepare_v2(db, query.as_ptr(), -1, &mut statement, null_mut()), 0);
        libsqlite3_sys::sqlite3_step(statement);
        println!("sqlite: {} {}", CStr::from_ptr(libsqlite3_sys::sqlite3_libversion()).to_str().unwrap().starts_with("3."), libsqlite3_sys::sqlite3_column_int(statement, 0));
    }
    println!("file: {}", std::fs::metadata("t.db").unwrap().len() > 0);
}
`;

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const cleo = await addUser({ name: 'cleo' });
  const H = '/home/cleo';
  for (const [name, version, features] of OTHER_SYSTEMS) {
    await write(`${H}/vendor/${name}-${version}/Cargo.toml`, `[package]\nname = "${name}"\nversion = "${version}"\n\n[features]\n${features.map((f) => `${f} = []\n`).join('')}`);
    await write(`${H}/vendor/${name}-${version}/src/lib.rs`, '');
    await write(`${H}/vendor/${name}-${version}/.cargo-checksum.json`, '{"files":{}}');
  }
  const config = await vendor({ write, to: `${H}/vendor`, crates: CRATES, skip: (_, file) => UNUSED.test(file) });
  await write(`${H}/app/.cargo/config.toml`, config);
  await write(`${H}/app/Cargo.toml`, `[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nlibsqlite3-sys = { version = "=0.41.0", features = ["bundled"] }\nzstd-sys = { version = "=2.2.1", default-features = false }\nring = "=0.17.14"\n`);
  await write(`${H}/app/src/main.rs`, MAIN);
  assert.equal((await run(['chown', '-R', `${cleo.uid}:${cleo.gid}`, H], { cwd: '/' })).status, 0);
  const r = await run(['bash', '-c', 'cargo run --offline'], { cwd: `${H}/app`, user: 'cleo' });
  assert.equal(r.status, 0, `SQLite, zstd and ring build with wasm-clang: rc=${r.status}\n${r.stdout}\n${r.stderr.slice(-4000)}`);
  assert.equal(r.stdout, 'zstd: smaller true back true\nring: [ba, 78, 16, bf]\nsqlite: true 42\nfile: true\n', r.stderr.slice(-2000));
  console.log('c-crates: SQLite, zstd and ring compile their C code with wasm-clang, and a program uses all three');
}
