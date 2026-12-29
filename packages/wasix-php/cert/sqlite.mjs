/**
 * SQLite (3.55, built by build.sh) through the sqlite3 and pdo_sqlite
 * extensions: a database file, prepared statements, transactions and
 * rollback, FTS5, JSON and math functions, blobs, and a second process
 * reading what the first committed (rollback journal; WAL is compiled out).
 */
import { php, phpOk } from './lib/php.mjs';

export default async function (ctx) {
  const { assert, run } = ctx;
  await run(['rm', '-rf', '/tmp/sqlite-cert'], { cwd: '/tmp' });
  await run(['mkdir', '-p', '/tmp/sqlite-cert'], { cwd: '/tmp' });
  const out = await phpOk(ctx, `<?php
echo SQLite3::version()["versionString"], "|", PDO::getAvailableDrivers()[0], "\\n";
$db = new SQLite3("/tmp/sqlite-cert/a.db");
$db->exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL, data BLOB)");
$st = $db->prepare("INSERT INTO t (name, score, data) VALUES (:n, :s, :d)");
foreach (["alpha" => 1.5, "beta" => 2.25, "gamma" => 3.0] as $n => $s) { $st->bindValue(":n", $n); $st->bindValue(":s", $s); $st->bindValue(":d", "\\x00\\x01$n", SQLITE3_BLOB); $st->execute(); }
echo $db->querySingle("SELECT COUNT(*) FROM t"), "|", $db->querySingle("SELECT group_concat(name, ',') FROM t ORDER BY id"), "|", $db->querySingle("SELECT sum(score) FROM t"), "|", strlen($db->querySingle("SELECT data FROM t WHERE name = 'beta'")), "\\n";
$db->exec("BEGIN"); $db->exec("DELETE FROM t"); $db->exec("ROLLBACK"); echo $db->querySingle("SELECT COUNT(*) FROM t"), "\\n";
echo $db->querySingle("SELECT json_extract('{\\"a\\":[1,2,{\\"b\\":3}]}', '$.a[2].b')"), "|", $db->querySingle("SELECT round(sqrt(2), 6)"), "|", $db->querySingle("PRAGMA journal_mode"), "\\n";
$db->exec("CREATE VIRTUAL TABLE docs USING fts5(body)"); $db->exec("INSERT INTO docs VALUES ('php runs in the browser'), ('perl too'), ('so does ruby')");
echo $db->querySingle("SELECT body FROM docs WHERE docs MATCH 'browser'"), "\\n";
$db->close();
$pdo = new PDO("sqlite:/tmp/sqlite-cert/a.db", null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$q = $pdo->prepare("SELECT name, score FROM t WHERE score > ? ORDER BY score DESC"); $q->execute([2]);
echo json_encode($q->fetchAll(PDO::FETCH_KEY_PAIR)), "\\n";
$pdo->beginTransaction(); $pdo->exec("INSERT INTO t (name, score) VALUES ('delta', 4)"); $pdo->commit();
try { $pdo->exec("INSERT INTO nope VALUES (1)"); } catch (PDOException $e) { echo "PDOException ", $e->getCode(), ": ", $e->getMessage(), "\\n"; }
$mem = new PDO("sqlite::memory:"); $mem->exec("CREATE TABLE m (x)"); $mem->exec("WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 100000) INSERT INTO m SELECT n FROM c");
echo $mem->query("SELECT sum(x) FROM m")->fetchColumn(), "\\n";
`);
  assert.equal(out, [
    '3.55.0|sqlite',
    '3|alpha,beta,gamma|6.75|6',
    '3',
    '3|1.414214|delete',
    'php runs in the browser',
    '{"gamma":3,"beta":2.25}',
    'PDOException HY000: SQLSTATE[HY000]: General error: 1 no such table: nope',
    '5000050000',
    '',
  ].join('\n'));
  // Another process sees the committed row.
  assert.equal((await run(['php', '-r', 'echo (new SQLite3("/tmp/sqlite-cert/a.db", SQLITE3_OPEN_READONLY))->querySingle("SELECT name FROM t WHERE score = 4"), "\\n";'], { cwd: '/tmp' })).stdout, 'delta\n');

  assert.equal(await phpOk(ctx, `<?php $db = new PDO("sqlite::memory:"); $db->exec("CREATE VIRTUAL TABLE docs USING fts5(body)"); $db->exec("INSERT INTO docs VALUES ('a row')"); echo $db->query("SELECT typeof(docs) FROM docs")->fetchColumn();`), 'null', "FTS5 has upstream's fixes (packages/sqlite3/fts5-cve-fixes.patch)");
  const sources = await ctx.read('/node_modules/@ai-ecoverse/wasix-php/SOURCES.md');
  for (const cve of ['CVE-2026-161338', 'CVE-2026-161339']) assert.ok(sources.includes(cve), `SOURCES.md names upstream's fix for ${cve}`);

  const ms = Number(await phpOk(ctx, `<?php $db = new PDO("sqlite::memory:"); $db->exec("CREATE TABLE t (a, b)"); $start = hrtime(true);
$db->beginTransaction(); $st = $db->prepare("INSERT INTO t VALUES (?, ?)"); for ($i = 0; $i < 5000; $i++) $st->execute([$i, "v$i"]); $db->commit();
$rows = 0; foreach ($db->query("SELECT a, b FROM t") as $row) $rows++;
echo $rows === 5000 ? (int) ((hrtime(true) - $start) / 1e6) : "rows $rows";`));
  assert.ok(ms < 5000, `5000 prepared inserts and 5000 fetched rows through PDO take ${ms} ms`);
  console.log(`sqlite: 5000 prepared inserts and 5000 fetched rows through PDO in ${ms} ms`);

  const own = await php(ctx, `<?php $db = new Pdo\\Sqlite("sqlite::memory:");
$try = function ($what) { try { $what(); } catch (Error $e) { return $e->getMessage(); } return "no error"; };
$db->createFunction("again", function () use (&$a, $try) { return $try(fn() => $a->execute()); });
$a = $db->prepare("SELECT again()"); $a->execute(); echo $a->fetchColumn(), "\\n";
$db->createFunction("closed", function () use (&$b, $try) { return $try(fn() => $b->closeCursor()); });
$b = $db->prepare("SELECT closed()"); $b->execute(); echo $b->fetchColumn(), "\\n";
$db->createFunction("fetched", function ($x) use (&$c, $try) { return $x === 2 ? $try(fn() => $c->fetch()) : "row $x"; });
$c = $db->prepare("SELECT fetched(value) FROM json_each('[1,2,3]')"); $c->execute(); echo implode("|", $c->fetchAll(PDO::FETCH_COLUMN)), "\\n";
$calls = 0; $db->createFunction("fatal", function () use (&$calls) { if (!$calls++) @trigger_error("stopped in fatal()", E_USER_ERROR); return "call $calls"; });
$d = $db->prepare("SELECT fatal()");
register_shutdown_function(function () use ($d, $a, $try) { echo "shutdown: ", $try(fn() => $d->execute()), ", ", $d->fetchColumn(), "\\n"; $a->execute(); echo "shutdown: ", $a->fetchColumn(), "\\n"; });
$d->execute(); echo "not reached\\n";`);
  assert.equal(own.status, 255, `${own.stdout}\n${own.stderr}`);
  const lines = own.stdout.split('\n');
  assert.deepEqual([...lines.slice(0, 3), ...lines.slice(-3)], [
    'Cannot execute a PDOStatement while it is executing',
    'Cannot close the cursor of a PDOStatement while it is executing',
    'row 1|Cannot fetch from a PDOStatement while it is executing|row 3',
    'shutdown: no error, call 2',
    'shutdown: Cannot execute a PDOStatement while it is executing',
    '',
  ], own.stdout);

  const caught = await php(ctx, `<?php class Handler implements SessionHandlerInterface {
  function open($path, $name): bool { return true; } function read($id): string { return ""; } function write($id, $data): bool { return true; }
  function destroy($id): bool { return true; } function gc($max): int { return 0; }
  function close(): bool { @trigger_error("stopped in close()", E_USER_ERROR); return true; } }
session_set_save_handler(new Handler, false); session_start();
$db = new Pdo\\Sqlite("sqlite::memory:");
$db->createFunction("again", function () use (&$st) { session_destroy(); try { $st->execute(); } catch (Error $e) { return $e->getMessage(); } return "no error"; });
$st = $db->prepare("SELECT again()"); $st->execute(); echo $st->fetchColumn(), "\\n";`, { flags: ['-d', 'session.use_cookies=0', '-d', 'session.cache_limiter='] });
  assert.equal(caught.stdout.trimEnd().split('\n').at(-1), 'Cannot execute a PDOStatement while it is executing', `the check stays while the statement runs: ${caught.stdout}\n${caught.stderr}`);
}
