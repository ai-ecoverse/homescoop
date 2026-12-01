const CHILD = `label, parent, target = ARGV
actual = Integer(File.read("/proc/self/stat").split.fetch(4))
group = if actual == Process.pid then "own"
        elsif actual == Integer(parent) then "inherited"
        elsif target && actual == Integer(target) then "requested"
        else "unexpected"
        end
puts "#{label}: #{group}"
exit 7`;

const PARENT = `$stdout.sync = true
parent = Integer(File.read("/proc/self/stat").split.fetch(4)).to_s
ruby = ["ruby", "--disable-gems", "-e"]
probe = [*ruby, ARGV.fetch(0)]
check = ->(*args) {
  child = Process.spawn(*probe, *args)
  abort "probe failed: #{$?}" unless Process.wait2(child).last.exitstatus == 7
}
check.call("true", parent, pgroup: true)
check.call("zero", parent, pgroup: 0)
reader, writer = IO.pipe
leader = Process.spawn(*ruby, "exit(STDIN.read(1) == 'x' ? 0 : 1)", in: reader, pgroup: true)
reader.close
begin
  check.call("existing", parent, leader.to_s, pgroup: leader)
ensure
  writer.write("x")
  writer.close
  abort "group leader failed" unless Process.wait2(leader).last.success?
end
begin
  check.call("missing", parent, pgroup: 2147483647)
rescue Errno::EPERM
  begin
    Process.wait(-1, Process::WNOHANG)
    abort "unexpected child after refused group"
  rescue Errno::ECHILD
    puts "missing: refused without child"
  end
end
check.call("plain", parent)
check.call("false", parent, pgroup: false)
check.call("nil", parent, pgroup: nil)
result = system(*probe, "system", parent)
puts "system returned #{result.inspect}, exit #{$?.exitstatus}"`;

export async function checkGroups({ assert, run }, { own, existing, missing }) {
  const r = await run(['ruby', '--disable-gems', '-e', PARENT, CHILD]);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const lines = r.stdout.trimEnd().split('\n');
  console.log(lines.join('\n'));
  assert.deepEqual(lines, [
    `true: ${own}`, `zero: ${own}`, `existing: ${existing}`, `missing: ${missing}`,
    'plain: inherited', 'false: inherited', 'nil: inherited',
    'system: inherited', 'system returned false, exit 7',
  ]);
}

export default async function (ctx) {
  await checkGroups(ctx, { own: 'own', existing: 'requested', missing: 'refused without child' });
}
