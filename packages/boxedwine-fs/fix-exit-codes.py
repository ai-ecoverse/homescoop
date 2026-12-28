import struct
import sys
import zipfile
import zlib

MEMBER = 'opt/wine/lib/wine/i386-unix/wldap32.dll.so'
DT_FINI_ARRAYSZ = 28


def fixed(elf):
    out = bytearray(elf)
    start, = struct.unpack_from('<I', elf, 28)
    size, count = struct.unpack_from('<HH', elf, 42)
    headers = [struct.unpack_from('<8I', elf, start + i * size) for i in range(count)]
    dynamic = next(h for h in headers if h[0] == 2)
    found = []
    for at in range(dynamic[1], dynamic[1] + dynamic[4], 8):
        tag, value = struct.unpack_from('<2I', elf, at)
        if tag == DT_FINI_ARRAYSZ:
            found.append((at + 4, value))
    if len(found) != 1 or found[0][1] != 8:
        sys.exit(f'boxedwine-fs: {MEMBER} does not have two destructors: {found}')
    struct.pack_into('<I', out, found[0][0], 4)
    return bytes(out)


def main(path):
    with zipfile.ZipFile(path) as z:
        info = z.getinfo(MEMBER)
        data = fixed(z.read(info))
        directory = z.start_dir
        entries = z.infolist()
    raw = open(path, 'rb').read()
    at = info.header_offset
    names = struct.unpack_from('<HH', raw, at + 26)
    end = at + 30 + sum(names) + info.compress_size
    flags, = struct.unpack_from('<H', raw, at + 6)
    if flags & 8 or raw[at:at + 4] != b'PK\x03\x04':
        sys.exit(f'boxedwine-fs: {MEMBER} has an unexpected header')
    crc = zlib.crc32(data)
    local = bytearray(raw[at:at + 30 + sum(names)])
    struct.pack_into('<H', local, 8, 0)
    struct.pack_into('<3I', local, 14, crc, len(data), len(data))
    moved = len(local) + len(data) - (end - at)
    tail = bytearray(raw[directory:])
    pos = 0
    for _ in entries:
        if tail[pos:pos + 4] != b'PK\x01\x02':
            sys.exit('boxedwine-fs: the central directory is not where it should be')
        n, e, c = struct.unpack_from('<3H', tail, pos + 28)
        offset, = struct.unpack_from('<I', tail, pos + 42)
        if offset == at:
            struct.pack_into('<H', tail, pos + 10, 0)
            struct.pack_into('<3I', tail, pos + 16, crc, len(data), len(data))
        elif offset > at:
            struct.pack_into('<I', tail, pos + 42, offset + moved)
        pos += 46 + n + e + c
    if tail[pos:pos + 4] != b'PK\x05\x06':
        sys.exit('boxedwine-fs: expected the end of the central directory')
    struct.pack_into('<I', tail, pos + 16, directory + moved)
    with open(path, 'wb') as out:
        out.write(raw[:at] + local + data + raw[end:directory] + tail)
    with zipfile.ZipFile(path) as z:
        if z.read(MEMBER) != data or z.testzip():
            sys.exit('boxedwine-fs: the changed zip is broken')


main(sys.argv[1])
