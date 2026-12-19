import { phpOk } from './lib/php.mjs';

const HOME = '/home/cone';
const STAGE = '/tmp/php-cert-workflow';
const MSG = 'Maximum call stack size of 2048000 bytes (zend.max_allowed_stack_size - zend.reserved_stack_size) reached. Infinite recursion?';
const NO_CONFIG = 'error:8000002C:system library::No such file or directory|error:10000080:BIO routines::no such file|error:07000072:configuration file routines::no such file';

const APP = {
  'bin/notes.php': String.raw`<?php
declare(strict_types=1);

$home = getenv("HOME");
set_include_path($home . "/app/lib" . PATH_SEPARATOR . get_include_path());
require_once "helpers.php";
$config = require $home . "/app/config.php";

$loaded = [];
spl_autoload_register(function (string $class) use ($home, &$loaded): void {
    if (!str_starts_with($class, "Notes\\")) return;
    $file = $home . "/app/src/" . str_replace("\\", "/", $class) . ".php";
    if (is_file($file)) {
        $loaded[] = $class;
        require $file;
    }
});

use Notes\Note;
use Notes\Store\JsonStore;
use Notes\Auth\Users;

$store = new JsonStore(ensure_dir($config["data"]) . "/notes.json");
$users = new Users($config["data"] . "/users.json", $config["cost"]);
switch ($argv[1] ?? "") {
    case "add":
        $note = $store->add(new Note($argv[2], $argv[3] ?? ""));
        echo "added ", strlen($note->id), " ", slug($note->title), "\n";
        break;
    case "list":
        foreach ($store->all() as $note) echo slug($note->title), "\t", $note->body, "\t", ctype_xdigit($note->id) ? "id" : "?", "\n";
        break;
    case "register":
        echo $users->register($argv[2], rtrim(stream_get_contents(STDIN), "\n")) ? "registered" : "exists", "\n";
        break;
    case "login":
        $ok = $users->login($argv[2], rtrim((string) fgets(STDIN), "\n"));
        echo $ok ? "welcome" : "denied", " ", $argv[2], "\n";
        exit($ok ? 0 : 2);
    case "files":
        $store->all();
        echo var_export(class_exists("Notes\\Missing"), true), "\n";
        echo implode(",", $loaded), "\n";
        echo implode(",", array_map(fn(string $f): string => str_replace($home, "~", $f), get_included_files())), "\n";
        break;
    default:
        fwrite(STDERR, "usage: notes.php add|list|register|login|files\n");
        exit(64);
}
`,
  'config.php': String.raw`<?php
return ["data" => getenv("HOME") . "/.local/share/notes", "cost" => 10];
`,
  'lib/helpers.php': String.raw`<?php
declare(strict_types=1);

function slug(string $s): string
{
    return trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($s)), '-');
}

function ensure_dir(string $dir): string
{
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    return $dir;
}
`,
  'src/Notes/Note.php': String.raw`<?php
declare(strict_types=1);

namespace Notes;

final class Note implements \JsonSerializable
{
    public function __construct(public readonly string $title, public readonly string $body, public readonly string $id = "") {}

    public function withId(string $id): self
    {
        return new self($this->title, $this->body, $id);
    }

    public function jsonSerialize(): array
    {
        return ["id" => $this->id, "title" => $this->title, "body" => $this->body];
    }
}
`,
  'src/Notes/Store/JsonStore.php': String.raw`<?php
declare(strict_types=1);

namespace Notes\Store;

use Notes\Note;

final class JsonStore
{
    public function __construct(private string $file) {}

    public function all(): array
    {
        if (!is_file($this->file)) return [];
        $rows = json_decode(file_get_contents($this->file), true, 16, JSON_THROW_ON_ERROR);
        return array_map(fn(array $r): Note => new Note($r["title"], $r["body"], $r["id"]), $rows);
    }

    public function add(Note $note): Note
    {
        $note = $note->withId(bin2hex(random_bytes(8)));
        $all = $this->all();
        $all[] = $note;
        file_put_contents($this->file, json_encode($all, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR), LOCK_EX);
        return $note;
    }
}
`,
  'src/Notes/Auth/Users.php': String.raw`<?php
declare(strict_types=1);

namespace Notes\Auth;

final class Users
{
    public function __construct(private string $file, private int $cost) {}

    private function load(): array
    {
        return is_file($this->file) ? json_decode(file_get_contents($this->file), true) : [];
    }

    public function register(string $name, string $password): bool
    {
        $all = $this->load();
        if (isset($all[$name])) return false;
        $all[$name] = password_hash($password, PASSWORD_BCRYPT, ["cost" => $this->cost]);
        file_put_contents($this->file, json_encode($all), LOCK_EX);
        chmod($this->file, 0600);
        return true;
    }

    public function login(string $name, string $password): bool
    {
        $hash = $this->load()[$name] ?? null;
        return $hash !== null && password_verify($password, $hash);
    }
}
`,
};

const ROUTER = String.raw`<?php
$path = parse_url($_SERVER["REQUEST_URI"], PHP_URL_PATH);
function down($n) { return array_map("down", [$n + 1]); }
if ($path === "/deep") down(0);
if ($path === "/caught") {
    try { down(0); } catch (Error $e) { echo "caught ", $e->getMessage(); }
    return true;
}
echo "ok ", posix_getpwuid(posix_geteuid())["name"], " ", PHP_SAPI;
`;

export default async function (ctx) {
  const { assert, run } = ctx;
  await ctx.addUser({ name: 'cone' });
  const as = (argv, opts = {}) => run(argv, { cwd: HOME, ...opts, user: 'cone' });
  const sh = async (script, opts = {}) => {
    const r = await as(['bash', '-c', script], opts);
    assert.equal(r.status, 0, `bash rc=${r.status}\n${script}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    return r.stdout;
  };
  const cone = { user: 'cone', cwd: HOME, dir: `${STAGE}/scripts` };

  await run(['rm', '-rf', STAGE], { cwd: '/tmp' });
  for (const [file, src] of Object.entries(APP)) await ctx.write(`${STAGE}/app/${file}`, src);
  assert.equal(await sh(`rm -rf ~/app ~/.local/share/notes ~/forks && cp -R ${STAGE}/app ~/app && stat -c '%U:%G' ~/app/bin/notes.php ~/app/src/Notes/Store/JsonStore.php`), 'cone:cone\ncone:cone\n');

  const notes = await sh('cd ~/app && php bin/notes.php add "Hello, World" "first note" && php bin/notes.php add "Second Note" two && cd /tmp && php ~/app/bin/notes.php list');
  assert.equal(notes, 'added 16 hello-world\nadded 16 second-note\nhello-world\tfirst note\tid\nsecond-note\ttwo\tid\n');
  assert.equal(await sh('php ~/app/bin/notes.php files'),
    'false\nNotes\\Store\\JsonStore,Notes\\Auth\\Users,Notes\\Note\n~/app/bin/notes.php,~/app/lib/helpers.php,~/app/config.php,~/app/src/Notes/Store/JsonStore.php,~/app/src/Notes/Auth/Users.php,~/app/src/Notes/Note.php\n');
  const ids = await phpOk(ctx, '<?php $n = json_decode(file_get_contents(getenv("HOME") . "/.local/share/notes/notes.json"), true); echo count($n), " ", count(array_unique(array_column($n, "id"))), "\\n";', cone);
  assert.equal(ids, '2 2\n');

  assert.equal(await sh('printf "correct horse\\n" | php ~/app/bin/notes.php register cone; printf "again\\n" | php ~/app/bin/notes.php register cone'), 'registered\nexists\n');
  assert.equal(await sh('echo "correct horse" | php ~/app/bin/notes.php login cone; echo "rc $?"; echo "wrong horse" | php ~/app/bin/notes.php login cone; echo "rc $?"'), 'welcome cone\nrc 0\ndenied cone\nrc 2\n');
  assert.equal(await sh("stat -c '%U:%G %a %n' ~/.local/share/notes ~/.local/share/notes/notes.json ~/.local/share/notes/users.json"),
    'cone:cone 700 /home/cone/.local/share/notes\ncone:cone 644 /home/cone/.local/share/notes/notes.json\ncone:cone 600 /home/cone/.local/share/notes/users.json\n');
  const hashes = await phpOk(ctx, `<?php
$h = json_decode(file_get_contents(getenv("HOME") . "/.local/share/notes/users.json"), true)["cone"];
$i = password_get_info($h);
echo substr($h, 0, 7), " ", strlen($h), " ", $i["algoName"], " ", $i["options"]["cost"], " ", var_export(password_verify("correct horse", $h), true), " ", var_export(password_verify("correct horsf", $h), true), " ", var_export(password_needs_rehash($h, PASSWORD_DEFAULT), true), "\\n";
$d = password_hash("pässwörd", PASSWORD_DEFAULT);
echo substr($d, 0, 7), " ", var_export(password_verify("pässwörd", $d), true), " ", var_export(password_needs_rehash($d, PASSWORD_DEFAULT), true), " ", implode(",", password_algos()), "\\n";
echo var_export(password_verify("rasmuslerdorf", '$2y$10$.vGA1O9wmRjrwAVXD98HNOgsNpDczlqm3Jq7KnEd1rVAGv3Fykk1a'), true), "\\n";
`, cone);
  assert.equal(hashes, '$2y$10$ 60 bcrypt 10 true false true\n$2y$12$ true false 2y\ntrue\n');

  const random = await phpOk(ctx, `<?php
$a = random_bytes(32); $b = random_bytes(32);
$big = random_bytes(65536);
$dice = array_map(fn() => random_int(1, 6), range(1, 600));
$r = new Random\\Randomizer(new Random\\Engine\\Secure());
echo strlen($a), " ", $a !== $b ? "differ" : "same", " ", count(array_unique(str_split($big))), " ", min($dice), "-", max($dice), " ", strlen($r->getBytes(24)), " ", count(array_unique($r->shuffleArray(range(1, 52)))), " ", bin2hex(random_bytes(16)), "\\n";
`, cone);
  const m = random.match(/^32 differ 256 1-6 24 52 ([0-9a-f]{32})\n$/);
  assert.ok(m, random);
  const again = await phpOk(ctx, '<?php echo bin2hex(random_bytes(16)), "\\n";', cone);
  assert.match(again, /^[0-9a-f]{32}\n$/);
  assert.notEqual(again.trim(), m[1], 'two php processes draw different random_bytes');

  const pipe = await sh(`printf 'apple 3\\nbanana 5\\ncherry 2\\n' > ~/fruit.txt
cat ~/fruit.txt | php -B '$t = 0;' -R '[$f, $n] = explode(" ", $argn); $t += $n; printf("%s %d %d\\n", strtoupper($f), $n * 2, $argi);' -E 'echo "TOTAL $t\\n";' | sort -r | tr ' ' ,
echo "\${PIPESTATUS[*]}"`);
  assert.equal(pipe, 'TOTAL,10\nCHERRY,4,3\nBANANA,10,2\nAPPLE,6,1\n0 0 0 0\n');

  const forks = await phpOk(ctx, `<?php
$dir = getenv("HOME") . "/forks"; mkdir($dir);
$kids = [];
for ($i = 1; $i <= 20; $i++) {
  $pid = pcntl_fork();
  if ($pid === -1) { echo "fork ", $i, " failed\\n"; exit(1); }
  if ($pid === 0) { file_put_contents("$dir/$i", posix_getuid() . " " . posix_getppid() . " " . bin2hex(random_bytes(16))); usleep(10000 * ($i % 5)); exit($i); }
  $kids[$pid] = $i;
}
$status = [];
while (($pid = pcntl_wait($st)) > 0) { $status[$kids[$pid]] = pcntl_wexitstatus($st); }
$lastError = pcntl_get_last_error();
ksort($status);
echo count($status), " ", $status === array_combine(range(1, 20), range(1, 20)) ? "statuses 1-20" : json_encode($status), "\\n";
echo pcntl_wait($st, WNOHANG), " ", $lastError === PCNTL_ECHILD ? "ECHILD" : $lastError, "\\n";
echo count(array_filter(array_keys($kids), fn($p) => file_exists("/proc/$p"))), " left in /proc\\n";
$rows = array_map(fn($i) => explode(" ", file_get_contents("$dir/$i")), range(1, 20));
echo count(array_unique(array_column($rows, 0))) === 1 && $rows[0][0] === (string) posix_getuid() ? "uid " . posix_getpwuid((int) $rows[0][0])["name"] : "uids ?", " ", count(array_filter($rows, fn($r) => $r[1] === (string) getmypid())), " children of this php, ", count(array_unique(array_column($rows, 2))), " distinct random_bytes\\n";
`, cone);
  assert.equal(forks, '20 statuses 1-20\n-1 ECHILD\n0 left in /proc\nuid cone 20 children of this php, 20 distinct random_bytes\n');

  const deepFork = await phpOk(ctx, `<?php
function forever($n) { return array_map("forever", [$n + 1]); }
function at_depth() {
  $pid = pcntl_fork();
  if ($pid === 0) {
    try { forever(0); } catch (Error $e) { echo "child ", $e->getMessage() === "${MSG}" ? "stack Error" : $e->getMessage(), "\\n"; }
    exit(3);
  }
  pcntl_waitpid($pid, $st);
  echo "parent reaped ", pcntl_wexitstatus($st), "\\n";
  return 0;
}
function down($n) { return $n ? array_map("down", [$n - 1])[0] + 1 : at_depth(); }
$depth = down(100);
echo "back up from ", $depth, "\\n";
`, cone);
  assert.equal(deepFork, 'child stack Error\nparent reaped 3\nback up from 100\n');

  const shell = await as(['php', '-a']);
  assert.equal(shell.status, 1, shell.stderr);
  assert.equal(shell.stdout, 'Interactive shell (-a) requires the readline extension.\n');
  const tty = await ctx.pty(['php', '-a'], { user: 'cone', cwd: HOME, steps: [{ expect: 'requires the readline extension' }] });
  assert.equal(tty.status, 1, tty.out);
  assert.equal(tty.out, 'Interactive shell (-a) requires the readline extension.\r\n');

  await ctx.write(`${STAGE}/www/router.php`, ROUTER);
  const server = as(['bash', '-c', `php -S 127.0.0.1:18283 ${STAGE}/www/router.php > ~/php-s.log 2>&1 & echo $! > ~/php-s.pid; wait $!`]);
  try {
    const served = await phpOk(ctx, `<?php
for ($i = 0; $i < 100 && !@fsockopen("127.0.0.1", 18283); $i++) usleep(100000);
$c = stream_context_create(["http" => ["ignore_errors" => true]]);
foreach (["/", "/deep", "/", "/caught", "/deep", "/"] as $p) {
  $b = file_get_contents("http://127.0.0.1:18283$p", false, $c);
  echo $p, " ", explode(" ", http_get_last_response_headers()[0])[1], " ", str_contains($b, "Uncaught Error: ${MSG}") ? "uncaught stack Error" : (str_starts_with($b, "caught ") ? ($b === "caught ${MSG}" ? "caught stack Error" : $b) : $b), "\\n";
}
`, cone);
    assert.equal(served, '/ 200 ok cone cli-server\n/deep 200 uncaught stack Error\n/ 200 ok cone cli-server\n/caught 200 caught stack Error\n/deep 200 uncaught stack Error\n/ 200 ok cone cli-server\n');
  } finally {
    await as(['bash', '-c', 'kill "$(cat ~/php-s.pid)"']);
  }
  const ended = await Promise.race([server, new Promise((r) => setTimeout(() => r(null), 5000))]);
  assert.ok(ended !== null, 'php -S exits when killed');
  assert.doesNotMatch(await ctx.read(`${HOME}/php-s.log`) ?? '', /RangeError/);

  const KEY = `<?php
$cfg = isset($argv[1]) ? ["config" => $argv[1]] : [];
$k = openssl_pkey_new(["private_key_type" => OPENSSL_KEYTYPE_EC, "curve_name" => "secp384r1", ...$cfg]);
if (!$k) { $e = []; while ($m = openssl_error_string()) $e[] = $m; echo "false|", implode("|", array_unique($e)), "\\n"; exit; }
$csr = openssl_csr_new(["commonName" => "cone.example.test"], $k, $cfg);
$x509 = openssl_csr_sign($csr, null, $k, 7, $cfg, 9);
openssl_x509_export($x509, $pem);
openssl_pkey_export($k, $priv, null, $cfg);
$dir = posix_getpwuid(posix_geteuid())["dir"] . "/.ssl"; if (!is_dir($dir)) mkdir($dir, 0700);
file_put_contents("$dir/cone.key", $priv); chmod("$dir/cone.key", 0600); file_put_contents("$dir/cone.pem", $pem);
openssl_sign("signed by cone", $sig, "file://$dir/cone.key", OPENSSL_ALGO_SHA384);
$i = openssl_x509_parse(file_get_contents("$dir/cone.pem"));
echo openssl_pkey_get_details($k)["bits"], " ", $i["subject"]["CN"], " serial ", $i["serialNumber"], " ", $i["signatureTypeSN"], " verify ", openssl_x509_verify($pem, openssl_pkey_get_details($k)["key"]), " sig ", openssl_verify("signed by cone", $sig, "file://$dir/cone.pem", OPENSSL_ALGO_SHA384), " ", substr(sprintf("%o", fileperms("$dir/cone.key")), -3), "\\n";
`;
  await ctx.write(`${STAGE}/key.php`, KEY);
  await ctx.write(`${STAGE}/req.cnf`, '[ req ]\ndefault_md = sha384\ndistinguished_name = dn\n[ dn ]\n');
  const signed = '384 cone.example.test serial 9 ecdsa-with-SHA256 verify 1 sig 1 600\n';
  assert.equal(await sh(`php ${STAGE}/key.php`), signed);
  assert.equal(await sh(`env -i php ${STAGE}/key.php`), signed);
  assert.equal(await sh(`OPENSSL_CONF= php ${STAGE}/key.php; OPENSSL_CONF=~/none.cnf php ${STAGE}/key.php`), `false|${NO_CONFIG}\nfalse|${NO_CONFIG}\n`);
  assert.equal(await sh(`OPENSSL_CONF= php ${STAGE}/key.php ${STAGE}/req.cnf`), '384 cone.example.test serial 9 ecdsa-with-SHA384 verify 1 sig 1 600\n');

  for (const [name, frame, code] of [
    ['print_r', 'print_hash', '$a = []; for ($i = 0; $i < 5000; $i++) $a = [$a]; echo strlen(print_r($a, true));'],
    ['unserialize', 'php_var_unserialize_internal', '$v = unserialize(str_repeat("a:1:{i:0;", 4000) . "i:1;" . str_repeat("}", 4000)); echo gettype($v);'],
    ['array_merge_recursive', 'php_array_merge_recursive', '$a = ["x" => 1]; for ($i = 0; $i < 5000; $i++) $a = ["k" => $a]; echo count(array_merge_recursive($a, $a));'],
    ['freeing a nested array', 'zend_array_destroy', '$a = []; for ($i = 0; $i < 5000; $i++) $a = [$a]; $a = null; echo "freed";'],
  ]) {
    const r = await as(['php', '-r', code]);
    assert.equal(r.status, 70, `${name}: rc ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.equal(r.stdout, '', name);
    assert.match(r.stderr, /^RangeError: Maximum call stack size exceeded\n/, name);
    assert.ok(r.stderr.includes(`at php.${frame} `), `${name}: ${r.stderr.slice(0, 600)}`);
  }
}
