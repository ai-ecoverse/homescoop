require 'socket'

mode, path, arg = ARGV
server = UNIXServer.new(path)
File.chmod(0o700, path)

def relay(from, to)
  loop { to.write(from.readpartial(4096)) }
rescue EOFError, SystemCallError, IOError
  begin
    to.close_write
  rescue SystemCallError, IOError
    nil
  end
end

def answer(client, path, log)
  client.write("OK ready\n")
  while (line = client.gets)
    File.open(log, 'a') { |f| f.write(line) }
    reply = case line.chomp
            when 'GETINFO version' then "D 2.4.9\nOK\n"
            when 'GETINFO pid' then "D #{Process.pid}\nOK\n"
            when 'GETINFO socket_name' then "D #{path}\nOK\n"
            when 'GETINFO connections' then "D 1\nOK\n"
            when 'GETINFO restricted' then "ERR 67109120 False <GPG Agent>\n"
            else "OK\n"
            end
    client.write(reply)
    break if %w[BYE KILLAGENT].include?(line.chomp)
  end
end

loop do
  Thread.new(server.accept) do |client|
    if mode == 'relay'
      agent = UNIXSocket.new(arg)
      [[client, agent], [agent, client]].map { |a, b| Thread.new { relay(a, b) } }.each(&:join)
      agent.close
    else
      answer(client, path, arg)
    end
    client.close
  end
end
