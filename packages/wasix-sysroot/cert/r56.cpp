#include <sys/socket.h>
#include <unistd.h>

struct Session {
  int fd;
  int shutdown(int how) { return ::shutdown(fd, how); }
};

inline int close_writing(int fd) { return ::shutdown(fd, SHUT_WR); }

int main() {
  int s[2];
  char c;
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, s)) return 1;
  int (*call)(int, int) = &::shutdown;
  Session a{s[0]};
  if (a.shutdown(1) || read(s[1], &c, 1) != 0) return 2;
  if (close_writing(s[1]) || read(s[0], &c, 1) != 0) return 3;
  return call(s[0], 3) == -1 ? 0 : 4;
}
