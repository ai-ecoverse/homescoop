# Patches

WASIX / wasixcc portability patches for OpenSSH portable, applied by
`build.sh` in lexical order (`*.patch`).

Each patch must be named in `cert/meta.json` under `patches` with a cert case
that exercises the changed path (see `docs/ci-cert.md`). Prefer configure
cache overrides and documented limitations over patches when possible.

| patch / stub | why |
| --- | --- |
| `0001-wasix-stub-getrrsetbyname.patch` | stub SSHFP `getrrsetbyname` (no libresolv) |
| `0002-wasix-scp-sftp-posix-spawn.patch` | `posix_spawnp` for `ssh`, the `!` shell and `lls` (no `fork`) |
| `0003-wasix-quiet-unsupported-ip-tos.patch` | no message for sockets without `IP_TOS` |
| `0004-wasix-ssh-keygen-known-hosts-backup.patch` | `ssh-keygen -R` and `-H` copy `known_hosts` to `.old` where there are no hard links |
| `openbsd-compat/include/{resolv,util}.h` (written by `build.sh`) | `sshkey.c` etc. `#include <resolv.h>` / `<util.h>` for b64_* / libutil; wasix-libc has neither |
