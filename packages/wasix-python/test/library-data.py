import bz2
import gzip
import hashlib
import io
import json
import lzma
import os
import random
import sqlite3
import sys
import tarfile
import zipfile
import zlib

STEP, WHERE = sys.argv[1:3]
RNG = random.Random(20261222)
TEXT = "".join(f"{i} {RNG.choice(['wasix', 'python', 'sqlite', 'zlib', 'größe', '日本語'])} {RNG.random():.12f}\n" for i in range(6000)).encode()
NOISE = RNG.randbytes(70000)
DATA = TEXT + NOISE + bytes(200000) + TEXT[:50000]
DICTIONARY = TEXT[1000:9000]
X86 = b"".join(b"\xe8" + (i * 97).to_bytes(4, "little") + b"\x55\x8b\xec" for i in range(4000))
RAW = {
    "lzma2-4k-dict": ([{"id": lzma.FILTER_LZMA2, "preset": 6, "dict_size": 4096}], DATA),
    "lzma2-1m-bt4": ([{"id": lzma.FILTER_LZMA2, "preset": 9, "dict_size": 1 << 20, "mf": lzma.MF_BT4}], DATA),
    "delta-lzma2": ([{"id": lzma.FILTER_DELTA, "dist": 4}, {"id": lzma.FILTER_LZMA2, "preset": 3}], DATA),
    "x86-lzma2": ([{"id": lzma.FILTER_X86}, {"id": lzma.FILTER_LZMA2, "preset": 3}], X86),
    "lzma1": ([{"id": lzma.FILTER_LZMA1, "preset": 3}], DATA),
}
NAMES = [f"note-{i:03d}" for i in range(300)]


def path(name):
    return os.path.join(WHERE, name)


def save(name, data):
    with open(path(name), "wb") as f:
        f.write(data)


def load(name):
    with open(path(name), "rb") as f:
        return f.read()


def pieces(data, size):
    return [data[i:i + size] for i in range(0, len(data), size)]


def flushed(data):
    c = zlib.compressobj(6)
    out = []
    for i, piece in enumerate(pieces(data, 20011)):
        out += [c.compress(piece), c.flush(zlib.Z_FULL_FLUSH if i % 3 == 0 else zlib.Z_SYNC_FLUSH)]
    return b"".join(out) + c.flush()


def write_streams():
    for level in (0, 1, 6, 9):
        save(f"zlib-{level}", zlib.compress(DATA, level))
    for name, strategy in (("filtered", zlib.Z_FILTERED), ("huffman", zlib.Z_HUFFMAN_ONLY), ("rle", zlib.Z_RLE), ("fixed", zlib.Z_FIXED)):
        c = zlib.compressobj(6, zlib.DEFLATED, -15, 8, strategy)
        save(f"deflate-{name}", c.compress(DATA) + c.flush())
    c = zlib.compressobj(9, zlib.DEFLATED, 9, 1)
    save("zlib-512-window", c.compress(DATA) + c.flush())
    c = zlib.compressobj(6, zdict=DICTIONARY)
    save("zlib-dictionary", c.compress(DATA) + c.flush())
    save("zlib-flushes", flushed(DATA))
    with gzip.open(path("two.gz"), "wb") as f:
        f.write(DATA[:100000])
    with gzip.open(path("two.gz"), "ab", 1) as f:
        f.write(DATA[100000:])
    for name, check in (("none", lzma.CHECK_NONE), ("crc32", lzma.CHECK_CRC32), ("crc64", lzma.CHECK_CRC64), ("sha256", lzma.CHECK_SHA256)):
        save(f"{name}.xz", lzma.compress(DATA, check=check))
    save("two.xz", lzma.compress(DATA[:100000]) + lzma.compress(DATA[100000:], preset=0))
    save("alone.lzma", lzma.compress(DATA, format=lzma.FORMAT_ALONE))
    for name, (filters, data) in RAW.items():
        save(f"{name}.raw", lzma.compress(data, format=lzma.FORMAT_RAW, filters=filters))
    save("data.bz2", bz2.compress(DATA))
    with zipfile.ZipFile(path("all.zip"), "w") as z:
        for name, method in (("stored", zipfile.ZIP_STORED), ("deflated", zipfile.ZIP_DEFLATED), ("bzip2", zipfile.ZIP_BZIP2), ("lzma", zipfile.ZIP_LZMA)):
            z.writestr(name, DATA, method)
    for kind in ("gz", "xz", "bz2"):
        with tarfile.open(path(f"tree.tar.{kind}"), f"w:{kind}") as t:
            info = tarfile.TarInfo("dir/größe.txt")
            info.size = len(DATA)
            t.addfile(info, io.BytesIO(DATA))


def read_streams():
    good = {}
    for level in (0, 1, 6, 9):
        good[f"zlib-{level}"] = zlib.decompress(load(f"zlib-{level}")) == DATA
    for name in ("filtered", "huffman", "rle", "fixed"):
        good[f"deflate-{name}"] = zlib.decompress(load(f"deflate-{name}"), -15) == DATA
    good["zlib-512-window"] = zlib.decompress(load("zlib-512-window"), 9) == DATA
    good["zlib-dictionary"] = zlib.decompressobj(zdict=DICTIONARY).decompress(load("zlib-dictionary")) == DATA
    d = zlib.decompressobj()
    out = b"".join(d.decompress(p) for p in pieces(load("zlib-flushes"), 777)) + d.flush()
    good["zlib-flushes"] = out == DATA and d.eof
    d = zlib.decompressobj()
    out, rest = [], load("zlib-6")
    while not d.eof:
        out.append(d.decompress(rest, 4099))
        rest = d.unconsumed_tail
    good["zlib-max-length"] = b"".join(out) == DATA
    with gzip.open(path("two.gz")) as f:
        good["two.gz"] = b"".join(iter(lambda: f.read(8191), b"")) == DATA
    for name in ("none.xz", "crc32.xz", "crc64.xz", "sha256.xz", "two.xz", "alone.lzma"):
        good[name] = lzma.decompress(load(name)) == DATA
        with lzma.open(path(name)) as f:
            good[f"{name} file"] = b"".join(iter(lambda: f.read(8191), b"")) == DATA
    d = lzma.LZMADecompressor()
    good["alone.lzma bytes"] = b"".join(d.decompress(p) for p in pieces(load("alone.lzma"), 1)) == DATA and d.eof
    for name, (filters, data) in RAW.items():
        good[f"{name}.raw"] = lzma.decompress(load(f"{name}.raw"), format=lzma.FORMAT_RAW, filters=filters) == data
    good["data.bz2"] = bz2.decompress(load("data.bz2")) == DATA
    with zipfile.ZipFile(path("all.zip")) as z:
        good["all.zip"] = z.testzip() is None and all(z.read(n) == DATA for n in z.namelist()) and len(z.namelist()) == 4
    for kind in ("gz", "xz", "bz2"):
        with tarfile.open(path(f"tree.tar.{kind}")) as t:
            good[f"tree.tar.{kind}"] = t.extractfile("dir/größe.txt").read() == DATA
    return good


def connect(name="notes.db"):
    db = sqlite3.connect(path(name))
    db.execute("pragma foreign_keys=on")
    return db


def body(i):
    return f"{NAMES[i % 300]} {'wasix' if i % 3 else 'python'} größe {i * i}"


def write_databases():
    db = connect()
    db.executescript("""
        pragma user_version=7;
        create table note(id integer primary key, name text unique, body text, data blob, doc text check(json_valid(doc)),
          size int generated always as (length(body)) stored, big int);
        create index note_doc on note(doc ->> '$.tag');
        create index note_even on note(name) where id % 2 = 0;
        create table tag(name text, note int references note(id) on delete cascade, primary key(name, note)) without rowid;
        create table packed(id integer primary key, doc blob);
        create virtual table words using fts5(name, body, content='note', content_rowid='id', prefix='2 3');
        create virtual table plain using fts5(body, detail=none, tokenize='trigram');
        create virtual table box using rtree(id, x0, x1, y0, y1);
        create trigger note_insert after insert on note begin insert into words(rowid, name, body) values(new.id, new.name, new.body); end;
        create trigger note_delete after delete on note begin insert into words(words, rowid, name, body) values('delete', old.id, old.name, old.body); end;
        create view tagged as select note.name, tag.name as tag from note join tag on tag.note = note.id;
    """)
    with db:
        for i in range(300):
            doc = json.dumps({"tag": f"t{i % 7}", "list": [i, i / 4, None], "größe": {"n": i}}, ensure_ascii=False)
            db.execute("insert into note(id, name, body, data, doc, big) values(?, ?, ?, ?, ?, ?)", (i + 1, NAMES[i], body(i), NOISE[i:i * 9], doc, 2**62 + i))
            db.execute("insert into tag values(?, ?)", (f"t{i % 7}", i + 1))
            db.execute("insert into packed values(?, jsonb(?))", (i + 1, doc))
            db.execute("insert into plain(rowid, body) values(?, ?)", (i + 1, body(i)))
            db.execute("insert into box values(?, ?, ?, ?, ?)", (i + 1, i, i + 1.5, -i, -i + 0.5))
    db.close()
    db = connect("hot.db")
    db.execute("create table t(id integer primary key, v blob)")
    with db:
        db.executemany("insert into t values(?, ?)", ((i, bytes([i % 251]) * 3000) for i in range(400)))
    db.close()
    if os.path.exists(path("hot.db-journal")):
        raise SystemExit("hot.db-journal is left after a commit")


def crash():
    db = connect("hot.db")
    db.execute("pragma cache_size=5")
    db.execute("begin immediate")
    db.execute("update t set v = zeroblob(3000)")
    db.execute("delete from t where id % 2")
    if not os.path.getsize(path("hot.db-journal")):
        raise SystemExit("hot.db-journal is empty")
    os._exit(9)


def digest(rows):
    return hashlib.sha256(repr(list(rows)).encode()).hexdigest()


def look(db):
    one = lambda sql, *a: db.execute(sql, a).fetchone()[0]
    db.execute("insert into words(words, rank) values('integrity-check', 1)")
    db.execute("insert into plain(plain) values('integrity-check')")
    db.commit()
    return {
        "integrity": one("pragma integrity_check"),
        "quick": one("pragma quick_check"),
        "foreign": db.execute("pragma foreign_key_check").fetchall(),
        "rtree": one("select rtreecheck('box')"),
        "user_version": one("pragma user_version"),
        "journal": one("pragma journal_mode"),
        "wal": one("pragma journal_mode=wal"),
        "notes": one("select count(*) from note"),
        "content": digest(db.execute("select * from note order by id")),
        "big": one("select max(big) from note"),
        "tags": db.execute("select tag, count(*) from tagged group by tag order by tag").fetchall(),
        "json": db.execute("select id, doc ->> '$.list[1]', doc -> '$.größe' from note where doc ->> '$.tag' = 't3' order by id limit 4").fetchall(),
        "jsonb": [one("select count(*) from packed where json_valid(doc, 8)"), one("select json(doc) from packed where id = 5"), one("select sum(doc ->> '$.größe.n') from packed")],
        "tree": one("select count(*) from note, json_tree(note.doc) where json_tree.type = 'null'"),
        "words": [one("select count(*) from words where words match 'wasix'"), one("select count(*) from words where words match 'gro*'"), db.execute("select rowid, highlight(words, 1, '<', '>') from words where words match 'name:\"note 006\" AND body:python'").fetchall(), db.execute("select rowid from words where words match 'python' order by bm25(words), rowid limit 5").fetchall()],
        "trigram": one("select count(*) from plain where plain match 'pyt'"),
        "box": db.execute("select id from box where x0 >= 10 and x1 <= 15 and y1 < -9 order by id").fetchall(),
        "partial": one("select count(*) from note indexed by note_even where id % 2 = 0 and name > 'note-100'"),
    }


def change():
    db = connect()
    with db:
        db.execute("delete from note where id % 5 = 0")
        for i in range(300, 360):
            db.execute("insert into note(id, name, body, data, doc, big) values(?, ?, ?, ?, ?, ?)", (i + 1, f"new-{i}", body(i), NOISE[:i], json.dumps({"tag": "t3", "list": [i, i / 4, None], "größe": {"n": i}}, ensure_ascii=False), -i))
        db.execute("update packed set doc = jsonb_set(doc, '$.größe.n', 1000 + id) where id > 200")
        db.execute("delete from plain where rowid <= 50")
        db.execute("insert into plain(plain) values('optimize')")
        db.execute("insert into words(words, rank) values('merge', 200)")
        db.execute("update box set x0 = x0 + 1 where id < 100")
        db.execute("delete from box where id between 200 and 220")
        db.execute("alter table tag add column added text default 'later'")
    db.execute("reindex")
    db.execute("vacuum")
    db.close()


def hot():
    before = os.path.exists(path("hot.db-journal"))
    db = connect("hot.db")
    rows = db.execute("select id, v from t order by id").fetchall()
    return {
        "journal before": before,
        "rows": rows == [(i, bytes([i % 251]) * 3000) for i in range(400)],
        "integrity": db.execute("pragma integrity_check").fetchone()[0],
        "journal after": os.path.exists(path("hot.db-journal")),
    }


def wal_file():
    data = bytearray(load("notes.db"))
    data[18:20] = b"\x02\x02"
    save("wal.db", data)
    try:
        return str(sqlite3.connect(path("wal.db")).execute("select count(*) from note").fetchone())
    except sqlite3.DatabaseError as e:
        return f"{e.sqlite_errorname}: {e}"


if STEP == "write":
    write_streams()
    write_databases()
    print(json.dumps({"versions": [sqlite3.sqlite_version, zlib.ZLIB_RUNTIME_VERSION]}))
elif STEP == "crash":
    crash()
elif STEP == "read":
    print(json.dumps({"versions": [sqlite3.sqlite_version, zlib.ZLIB_RUNTIME_VERSION], "streams": read_streams(), "hot": hot(), "wal file": wal_file(), "notes": look(connect())}, ensure_ascii=False))
elif STEP == "change":
    change()
elif STEP == "look":
    print(json.dumps({"notes": look(connect())}, ensure_ascii=False))
else:
    raise SystemExit(f"unknown step {STEP}")
