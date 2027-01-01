import { compiledNames } from '../../../scripts/browser-cert/compiled-names.mjs';

const PROGRAM = `use std::{env, fs, io};

fn show<T: std::fmt::Display>(arg: &str, result: io::Result<T>) {
    match result {
        Ok(value) => println!("{arg}={value}"),
        Err(err) => println!("{arg}={:?}", err.kind()),
    }
}

fn main() {
    for arg in env::args().skip(1) {
        let (op, path) = arg.split_once(':').unwrap_or((&arg, ""));
        match op {
            "read" => show(&arg, fs::read_to_string(path).map(|s| s.trim().to_string())),
            "write" => show(&arg, fs::write(path, "new\\n").map(|()| "ok")),
            "mkdir" => show(&arg, fs::create_dir(path).map(|()| "ok")),
            "rename" => {
                let (from, to) = path.split_once(',').unwrap();
                show(&arg, fs::rename(from, to).map(|()| "ok"))
            }
            "chdir" => show(&arg, env::set_current_dir(path).map(|()| "ok")),
            "cwd" => show(&arg, env::current_dir().map(|p| p.display().to_string())),
            _ => panic!("{arg}"),
        }
    }
}
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const build = async (cwd) => {
    await write(`${cwd}/p.rs`, PROGRAM);
    const built = await run(['rustc', '--edition', '2021', '-O', 'p.rs', '-o', 'p.wasm'], { cwd });
    assert.equal(built.status, 0, built.stderr);
  };
  const checked = await compiledNames(ctx, { build, programs: [{ wasm: 'p.wasm' }] });
  console.log(`compiled-names: ${checked} rows: a program that rustc built reads and writes /name in / and name in the working directory, and knows its working directory`);
}
