const SLOTS = 65536;
const HOT = 256;
const BATCH = 8;
const ENTRIES = 512;
const INVALIDATIONS = 64;
const ALL = 0xffffffffffffffffn;
const HELPERS = ['jit_slow_load', 'jit_slow_store', 'jit_slow_load_v128', 'jit_slow_store_v128', 'jit_interp_one', 'jit_dc_zva', 'jit_tlb_refill'];

export function jit(wasm) {
  const { memory, __indirect_function_table: table } = wasm;
  const base = table.grow(SLOTS);
  const [request, gone, entries] = [32, INVALIDATIONS * 8, ENTRIES * 4].map((size) => wasm.wasm_alloc(size) >>> 0);
  const env = { memory, jit_table: table, ...Object.fromEntries(HELPERS.map((name) => [name, wasm[name]])) };
  const pages = new Map();
  const free = [];
  let next = base;
  let compiled = 0;
  const release = (slot) => {
    table.set(slot, null);
    free.push(slot);
  };
  const forget = (pa) => {
    pages.get(pa)?.slots.forEach(release);
    pages.delete(pa);
  };
  const sameHalf = (page, va) => (page.va ^ va) >> 55n === 0n;
  const compile = (pa, va, offset) => {
    new Uint32Array(memory.buffer, entries, 1)[0] = offset;
    const size = wasm.vm_kirito_compile_page(pa, va, entries, 1, 0, 0) | 0;
    if (size <= 0) return;
    const bytes = new Uint8Array(memory.buffer, wasm.vm_kirito_out_ptr() >>> 0, size).slice();
    const count = Math.min(ENTRIES, wasm.vm_kirito_entries_len() >>> 0);
    const offsets = new Uint32Array(memory.buffer, wasm.vm_kirito_entries_ptr() >>> 0, count).slice();
    const hash = wasm.vm_kirito_page_hash();
    const { run } = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env }).exports;
    const slot = next < base + SLOTS ? next++ : free.shift();
    if (!slot) return;
    table.set(slot, run);
    new Uint32Array(memory.buffer, entries, count).set(offsets);
    if (wasm.vm_jit_register_compiled_page_entries(pa, va, slot, count ? entries : 0, count, hash) !== 0) return release(slot);
    if (pages.has(pa) && !sameHalf(pages.get(pa), va)) forget(pa);
    const page = pages.get(pa) ?? { va, offsets: new Set(), slots: [] };
    pages.set(pa, page);
    for (const at of [offset, ...offsets]) page.offsets.add(at);
    page.slots.push(slot);
    compiled++;
  };
  return {
    compiled: () => compiled,
    start() {
      if (wasm.vm_jit_init(base, SLOTS, HOT) !== 0) throw new Error('kido: vm_jit_init failed');
    },
    poll() {
      const count = wasm.vm_jit_poll_invalidations(gone, INVALIDATIONS) | 0;
      for (const pa of count > 0 ? [...new BigUint64Array(memory.buffer, gone, count)] : []) {
        if (pa === ALL) for (const each of [...pages.keys()]) forget(each);
        else forget(pa);
      }
      for (let i = 0; i < BATCH; i++) {
        if ((wasm.vm_jit_poll_compile_request(request, request + 8, request + 16, request + 20) | 0) <= 0) return;
        const view = new DataView(memory.buffer, request, 24);
        const [pa, va] = [view.getBigUint64(0, true), view.getBigUint64(8, true)];
        const offset = Number(va & 0xffcn);
        const page = pages.get(pa);
        if (!view.getUint32(16, true) || !view.getUint32(20, true) || (page && sameHalf(page, va) && page.offsets.has(offset))) continue;
        compile(pa, va, offset);
      }
    },
  };
}
