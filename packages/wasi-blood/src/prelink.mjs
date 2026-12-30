// Gives the runtime object its public names:  node prelink.mjs <in.o> <out.o>
//
// The input is `wasm-ld -r` of program.c, posix.c and the parts of wasi-libc
// they use. wasi-libc's open() and Blood's open() differ in flags, errno and
// struct layout, and both are in here. So every definition becomes local to
// the object, except the ones Blood calls: bloodc_<name>, which loses its
// prefix, and the names in PUBLIC. What stays undefined, Blood's own objects
// define; anything else there is an error.
import { readFileSync, writeFileSync } from "node:fs";

const PUBLIC = /^(blood_host_\w+|_start|getenv|printf|dprintf|snprintf|putchar|mem(?:cpy|move|set|cmp|chr)|strlen|strcmp|strtod|strtoll|strtoull)$/;
const FROM_BLOOD = /^(__blood_\w+|__main_argc_argv|malloc|free|calloc|realloc|__indirect_function_table|__stack_pointer|__(?:heap|data|stack|global)_\w+|__tls_base|__memory_base|__dso_handle)$/;
const LOCAL = 2, UNDEFINED = 0x10, EXPLICIT_NAME = 0x40, BINDING = 3;
const [FUNCTION, DATA, SECTION] = [0, 1, 3];

const [input, output] = process.argv.slice(2);
if (!output) throw new Error("usage: node prelink.mjs <in.o> <out.o>");
const bytes = readFileSync(input);
let at = 8;
const u32 = () => {
  let value = 0, shift = 0, byte;
  do {
    byte = bytes[at++];
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
  } while (byte & 0x80);
  return value;
};
const text = () => {
  const n = u32();
  at += n;
  return bytes.toString("utf8", at - n, at);
};
const leb = (value) => {
  const out = [];
  do {
    out.push((value % 128) | (value > 127 ? 0x80 : 0));
    value = Math.floor(value / 128);
  } while (value);
  return Buffer.from(out);
};
const named = (name) => Buffer.concat([leb(Buffer.byteLength(name)), Buffer.from(name)]);
const sized = (id, body) => Buffer.concat([Buffer.from([id]), leb(body.length), body]);

const made = [], strange = [];
function symbols() {
  const out = [];
  const count = u32();
  out.push(leb(count));
  for (let i = 0; i < count; i++) {
    const kind = bytes[at++];
    let flags = u32();
    if (kind === SECTION) {
      out.push(Buffer.from([kind]), leb(flags), leb(u32()));
      continue;
    }
    const index = kind === DATA ? null : u32();
    const undefinedHere = (flags & UNDEFINED) !== 0;
    if (kind !== DATA && undefinedHere && !(flags & EXPLICIT_NAME)) {
      out.push(Buffer.from([kind]), leb(flags), leb(index)); // named by its import
      continue;
    }
    let name = text();
    if (undefinedHere) {
      if (!FROM_BLOOD.test(name) && kind !== FUNCTION) strange.push(name);
    } else if ((flags & BINDING) !== LOCAL) {
      const shown = name.startsWith("bloodc_") ? name.slice(7) : PUBLIC.test(name) ? name : null;
      if (shown) made.push(name = shown);
      else flags = (flags & ~BINDING) | LOCAL;
    }
    out.push(Buffer.from([kind]), leb(flags));
    if (index !== null) out.push(leb(index));
    out.push(named(name));
    if (kind === DATA && !undefinedHere) out.push(leb(u32()), leb(u32()), leb(u32()));
  }
  return Buffer.concat(out);
}

const out = [bytes.subarray(0, 8)];
while (at < bytes.length) {
  const start = at;
  const id = bytes[at++];
  const size = u32();
  const end = at + size;
  if (id === 2) { // imports from env are the undefined functions
    for (let n = u32(); n; n--) {
      const module = text(), name = text(), kind = bytes[at++];
      if (kind === 0) u32();
      else if (kind === 1) at++, bytes[at++] & 1 ? (u32(), u32()) : u32();
      else if (kind === 2) bytes[at++] & 1 ? (u32(), u32()) : u32();
      else at += 2;
      if (module === "env" && kind === 0 && !FROM_BLOOD.test(name)) strange.push(name);
    }
  }
  if (id === 0 && text() === "linking") {
    const parts = [named("linking"), leb(u32())];
    while (at < end) {
      const type = bytes[at++];
      const length = u32();
      const stop = at + length;
      parts.push(sized(type, type === 8 ? symbols() : bytes.subarray(at, stop)));
      at = stop;
    }
    out.push(sized(0, Buffer.concat(parts)));
  } else {
    out.push(bytes.subarray(start, end));
  }
  at = end;
}
if (strange.length) throw new Error(`prelink: nothing defines ${[...new Set(strange)].join(", ")}`);
if (!made.includes("open") || !made.includes("_start")) throw new Error("prelink: no symbols found");
writeFileSync(output, Buffer.concat(out));
console.log(`prelink: PASS ${made.length} public names`);
