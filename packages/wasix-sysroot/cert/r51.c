#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
extern in_addr_t inet_addr(const char *) __attribute__((weak));

enum { PATH_AT = offsetof(struct sockaddr_un, sun_path), ABSENT = 900000 };

static const char *why(int e) { return e ? strerror(e) : "-"; }

#define ROW(name, call)                                       \
  do {                                                        \
    errno = 0;                                                \
    long result_ = (call);                                    \
    printf("%s: %ld %s\n", name, result_, why(errno));        \
  } while (0)

static const char *who(pid_t got, pid_t want) { return got == want ? "right" : got == 0 ? "0" : got < 0 ? "-1" : "wrong"; }

static void groups(void) {
  int status;
  char *argv[] = {"sleep", "60", NULL};
  pid_t own, ours, group = getpgrp();
  posix_spawnattr_t attr;
  posix_spawnattr_init(&attr);
  posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETPGROUP);
  posix_spawnattr_setpgroup(&attr, 0);
  if (posix_spawnp(&own, "sleep", NULL, &attr, argv, environ) || posix_spawnp(&ours, "sleep", NULL, NULL, argv, environ)) exit(2);
  FILE *f = fopen("/proc/self/stat", "r");
  int proc = -1;
  if (!f || fscanf(f, "%*d (%*[^)]) %*c %*d %d", &proc) != 1) exit(3);
  fclose(f);
  printf("getpgrp: %s\n", who(group, proc));
  errno = 7;
  printf("getpgid 0: %s errno %d\n", who(getpgid(0), proc), errno);
  printf("getpgid self: %s\n", who(getpgid(getpid()), proc));
  printf("getpgid child in its own group: %s\n", who(getpgid(own), own));
  printf("getpgid child in our group: %s errno %d\n", who(getpgid(ours), proc), errno);
  ROW("getpgid absent", getpgid(ABSENT));
  ROW("getpgid -5", getpgid(-5));
  int p[2];
  if (pipe(p)) exit(4);
  ROW("tcgetpgrp of a pipe", tcgetpgrp(p[0]));
  ROW("tcgetpgrp of a closed descriptor", tcgetpgrp(99));
  kill(own, SIGKILL);
  kill(ours, SIGKILL);
  waitpid(own, &status, 0);
  waitpid(ours, &status, 0);
  ROW("getpgid child, waited for", getpgid(own));
  setpgid(0, 4242);
  printf("getpgrp after setpgid: %d\n", (int)getpgrp());
}

static socklen_t address(struct sockaddr_un *a, const char *name, size_t len) {
  memset(a, 0x55, sizeof *a);
  a->sun_family = AF_UNIX;
  memcpy(a->sun_path, name, len);
  return (socklen_t)(PATH_AT + len);
}

static void show(const char *name, int result, const struct sockaddr_un *a, socklen_t len) {
  if (result < 0) {
    printf("%s: -1 %s\n", name, why(errno));
    return;
  }
  printf("%s: %d ", name, (int)len - PATH_AT);
  for (int i = 0; i < (int)len - PATH_AT && i < 108; i++) {
    unsigned char c = (unsigned char)a->sun_path[i];
    if (c >= 32 && c < 127) putchar(c);
    else printf("\\%d", c);
  }
  putchar('\n');
}

static int server(const struct sockaddr_un *a, socklen_t len) {
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (s < 0 || bind(s, (const struct sockaddr *)a, len) || listen(s, 4)) {
    int e = errno;
    close(s);
    errno = e;
    return -1;
  }
  return s;
}

static int client(const struct sockaddr_un *a, socklen_t len) {
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (connect(s, (const struct sockaddr *)a, len)) {
    int e = errno;
    close(s);
    errno = e;
    return -1;
  }
  return s;
}

static void sockets(int known) {
  struct sockaddr_un a, b;
  static const char NAME[] = "\0r51\0name";
  socklen_t len = address(&a, NAME, 9), got;

  if (!known) {
    ROW("bind", server(&a, len));
    ROW("connect", client(&a, len));
    puts("path sockets");
  } else {
    ROW("connect, nobody there", client(&a, len));
    int s = server(&a, len);
    printf("bind and listen: %s\n", s < 0 ? why(errno) : "yes");
    got = sizeof b;
    show("getsockname", getsockname(s, (struct sockaddr *)&b, &got), &b, got);
    ROW("bind again", server(&a, len));
    int c = client(&a, len);
    printf("connect: %s\n", c < 0 ? why(errno) : "yes");
    got = sizeof b;
    int peer = accept(s, (struct sockaddr *)&b, &got);
    show("accept from an unnamed client", peer, &b, got);
    got = sizeof b;
    show("getpeername", getpeername(c, (struct sockaddr *)&b, &got), &b, got);
    got = PATH_AT + 4;
    memset(&b, 0x55, sizeof b);
    int r = getsockname(s, (struct sockaddr *)&b, &got);
    printf("getsockname, short buffer: %d length %d next byte %s\n", r, (int)got - PATH_AT, b.sun_path[4] == 0x55 ? "untouched" : "written");
    char text[8] = "";
    if (write(c, "hello", 5) != 5 || read(peer, text, sizeof text) != 5) strcpy(text, "lost");
    printf("bytes: %s\n", text);
    len = address(&a, NAME, 4);
    ROW("connect to a prefix of the name", client(&a, len));
    len = address(&a, "\0r51\0name\0", 10);
    ROW("connect to the name and a NUL", client(&a, len));
    close(c);
    close(peer);
    close(s);
    len = address(&a, NAME, 9);
    ROW("connect after close", client(&a, len));

    memset(&a, 0, sizeof a);
    a.sun_family = AF_UNIX;
    memset(a.sun_path + 1, 'x', 107);
    s = server(&a, PATH_AT + 108);
    got = sizeof b;
    show("108 bytes", getsockname(s, (struct sockaddr *)&b, &got), &b, got);
    close(s);
    memset(&a, 0, sizeof a);
    a.sun_family = AF_UNIX;
    memcpy(a.sun_path + 1, "full", 4);
    s = server(&a, sizeof a);
    got = sizeof b;
    int named = getsockname(s, (struct sockaddr *)&b, &got);
    if (named) puts("sizeof(struct sockaddr_un): no name");
    else printf("sizeof(struct sockaddr_un): length %d %s\n", (int)got - PATH_AT, b.sun_path + 1);
    close(s);
    ROW("longer than struct sockaddr_un", server(&a, sizeof a + 1));

    int d1 = socket(AF_UNIX, SOCK_DGRAM, 0), d2 = socket(AF_UNIX, SOCK_DGRAM, 0);
    struct sockaddr_un one, two;
    socklen_t l1 = address(&one, "\0r51d1", 6), l2 = address(&two, "\0r51\0d2", 7);
    printf("datagram bind: %d %d\n", bind(d1, (struct sockaddr *)&one, l1), bind(d2, (struct sockaddr *)&two, l2));
    errno = 0;
    int sent = sendto(d1, "ping", 4, 0, (struct sockaddr *)&two, l2);
    printf("sendto: %d %s\n", sent, why(errno));
    char data[16];
    got = sizeof b;
    int n = sent < 0 ? -1 : recvfrom(d2, data, sizeof data, 0, (struct sockaddr *)&b, &got);
    show("recvfrom", n, &b, got);
    struct iovec v = {.iov_base = "pong!", .iov_len = 5};
    struct msghdr m = {.msg_name = &one, .msg_namelen = l1, .msg_iov = &v, .msg_iovlen = 1};
    errno = 0;
    sent = sendmsg(d2, &m, 0);
    printf("sendmsg: %d %s\n", sent, why(errno));
    v = (struct iovec){.iov_base = data, .iov_len = sizeof data};
    m = (struct msghdr){.msg_name = &b, .msg_namelen = sizeof b, .msg_iov = &v, .msg_iovlen = 1};
    n = sent < 0 ? -1 : recvmsg(d1, &m, 0);
    show("recvmsg", n, &b, m.msg_namelen);
    close(d1);
    close(d2);
  }

  len = address(&a, "/tmp/r51.sock", 14);
  int s = server(&a, len);
  got = sizeof b;
  show("a path", getsockname(s, (struct sockaddr *)&b, &got), &b, got);
  int c = client(&a, len);
  got = sizeof b;
  show("its peer", getpeername(c, (struct sockaddr *)&b, &got), &b, got);
  got = sizeof b;
  show("an unnamed socket", getsockname(c, (struct sockaddr *)&b, &got), &b, got);
  close(c);
  close(s);
  unlink("/tmp/r51.sock");
  len = address(&a, "@r51.at", 8);
  if (chdir("/tmp")) exit(5);
  s = server(&a, len);
  printf("@name is a file: %s\n", access("/tmp/@r51.at", F_OK) ? "no" : "yes");
  close(s);
  unlink("/tmp/@r51.at");
}

static volatile sig_atomic_t handled;
static void handler(int sig) { (void)sig; handled++; }
static void *nothing(void *arg) { return arg; }
static void *signalled(void *arg) {
  int before = handled;
  pthread_kill(pthread_self(), SIGUSR1);
  usleep(1000);
  return (void *)(long)(handled - before);
}

static void signals(void) {
  struct sigaction sa = {.sa_handler = handler, .sa_flags = SA_RESTART};
  sigaction(SIGUSR1, &sa, NULL);
  int sent = 0;
  for (int i = 0; i < 50; i++) {
    pthread_t t;
    if (pthread_create(&t, NULL, nothing, NULL)) exit(6);
    kill(getpid(), SIGUSR1);
    sent++;
    pthread_join(t, NULL);
  }
  usleep(1000);
  printf("handled around pthread_create: %d of %d\n", (int)handled, sent);
  handled = 0;
  pthread_t t;
  void *ran = NULL;
  pthread_create(&t, NULL, signalled, NULL);
  pthread_join(t, &ran);
  printf("pthread_kill in a thread: %ld\n", (long)ran);
  handled = 0;
  sigset_t set, old, pending;
  sigemptyset(&set);
  sigaddset(&set, SIGUSR1);
  pthread_sigmask(SIG_BLOCK, &set, NULL);
  kill(getpid(), SIGUSR1);
  pthread_create(&t, NULL, nothing, NULL);
  pthread_join(t, NULL);
  sigpending(&pending);
  pthread_sigmask(SIG_BLOCK, NULL, &old);
  printf("blocked across pthread_create: handled %d pending %d blocked %d\n", (int)handled, sigismember(&pending, SIGUSR1), sigismember(&old, SIGUSR1));
  pthread_sigmask(SIG_UNBLOCK, &set, NULL);
  printf("after unblocking: %d\n", (int)handled);
  if (!inet_addr) puts("inet_addr: missing");
  else printf("inet_addr: %08x %08x\n", (unsigned)ntohl(inet_addr("192.0.2.7")), (unsigned)inet_addr("nowhere"));
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  const char *what = argc > 1 ? argv[1] : "";
  if (!strcmp(what, "tty")) {
    printf("tcgetpgrp of our terminal: %s\n", tcgetpgrp(0) == getpgrp() ? "our group" : "another");
    return 0;
  }
  if (!strcmp(what, "groups")) groups();
  else if (!strcmp(what, "signals")) signals();
  else sockets(!strcmp(what, "abstract"));
  puts("r51 done");
  return 0;
}
