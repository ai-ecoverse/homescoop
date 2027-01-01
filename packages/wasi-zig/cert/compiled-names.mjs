import { compiledNames } from '../../../scripts/browser-cert/compiled-names.mjs';

const PROGRAM = `#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static void show(const char *op, const char *value) {
  const char *why = errno == ENOENT ? "NotFound" : errno == EACCES ? "PermissionDenied" : strerror(errno);
  printf("%s=%s\\n", op, value ? value : why);
}

int main(int argc, char **argv) {
  for (int i = 1; i < argc; i++) {
    static char buf[4096];
    char *op = argv[i], *colon = strchr(op, ':'), *path = colon ? colon + 1 : op;
    if (!strncmp(op, "read:", 5)) {
      FILE *f = fopen(path, "r");
      if (f && fgets(buf, sizeof buf, f)) buf[strcspn(buf, "\\n")] = 0;
      show(op, f ? buf : NULL);
      if (f) fclose(f);
    } else if (!strncmp(op, "write:", 6)) {
      FILE *f = fopen(path, "w");
      if (f) fputs("new\\n", f);
      show(op, f ? "ok" : NULL);
      if (f) fclose(f);
    } else if (!strncmp(op, "mkdir:", 6)) {
      show(op, mkdir(path, 0777) ? NULL : "ok");
    } else if (!strncmp(op, "rename:", 7)) {
      char from[200];
      strcpy(from, path);
      char *to = strchr(from, ',');
      *to++ = 0;
      show(op, rename(from, to) ? NULL : "ok");
#ifdef MOVES
    } else if (!strncmp(op, "chdir:", 6)) {
      show(op, chdir(path) ? NULL : "ok");
    } else if (!strcmp(op, "cwd")) {
      show(op, getcwd(buf, sizeof buf));
#endif
    }
  }
  return 0;
}
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const build = async (cwd) => {
    await write(`${cwd}/p.c`, PROGRAM);
    for (const args of [['p.c', '-o', 'still.wasm'], ['-DMOVES', 'p.c', '-o', 'moves.wasm']]) {
      const built = await run(['zig', 'cc', '-target', 'wasm32-wasi', '-O2', ...args], { cwd, env: { HOME: '/root' } });
      assert.equal(built.status, 0, `zig cc ${args.join(' ')}: ${built.stderr}`);
    }
  };
  const checked = await compiledNames(ctx, { build, programs: [{ wasm: 'still.wasm', label: 'a C program without chdir', moves: false }, { wasm: 'moves.wasm', label: 'a C program with chdir' }] });
  console.log(`compiled-names: ${checked} rows: C programs that zig cc built, with and without chdir, read and write /name in / and name in the working directory, and know their working directory`);
}
