import { inspect } from '../../../scripts/check-threaded-heap.mjs';

const FLOOR = 32;
const REFRESH = [0x41, 0x00, 0x40, 0x00, 0x1a];
const SIZE = [0x3f, 0x00];

function codeBodies(wasm) {
  let p = 8;
  const u32 = () => {
    let r = 0;
    let s = 0;
    let b;
    do {
      b = wasm[p++];
      r += (b & 0x7f) * 2 ** s;
      s += 7;
    } while (b & 0x80);
    return r;
  };
  while (p < wasm.length) {
    const id = wasm[p++];
    const size = u32();
    const end = p + size;
    if (id === 10) {
      const bodies = [];
      for (let n = u32(); n > 0; n--) {
        const len = u32();
        bodies.push(wasm.subarray(p, p + len));
        p += len;
      }
      if (p !== end) throw new Error(`the code section ends at ${p}, not ${end}`);
      return bodies;
    }
    p = end;
  }
  return [];
}

function count(body, seq) {
  let n = 0;
  for (let i = 0; i + seq.length <= body.length; i++) if (seq.every((x, j) => body[i + j] === x)) n++;
  return n;
}

export default async function (ctx) {
  const { assert } = ctx;
  const wasm = await ctx.readBytes(`/node_modules/${ctx.npmName}/bin/websocat.wasm`);
  assert.ok(wasm?.length > 1_000_000 && wasm.readUInt32LE(0) === 0x6d736100, `bin/websocat.wasm is installed: ${wasm?.length} bytes`);
  const mod = inspect(wasm);
  assert.equal(mod?.memory?.imported && mod.memory.shared, true, `websocat.wasm imports a shared memory, the threaded case 0004 is for: ${JSON.stringify(mod?.memory)}`);
  assert.ok(mod.fills > 0 && mod.copies > 0, `websocat.wasm has bulk-memory memory.fill and memory.copy: ${mod.fills} fills, ${mod.copies} copies`);
  const bodies = codeBodies(wasm);
  assert.ok(bodies.length > 1000, `websocat.wasm's code section has its function bodies: ${bodies.length}`);
  let sites = 0;
  let functions = 0;
  let unpaired = 0;
  for (const body of bodies) {
    const n = count(body, REFRESH);
    if (!n) continue;
    sites += n;
    functions++;
    if (!count(body, SIZE)) unpaired++;
  }
  console.log(`alloc-refresh: ${sites} sites of i32.const 0; memory.grow 0; drop in ${functions} of ${bodies.length} function bodies, ${unpaired} without memory.size`);
  assert.ok(sites >= FLOOR, `#1359 0004's allocator refresh is linked: ${sites} sites of i32.const 0; memory.grow 0; drop in bin/websocat.wasm, at least ${FLOOR} (4.0.0-alpha3-6: 58, -8: 67, -5 without 0004: 0)`);
  assert.equal(unpaired, 0, `each function with a refresh also reads memory.size, as scripts/rust-wasm-refresh-alloc.rs's seen() compares the block's end with it: ${unpaired} of ${functions} don't`);
}
