import { gunzipSync } from 'node:zlib';

const REAL_GIT = {
  'config': 'W2NvcmVdCglyZXBvc2l0b3J5Zm9ybWF0dmVyc2lvbiA9IDAKCWZpbGVtb2RlID0gdHJ1ZQoJYmFyZSA9IGZhbHNlCglsb2dhbGxyZWZ1cGRhdGVzID0gdHJ1ZQoJaWdub3JlY2FzZSA9IHRydWUKCXByZWNvbXBvc2V1bmljb2RlID0gdHJ1ZQo=',
  'HEAD': 'cmVmOiByZWZzL2hlYWRzL21haW4K',
  'index': 'RElSQwAAAAIAAAAEay1MGjZZaURrLUwaNllpRAEAAA9E2oMNAACBpAAAAfUAAAAUAAAAFWUo8hUt2jqbqiVFCgkrlAbBp8scAAouZ2l0aWdub3JlAAAAAAAAAABrLUwaNlH66mstTBo2UfrqAQAAD0TagwoAAIGkAAAB9QAAABQAAABd1hwJj5uHyYwpq1HwHzbKVxfNdI0ACkNhcmdvLnRvbWwAAAAAAAAAAGstTBo2VpDpay1MGjZWkOkBAAAPRNqDDAAAgaQAAAH1AAAAFAAAAA3zKOTZ0Ewx0NcNFtIaB9FhO+nVdwAIYnVpbGQucnMAAGstTBsGQcBOay1MGwZBwE4BAAAPRNqDCwAAgaQAAAH1AAAAFAAAADNLwfGiUJbQ6ob+7Qo5DZMmq+gCrAALc3JjL21haW4ucnMAAAAAAAAAVFJFRQAAADUANCAxCpQfIWN64BkMMF5VEfKrs3mvcn+Sc3JjADEgMAoxXej8C+k9D+z44+SBx7p8cMYgde/4QKuSEr2WLdhU63+vdqWFqcDw',
  'packed-refs': 'IyBwYWNrLXJlZnMgd2l0aDogcGVlbGVkIGZ1bGx5LXBlZWxlZCBzb3J0ZWQgCmE3ZGI1MTkzZTlhMzhmN2M3MjcyZjgxNjczOTFhYmQ3OWFkNTAxMjkgcmVmcy9oZWFkcy9tYWluCg==',
  'objects/pack/pack-a8c4c30887df2aeac237055b9be05eb8a1a1744b.pack': 'UEFDSwAAAAIAAAATmQp4nH3KQQoCMQwAwHtfkbsgSdM2LYh48SFpm6KHdWXpgv7efYHXYeZmBiXQ8JRY1JAKNsZoMdKBWitL0SFeRvHurZu9JkgOyIlMQ/ddao5pEEnBZF7JUpXUm9LITvf5WDe4w8Vun/P3CsfKxCgU4YSE6Nq6LM857W9yjd0PaLEsxpkKeJx9ykEKAjEMAMB7X9G7IOm22TQg4sWHpEmKHtaVUkF/L37AOc8c7rFRRWNfQJTEyCWDiKoxd7baWqtrMcUSnjL8MWPRFaS3zoy/ah0cSibt5LmknldktIUwyGve9hGv8eSX9/Fzjom4pgyUMB4gAQTdt+0+p/9NQVP4ApEvLrWZCnicfcpBCgIxDADAe1/RuyBJs0lTEPHiQ9I2RQ/rylJBf68vcM4zd/fYi2RPqqWCGXkhtp8smKkgNgEsHUgtPG33x4xakYdwBmzDqy0MrkK1j8EGmtqSxLETB3vN27bHazz55X38nCPmokiQkeMBECC0bV3vc/rfFFoKX74mLVKcB3icfco7CsMwDADQ3afQXghS/IdSuuQgsq3QDMbgKpDcvjfom59OEQgZMTR2tqWass9lLcWL43UPthITJ9+ibdHwqZ8xYYOnvK/lfgHFnMhiJAcPJERTR++HqvxNZj/mV80PdRQhdrUBeJzTL0ksSk8t4dLPTM/LL0pN0SupKOECAFJgB3C9BXiciy5ITM5OTE+N5cpLzE1VsFVQyk4tKFHiKkstKs7MzwMJGOgZ6hkocaWmZJZARYwMjAyVuFJSi5OLMgtggilKXDmZyal5xWBTfD1DlLgAO8AbVD14nEvLU8hNzMzT0FSoruUCAB5qBA2zA3icS8tTyE3MzNPQVKjmUgCCgqLMvJKcPEUNpezUghIlTWuuWi59fQVDEGEEIoy5AHIGDHuuCHicMzQwMDMxUdBLzyzJTM/LL0plSNX4JKp7y2r2KlVXLk7tKWwHl5+WMYSock4sSs/XK8nPzWG4JsPZP7v9ZI/m6sAP8manwsXPlvRCVSWVZuak6BUVM3zWeHLzgo/hheu8Ypek2C8mWr+8Wm5iAAQKxUXJDIaxL/5wv7Tlf/Pj8ZPG47tqCo4plAIARgQ4f6MCeJwzNDAwMzFRyE3MzNMrKmbwPvhxUcC0C6/a/r3lsuSdrLb6BdMaAOpNDwLrAYBAeJzrY+xjnFAlopftbHze7qS4hNLOI4rHDk+xOv4rBACKswt9owJ4nDM0MDAzMVHITczM0ysqZvgiKHYt2v7N446umMjaesWFxiqfpgEA1hMNxrkCeJxLy1PITczM09BUqOZSAIKCosy8kpw8RQ2l7NSCEiVNa65aLn19BUMuAPstCwbrAYFHeJzrY+xjnFAlosZnwiQ772xEV9ktwRWNU2KmpTzWAACA5QqQowJ4nDM0MDAzMVHITczM0ysqZuiY/8/XbkGQ5I+zbpvrhTs3fvt/PRUA4BYPfr4CeJxLy1PITczM09BUqOZSAIKCosy8kpw8RQ2l7NSCEiVNa65aLn19BUMQYcQFADTPC8DrAYJReJzrY+xjnFAlcrbWubv7m6167q3ZzSx8PGunSW1+DgCcHQu0owJ4nDM0MDAzMVHITczM0ysqZrCoiAhx+FJiG2H9c/HSSdya245OtAEAycoNK7QCeJxLy1PITczM09BUqOZSAIKCosy8kpw8RQ2l7NSCEiVNa65aLgDFOQpNqMTDCIffKurCNwVbm+BeuKGhdEs=',
  'objects/pack/pack-a8c4c30887df2aeac237055b9be05eb8a1a1744b.idx': '/3RPYwAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAgAAAAIAAAACAAAAAwAAAAMAAAADAAAAAwAAAAMAAAADAAAAAwAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAFAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAcAAAAHAAAABwAAAAcAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAIAAAACAAAAAgAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACQAAAAkAAAAJAAAACgAAAAoAAAAKAAAACwAAAAsAAAALAAAACwAAAAsAAAALAAAACwAAAAsAAAALAAAADAAAAAwAAAAMAAAADAAAAAwAAAAMAAAADAAAAAwAAAAMAAAADAAAAAwAAAAMAAAADAAAAAwAAAAMAAAADAAAAAwAAAAMAAAADAAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAAOAAAADgAAAA4AAAAOAAAADgAAAA4AAAAOAAAADgAAAA4AAAAOAAAADgAAAA4AAAAOAAAADgAAAA4AAAAOAAAADgAAAA4AAAAOAAAADgAAAA4AAAAOAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAAEAAAABAAAAAQAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAARAAAAEQAAABEAAAASAAAAEwAAABMAAAATAAAAEwAAABMAAAATAAAAEwAAABMAAAATAAAAEwAAABMAAAATJg40Ah2ezViKdtoRqIGUXJZk4ygua0Mzzz7JFxgiucQhxsOUOsf6VDFd6PwL6T0P7Pjj5IHHunxwxiB1OHhYVED0dD1YO/mjpZILKbbFkTxLwfGiUJbQ6ob+7Qo5DZMmq+gCrExgr7+ZWjCt8OBDfPfjQfNlldJ1ZSjyFS3aOpuqJUUKCSuUBsGnyxxpAG2kPYyJWbK7XkovY8GhqF1z13hANh6k0te4VvEXkG4qHmt23KH4iJ/+TT6gUhn4zUazfxOJsfb/12WLFfZXAc/rpFDoY73/WggsQm4dNZQfIWN64BkMMF5VEfKrs3mvcn+Sp9tRk+mjj3xycvgWc5Gr15rVASm3hdniCsetfqMKrM2Z+di7uGTcVM19Q4uL9j0nbdqbgwQODK2WGrPn1hwJj5uHyYwpq1HwHzbKVxfNdI3ZZ+KImwqj6TWqqnYXORHGAZ0DivMo5NnQTDHQ1w0W0hoH0WE76dV39BEW1ls/7OOIilxZfX8hoTMk8pY5nawqXoCF5++/NubAJtS1LacePmR3sk3amI//hqSKF1IP1+gSSHVyi5kjrOGOjGf89WGzpSJ3ESGe9hvbTF3nqS8W1ubDIrsouhgDAAAEKQAAA6IAAANMAAAE4QAAAoQAAAGRAAAB+QAABIsAAAEQAAAEVwAAAI4AAAK6AAAADAAAA3oAAASzAAACGAAABAEAAAJuAAAD0KjEwwiH3yrqwjcFW5vgXrihoXRLF8FW27E2Flp13gIhFKOqK/izvuU='
};
const FILES = {
  "Cargo.toml": "[package]\nname = \"kept\"\nversion = \"0.1.0\"\nedition = \"2021\"\ndescription = \"d\"\nlicense = \"MIT\"\n",
  "build.rs": "fn main() {}\n",
  ".gitignore": "/target\n/ignored.txt\n",
  "src/main.rs": "fn main() {\n    println!(\"kept\");\n}\n// 1\n// 2\n// 3\n"
};
const PACKED = '.cargo_vcs_info.json\n.gitignore\nCargo.lock\nCargo.toml\nCargo.toml.orig\nbuild.rs\nsrc/main.rs\n';

function unpack(gz) {
  const tar = gunzipSync(gz);
  const files = {};
  for (let at = 0; tar[at]; ) {
    const field = (from, size) => tar.toString('utf8', at + from, at + from + size).split('\0')[0].trim();
    const size = parseInt(field(124, 12), 8);
    files[field(0, 100)] = { mode: field(100, 8), type: field(156, 1), text: tar.toString('utf8', at + 512, at + 512 + size) };
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const fay = await ctx.addUser({ name: 'fay' });
  const H = '/home/fay';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const env = { GIT_AUTHOR_NAME: 'Fay', GIT_AUTHOR_EMAIL: 'fay@cert.test', GIT_COMMITTER_NAME: 'Fay', GIT_COMMITTER_EMAIL: 'fay@cert.test' };
  const sh = (s, cwd = H) => run(['bash', '-c', s], { cwd, user: 'fay', env });
  const ok = async (what, s, cwd) => {
    const r = await sh(s, cwd);
    assert.equal(r.status, 0, `${what}: ${out(r)}`);
    return r;
  };

  for (const [path, text] of Object.entries(FILES)) for (const repo of ['real', 'own', 'none']) await write(`${H}/${repo}/${path}`, text);
  for (const [path, b64] of Object.entries(REAL_GIT)) await write(`${H}/real/.git/${path}`, Buffer.from(b64, 'base64'));
  const setup = await run(['bash', '-c', `mkdir -p real/.git/refs/heads real/.git/objects/info && chown -R ${fay.uid}:${fay.gid} ${H}`], { cwd: H });
  assert.equal(setup.status, 0, out(setup));
  await ok('wasm-git makes a repository', 'git init -q -b main . && git add Cargo.toml build.rs .gitignore src/main.rs && git commit -q -m first', `${H}/own`);

  const check = async (label, dir) => {
    const cwd = `${H}/${dir}`;
    await ok(`${label}: an ignored file`, 'echo no > ignored.txt; git checkout -q -- src/main.rs 2>/dev/null; rm -rf target', cwd);
    let r = await ok(`${label}: a build with a build.rs that prints no rerun-if-changed`, 'cargo build --offline', cwd);
    assert.match(r.stderr, /Compiling kept v0\.1\.0/, out(r));
    r = await ok(`${label}: the second build`, 'cargo build --offline', cwd);
    assert.doesNotMatch(r.stderr, /Compiling/, `${label}: nothing changed, so nothing is built again: ${out(r)}`);
    r = await ok(`${label}: cargo package --list`, 'cargo package --list --offline', cwd);
    assert.equal(r.stdout, PACKED, `${label}: the files git knows, without the ignored one: ${out(r)}`);
    r = await ok(`${label}: cargo package`, 'cargo package --offline', cwd);
    assert.match(r.stderr, /Verifying kept v0\.1\.0[\s\S]*Finished/, `${label}: the package builds: ${out(r)}`);
    const files = unpack(Buffer.from(await readBytes(`${cwd}/target/package/kept-0.1.0.crate`)));
    assert.equal(Object.keys(files).sort().join('\n'), PACKED.trim().split('\n').map((f) => `kept-0.1.0/${f}`).join('\n'), `${label}: the files in the .crate`);
    assert.equal(files['kept-0.1.0/build.rs'].text, FILES['build.rs']);
    assert.equal(`${files['kept-0.1.0/build.rs'].mode} ${files['kept-0.1.0/build.rs'].type}`, '0000644 0', 'a regular file, 0644');
    assert.match(JSON.parse(files['kept-0.1.0/.cargo_vcs_info.json'].text).git.sha1, /^[0-9a-f]{40}$/);

    await ok(`${label}: a change`, 'echo "// changed" >> src/main.rs', cwd);
    r = await sh('cargo package --list --offline', cwd);
    assert.equal(r.status, 101, `${label}: cargo package stops at an uncommitted change: ${out(r)}`);
    assert.match(r.stderr, /1 files in the working directory contain changes that were not yet committed into git:\s+src\/main\.rs/, out(r));
    r = await ok(`${label}: --allow-dirty`, 'cargo package --list --offline --allow-dirty', cwd);
    assert.equal(r.stdout, PACKED, out(r));
    r = await ok(`${label}: a build after the change`, 'cargo build --offline', cwd);
    assert.match(r.stderr, /Compiling kept v0\.1\.0/, out(r));
  };
  await check('packed by real git', 'real');
  await check('loose objects from wasm-git', 'own');
  await ok('wasm-git packs a repository with 48 MiB of random data in its history', 'mkdir data && head -c 50331648 /dev/urandom > data/big && git add data && git commit -q -m big && git rm -rq data && git commit -q -m small && git gc -q --prune=now && test $(stat -c %s .git/objects/pack/*.pack) -gt 50000000', `${H}/own`);
  await check('a 48 MiB pack from wasm-git', 'own');

  let r = await ok('an executable file in git', 'git checkout -q -- src/main.rs && echo "echo hi" > run.sh && chmod +x run.sh && git add run.sh && git commit -q -m run && git ls-files -s run.sh', `${H}/own`);
  assert.match(r.stdout, /^100755 /, out(r));
  r = await ok('cargo package: an executable file is no change', 'cargo package --list --offline', `${H}/own`);
  assert.equal(r.stdout, PACKED.replace('src/', 'run.sh\nsrc/'), out(r));
  r = await sh('echo "echo ho" >> run.sh; cargo package --list --offline', `${H}/own`);
  assert.equal(r.status, 101, out(r));
  assert.match(r.stderr, /1 files in the working directory contain changes that were not yet committed into git:\s+run\.sh/, `a changed executable file is one: ${out(r)}`);
  r = await ok('no repository: cargo package', 'cargo package --offline', `${H}/none`);
  assert.ok(unpack(Buffer.from(await readBytes(`${H}/none/target/package/kept-0.1.0.crate`)))['kept-0.1.0/Cargo.toml'], out(r));
  r = await sh('cargo fix --offline', `${H}/own`);
  assert.equal(r.status, 101, out(r));
  assert.match(r.stderr, /cargo fix isn't available in slicc: it needs a local network port/, `cargo fix says why it stops: ${out(r)}`);
  console.log('git: builds with a build.rs, cargo package and its check for uncommitted changes, in a repository packed by real git, a loose one and one with a 48 MiB pack from wasm-git; cargo package without a repository; the message of cargo fix; a committed executable file');
}
