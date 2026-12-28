export const ENGINE = '/node_modules/@ai-ecoverse/wasm-boxedwine/engine/';
export const ZIP = 'node_modules/@ai-ecoverse/boxedwine-fs/fs/TinyCore15Wine11.0-web.zip';
export const ENV = [
  'HOME=/home/username',
  'USER=username',
  'PATH=/bin:/usr/bin:/usr/local/bin:/opt/wine/bin',
  'WINEDEBUG=-all',
  'WINELOADERNOEXEC=1',
  'WINEDLLOVERRIDES=winemenubuilder.exe=d',
  'LANG=en_US.UTF-8',
  'DISPLAY=:0',
];

function worker() {
  const stub = (name) => {
    const props = {};
    const none = new Set(['currentScript', 'then', 'pointerLockElement', 'fullscreenElement']);
    return new Proxy(() => stub(`${name}()`), {
      get(target, key) {
        if (key === Symbol.toPrimitive) return () => 0;
        if (typeof key === 'symbol' || none.has(key)) return undefined;
        if (!(key in props)) props[key] = stub(`${name}.${String(key)}`);
        return props[key];
      },
      set(target, key, value) {
        props[key] = value;
        return true;
      },
      construct: () => stub(`new ${name}`),
    });
  };
  const queue = [];
  const channel = new MessageChannel();
  channel.port1.onmessage = () => queue.shift()?.();
  globalThis.setImmediate ??= (run) => {
    queue.push(run);
    channel.port2.postMessage(0);
  };
  globalThis.screen ??= { width: 1024, height: 768 };
  globalThis.document ??= stub('document');
  globalThis.window ??= globalThis;
  globalThis.AudioContext ??= class {
    sampleRate = 44100;
    state = 'running';
    destination = {};
    resume() {
      return Promise.resolve();
    }
    createScriptProcessor() {
      return { connect() {}, disconnect() {} };
    }
  };
  const cstrings = (list) => {
    const parts = list.map((value) => new TextEncoder().encode(`${value}\0`));
    const ptr = Module._malloc(parts.reduce((n, part) => n + part.length, 0) + 1);
    let at = ptr;
    for (const part of parts) {
      Module.HEAPU8.set(part, at);
      at += part.length;
    }
    Module.HEAPU8[at] = 0;
    return ptr;
  };
  const bytes = (data) => {
    const ptr = Module._malloc(data.length + 1);
    Module.HEAPU8.set(data, ptr);
    return ptr;
  };
  const net = { connects: [], sawNet: false, sawHeap: false };
  const transport = {
    socket(domain, type, protocol) {
      net.sawNet = typeof this.net?.allocateSocket === 'function';
      net.sawHeap = this.heap?.() instanceof Uint8Array;
      return this.net.allocateSocket(domain, type, protocol);
    },
    connect(handle, ipv4, port) {
      net.connects.push({ ip: [ipv4 & 255, (ipv4 >>> 8) & 255, (ipv4 >>> 16) & 255, ipv4 >>> 24].join('.'), port });
      return -111;
    },
    close: () => 0,
  };
  let reads = 0;
  const readBlob = FileReaderSync.prototype.readAsArrayBuffer;
  FileReaderSync.prototype.readAsArrayBuffer = function (blob) {
    reads++;
    return readBlob.call(this, blob);
  };
  const runs = new Map();
  let Module;
  onmessage = async ({ data }) => {
    if (data.type === 'boot') {
      const root = await navigator.storage.getDirectory();
      let dir = root;
      const parts = data.zip.split('/');
      const name = parts.pop();
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const zip = await (await dir.getFileHandle(name)).getFile();
      const began = performance.now();
      Module = globalThis.Module = {
        arguments: ['-root', '/root', '-zip', `/zips/${zip.name}`, '-novideo', '-nosound', '/opt/wine/bin/wineserver', '-p', '-f'],
        locateFile: (path) => `${data.engine}${path}`,
        print: (line) => postMessage({ type: 'log', line: String(line) }),
        printErr: (line) => postMessage({ type: 'log', line: String(line) }),
        boxedwineNetworking: { enabled: true, transport },
        boxedwineHost: {
          output(id, fd, chunk) {
            runs.get(id)[fd].push(...chunk);
          },
          exit(id, code, signal) {
            const run = runs.get(id);
            runs.delete(id);
            const text = (list) => new TextDecoder().decode(Uint8Array.from(list));
            postMessage({ type: 'exit', id, code, signal, stdout: text(run[1]), stderr: text(run[2]), ms: Math.round(performance.now() - run.at), net });
          },
        },
        preRun: [() => {
          Module.FS.mkdir('/zips');
          Module.FS.mount(Module.WORKERFS, { files: [zip] }, '/zips');
          Module.FS.mkdirTree('/root');
        }],
        onRuntimeInitialized: () => setTimeout(() => postMessage({ type: 'ready', ms: Math.round(performance.now() - began), size: zip.size, reads }), 0),
        onAbort: (what) => postMessage({ type: 'abort', what: String(what) }),
      };
      importScripts(`${data.engine}boxedwine.js`);
      return;
    }
    if (data.type === 'spawn') {
      const fresh = !runs.has(data.id);
      if (fresh) runs.set(data.id, { 1: [], 2: [], at: performance.now() });
      const c = cstrings([data.cwd]);
      const a = cstrings(data.argv);
      const e = cstrings(data.env);
      const pid = Module._boxedwine_host_spawn(data.id, c, a, data.argv.length, e, data.env.length);
      for (const p of [c, a, e]) Module._free(p);
      if (pid < 0 && fresh) runs.delete(data.id);
      postMessage({ type: 'spawned', id: data.id, pid });
      return;
    }
    if (data.type === 'input') {
      const content = new TextEncoder().encode(data.text);
      const p = bytes(content);
      Module._boxedwine_host_input(data.id, p, content.length);
      Module._free(p);
      return;
    }
    if (data.type === 'end') return Module._boxedwine_host_end_input(data.id);
    if (data.type === 'kill') return postMessage({ type: 'killed', id: data.id, result: Module._boxedwine_host_kill(data.id, data.signal) });
    if (data.type === 'write') {
      const path = cstrings([data.path]);
      const content = typeof data.text === 'string' ? new TextEncoder().encode(data.text) : Uint8Array.from(data.text);
      const p = bytes(content);
      const result = Module._boxedwine_host_write(path, p, content.length);
      Module._free(p);
      Module._free(path);
      postMessage({ type: 'wrote', path: data.path, result });
    }
  };
}

export async function boot(ctx) {
  const ready = await ctx.page.evaluate(async (src, engine, zip) => {
    const url = URL.createObjectURL(new Blob([`(${src})()`], { type: 'text/javascript' }));
    const w = new Worker(url);
    const waiting = new Map();
    const log = [];
    const fail = (data) => {
      for (const all of waiting.values()) for (const resolve of all) resolve({ ...data, log: log.slice(-40) });
      waiting.clear();
    };
    w.onerror = (event) => fail({ type: 'error', message: event.message ?? String(event) });
    w.onmessage = ({ data }) => {
      if (data.type === 'log') {
        log.push(data.line);
        return;
      }
      const key = data.type === 'exit' ? `exit:${data.id}` : data.type === 'spawned' ? `spawned:${data.id}` : data.type === 'killed' ? `killed:${data.id}` : data.type;
      const list = waiting.get(key) ?? [];
      waiting.delete(key);
      for (const resolve of list) resolve(data);
      if (data.type === 'abort') fail(data);
    };
    window.boxedwineCert = {
      post: (message) => w.postMessage(message),
      next: (key, ms = 240000) =>
        new Promise((resolve) => {
          waiting.set(key, [...(waiting.get(key) ?? []), resolve]);
          setTimeout(() => resolve({ type: 'timeout', key, log: log.slice(-40) }), ms);
        }),
    };
    const booted = window.boxedwineCert.next('ready');
    w.postMessage({ type: 'boot', engine: new URL(engine, location.href).href, zip });
    return booted;
  }, worker.toString(), ENGINE, ZIP);
  ctx.assert.equal(ready.type, 'ready', `the engine boots from the zip in OPFS: ${JSON.stringify(ready)}`);
  return ready;
}

let nextId = 1;

export async function spawn(ctx, argv, { cwd = '/home/username', env = ENV, input, end = input !== undefined, kill } = {}) {
  const id = nextId++;
  return ctx.page.evaluate(async (o) => {
    const cert = window.boxedwineCert;
    const spawned = cert.next(`spawned:${o.id}`);
    const exited = cert.next(`exit:${o.id}`);
    cert.post({ type: 'spawn', id: o.id, argv: o.argv, cwd: o.cwd, env: o.env });
    const answer = await spawned;
    if (answer.type !== 'spawned') return answer;
    const { pid } = answer;
    if (pid < 0) return { pid };
    if (o.input !== undefined) cert.post({ type: 'input', id: o.id, text: o.input });
    if (o.end) cert.post({ type: 'end', id: o.id });
    let killed;
    if (o.kill) {
      await new Promise((resolve) => setTimeout(resolve, o.kill.afterMs));
      const answer = cert.next(`killed:${o.id}`);
      cert.post({ type: 'kill', id: o.id, signal: o.kill.signal });
      killed = (await answer).result;
    }
    return { pid, killed, ...(await exited) };
  }, { id, argv, cwd, env, input, end, kill });
}

export async function write(ctx, path, text) {
  return ctx.page.evaluate(async (p, t) => {
    const answer = window.boxedwineCert.next('wrote');
    window.boxedwineCert.post({ type: 'write', path: p, text: t });
    return (await answer).result;
  }, path, text);
}

export async function spawnRaw(ctx, id, argv) {
  return ctx.page.evaluate(async (o) => {
    const answer = window.boxedwineCert.next(`spawned:${o.id}`);
    window.boxedwineCert.post({ type: 'spawn', id: o.id, argv: o.argv, cwd: '/', env: [] });
    return (await answer).pid;
  }, { id, argv });
}
