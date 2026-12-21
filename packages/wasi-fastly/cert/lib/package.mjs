import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

const octal = (value, width) => `${value.toString(8).padStart(width - 1, '0')}\0`

function entry (name, body) {
  const dir = name.endsWith('/')
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  header.write(octal(dir ? 0o755 : 0o644, 8), 100, 'latin1')
  header.write(octal(0, 8), 108, 'latin1')
  header.write(octal(0, 8), 116, 'latin1')
  header.write(octal(body.length, 12), 124, 'latin1')
  header.write(octal(1767225600, 12), 136, 'latin1')
  header.write(' '.repeat(8), 148, 'latin1')
  header.write(dir ? '5' : '0', 156, 'latin1')
  header.write('ustar\u000000', 257, 'latin1')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)])
}

export function noise (size, seed = 0x9e3779b9) {
  const bytes = Buffer.alloc(size)
  let x = seed >>> 0
  for (let i = 0; i < size; i++) {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    bytes[i] = i < 256 ? i : x & 0xff
  }
  return bytes
}

export function computePackage (name, files) {
  const entries = Object.entries(files).map(([path, body]) => [`${name}/${path}`, Buffer.from(body)])
  const dirs = [...new Set(entries.flatMap(([path]) => path.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`)))]
  const tar = Buffer.concat([...dirs.map(dir => entry(dir, Buffer.alloc(0))), ...entries.map(([path, body]) => entry(path, body)), Buffer.alloc(1024)])
  const hash = createHash('sha512')
  for (const [, body] of [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) hash.update(body)
  return { tarball: gzipSync(tar, { level: 9 }), filesHash: hash.digest('hex') }
}

export function multipart (type, raw) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/.exec(type)
  if (!m) throw new Error(`no multipart boundary in ${type}`)
  const delimiter = Buffer.from(`--${m[1] ?? m[2]}`)
  const parts = []
  let at = raw.indexOf(delimiter)
  while (at >= 0) {
    const start = at + delimiter.length
    if (raw.subarray(start, start + 2).toString('latin1') === '--') break
    const next = raw.indexOf(delimiter, start)
    if (next < 0) throw new Error('an unterminated multipart body')
    const part = raw.subarray(start + 2, next - 2)
    const split = part.indexOf('\r\n\r\n')
    parts.push({ head: part.subarray(0, split).toString('latin1'), body: part.subarray(split + 4) })
    at = next
  }
  return parts
}
