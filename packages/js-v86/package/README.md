# `@ai-ecoverse/js-v86`

[v86](https://github.com/copy/v86) for SLICC: an x86 PC emulator that runs as
WebAssembly inside the browser tab. Boot a Linux, DOS or other 32-bit system
from an ISO, a disk or floppy image, a Linux kernel or a saved state, type
into it, press keys, move the mouse, and read its screen and serial console.

```bash
pnpm add -g @ai-ecoverse/js-v86
v86 start -fda freedos722.img
v86 text
```

v86 emulates a 32-bit x86 CPU: use i386/i686 builds of an operating system,
never x86_64 ones. There is no hardware virtualisation, so expect a fraction
of native speed. Small guests (Buildroot, Alpine, FreeDOS, KolibriOS) work
best.

## Get an image

The package ships the BIOS (SeaBIOS) but no guest. Download one with `curl`,
for example from the images the [v86 demo](https://copy.sh/v86/) uses:

```bash
curl -o buildroot.bin https://i.copy.sh/buildroot-bzimage68.bin   # Linux with a shell on the serial port
curl -o freedos722.img https://i.copy.sh/freedos722.img            # FreeDOS floppy
curl -o kolibri.img https://i.copy.sh/kolibri.img                  # KolibriOS floppy
```

Alpine's 32-bit `alpine-virt-*-x86.iso` works too. These hosts send no CORS
headers, so in a plain browser tab the download needs a SLICC transport that
isn't bound by CORS (slicc-extension or a linked slicc-cli).

## Use it

```bash
v86 start -fda freedos722.img                     # floppy (prints the VM's pid)
v86 start -n linux -kernel buildroot.bin -m 64    # a Linux kernel image
v86 start -n alp -cdrom alpine-virt-x86.iso -m 256
v86 start -hda disk.img -boot c                   # a raw disk
v86 ls                                            # running VMs
v86 stop -n linux                                 # power off (--force kills it)
```

Each VM runs in a background process, so `ps` shows it and `kill` powers it
off. Every command takes `-n NAME` (default `vm0`). `v86 --help` lists all
the options: `-m` (MiB of RAM, default 128), `-cdrom`, `-hda`, `-hdb`,
`-fda`, `-boot a|c|d`, `-kernel`, `-initrd`, `-append`, `-state`, `-net`,
`-vga`, `-acpi`, `-bios` and `-vgabios`.

The VM doesn't take keyboard focus, so look, then act:

```bash
v86 text --wait 'login:' -t 120     # the text screen, after waiting for a match
v86 type 'root\n'                   # type text (\n is Enter)
v86 key ctrl-alt-del                # named keys and chords: enter, esc, f2, alt-tab, ...
v86 mouse move 20 -5                # relative pointer moves; click [left|middle|right]
v86 screenshot screen.png           # the screen as a PNG, graphics or text mode
v86 serial --send 'uname -a\n' --wait '# $'   # the serial console: what came back
v86 state save ready.bin            # the whole machine, to resume later
v86 start -n again -state ready.bin
```

`v86 text` is cheaper than a screenshot and greppable; use `screenshot` for
graphical guests. With `--send`, `v86 serial` prints what the guest wrote
after the send.

**Network.** `-net ne2k,relay=fetch` (or `virtio,relay=fetch`) gives the
guest plain HTTP on port 80. The VM is 192.168.86.100 and its router and DNS
are 192.168.86.1; a Linux guest gets them with `udhcpc`. Each request goes
through slicc-kernel's `fetch`, upgraded to https (http stays http only for
localhost), so it reaches what the page's network reaches. There is no raw
TCP or UDP, no other ports and no inbound connections.

## What doesn't work

- **Disks don't persist.** Writes to `-hda` or a floppy stay in the VM's
  memory; `v86 state save` keeps everything.
- **No `serve`.** Streaming the screen to a person needs a view in seven
  that doesn't exist yet. `v86 screenshot` and `v86 text` show the screen.
- **No `-fs9p`.** v86's 9p network filesystem loads over `XMLHttpRequest`,
  which slicc-kernel programs don't have.
- **No sound.** The speaker is off.
- A reload ends every VM; save a state first if you want to come back.
- `screenshot` needs a browser: on slicc-kernel's Node entry it refuses.

v86's records of running VMs are in `~/.local/state/v86/run`, or
`$XDG_RUNTIME_DIR/v86` when that is set; v86 refuses those directories
unless they are yours and only you can write them.

## About

v86 is by Fabian Hemmer and its contributors, BSD-2-Clause. This package
wraps `v86` from npm unchanged and adds the `v86` command, a slicc-kernel JS
program. The BIOS is v86's own build of SeaBIOS 1.16.2 (LGPL-3.0), shipped
with its source; THIRD-PARTY-NOTICES.md has every licence. Built by
[homescoop](https://github.com/ai-ecoverse/homescoop) for
[slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel).
