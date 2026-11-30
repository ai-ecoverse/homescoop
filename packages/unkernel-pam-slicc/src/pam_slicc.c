/*
 * pam_slicc: ask SLICC's browser UI to approve a PAM authentication.
 *
 * The module runs inside the authenticating program (sudo, su, ...), which is
 * setuid root. It binds a reserved AF_VSOCK port (below 1024, so only a
 * process with CAP_NET_BIND_SERVICE can send from it), connects to the host
 * (CID 2) and sends one request frame. The host answers with a reply frame;
 * it may send info frames first. Closing the connection withdraws the request.
 *
 * Frame: a 4-byte big-endian length, then that many bytes of UTF-8 JSON.
 *
 * Module arguments: port=N (default 7117), timeout=SECONDS (default 330, the host gives up at 300),
 * debug, and info=tty: show the host's info lines only with a terminal (sudo-rs fails
 * authentication when its conversation has no terminal to write to).
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>
#include <linux/vm_sockets.h>

#define PAM_SM_AUTH
#include <security/pam_appl.h>
#include <security/pam_modules.h>

#define SLICC_EXPORT __attribute__((visibility("default")))
#define SLICC_PORT 7117
#define SLICC_TIMEOUT 330
#define SLICC_FRAME_MAX 65536
#define SLICC_ARGV_MAX 32768
#define SLICC_RESERVED_LOW 600
#define SLICC_RESERVED_HIGH 1023

extern char **environ;

struct buf {
  char *data;
  size_t len;
  size_t cap;
  int failed;
};

static void buf_grow(struct buf *b, size_t more) {
  if (b->failed) return;
  if (b->len + more + 1 <= b->cap) return;
  size_t cap = b->cap ? b->cap : 1024;
  while (cap < b->len + more + 1) cap *= 2;
  char *next = realloc(b->data, cap);
  if (!next) {
    b->failed = 1;
    return;
  }
  b->data = next;
  b->cap = cap;
}

static void buf_put(struct buf *b, const char *s, size_t n) {
  buf_grow(b, n);
  if (b->failed) return;
  memcpy(b->data + b->len, s, n);
  b->len += n;
  b->data[b->len] = 0;
}

static void buf_puts(struct buf *b, const char *s) { buf_put(b, s, strlen(s)); }

static void buf_printf(struct buf *b, const char *fmt, ...) {
  char tmp[256];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(tmp, sizeof tmp, fmt, ap);
  va_end(ap);
  if (n > 0) buf_put(b, tmp, (size_t)n < sizeof tmp ? (size_t)n : sizeof tmp - 1);
}

static void buf_json(struct buf *b, const char *s, size_t n) {
  buf_puts(b, "\"");
  for (size_t i = 0; i < n; i++) {
    unsigned char c = (unsigned char)s[i];
    if (c == '"' || c == '\\') {
      char esc[2] = {'\\', (char)c};
      buf_put(b, esc, 2);
    } else if (c < 0x20 || c == 0x7f) {
      buf_printf(b, "\\u%04x", c);
    } else {
      buf_put(b, (const char *)&s[i], 1);
    }
  }
  buf_puts(b, "\"");
}

static void buf_field(struct buf *b, const char *key, const char *value) {
  buf_printf(b, ",\"%s\":", key);
  if (value)
    buf_json(b, value, strlen(value));
  else
    buf_puts(b, "null");
}

static ssize_t read_file(const char *path, char *out, size_t cap) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return -1;
  size_t len = 0;
  while (len < cap) {
    ssize_t n = read(fd, out + len, cap - len);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) break;
    len += (size_t)n;
  }
  close(fd);
  return (ssize_t)len;
}

static long long start_time(pid_t pid) {
  char path[64], stat[1024];
  snprintf(path, sizeof path, "/proc/%d/stat", (int)pid);
  ssize_t n = read_file(path, stat, sizeof stat - 1);
  if (n <= 0) return -1;
  stat[n] = 0;
  char *p = strrchr(stat, ')');
  if (!p) return -1;
  int field = 2;
  for (p++; *p && field < 22; p++)
    if (*p == ' ') field++;
  return field == 22 ? atoll(p) : -1;
}

static void put_argv(struct buf *b) {
  static char args[SLICC_ARGV_MAX];
  ssize_t n = read_file("/proc/self/cmdline", args, sizeof args);
  buf_puts(b, ",\"argv\":[");
  size_t start = 0;
  int first = 1;
  for (ssize_t i = 0; n > 0 && i < n; i++) {
    if (args[i] != 0 && i != n - 1) continue;
    size_t end = args[i] == 0 ? (size_t)i : (size_t)i + 1;
    if (!first) buf_puts(b, ",");
    buf_json(b, args + start, end - start);
    first = 0;
    start = (size_t)i + 1;
  }
  buf_puts(b, "]");
}

static void put_env(struct buf *b) {
  static const char *keep[] = {"TERM", "LANG", "SLICC_TAB", "SLICC_HOST", "SLICC_AGENT", NULL};
  buf_puts(b, ",\"env\":{");
  int first = 1;
  for (char **e = environ; e && *e; e++) {
    const char *eq = strchr(*e, '=');
    if (!eq) continue;
    size_t klen = (size_t)(eq - *e);
    int wanted = 0;
    for (const char **k = keep; *k; k++)
      if (strlen(*k) == klen && strncmp(*k, *e, klen) == 0) wanted = 1;
    if (!wanted) continue;
    if (!first) buf_puts(b, ",");
    buf_json(b, *e, klen);
    buf_puts(b, ":");
    buf_json(b, eq + 1, strlen(eq + 1));
    first = 0;
  }
  buf_puts(b, "}");
}

static const char *item(pam_handle_t *pamh, int type) {
  const void *value = NULL;
  if (pam_get_item(pamh, type, &value) != PAM_SUCCESS) return NULL;
  return value;
}

static void say(pam_handle_t *pamh, int style, const char *text) {
  const struct pam_conv *conv = NULL;
  if (pam_get_item(pamh, PAM_CONV, (const void **)&conv) != PAM_SUCCESS || !conv || !conv->conv)
    return;
  struct pam_message msg = {.msg_style = style, .msg = text};
  const struct pam_message *msgs[1] = {&msg};
  struct pam_response *resp = NULL;
  conv->conv(1, msgs, &resp, conv->appdata_ptr);
  if (resp) {
    free(resp->resp);
    free(resp);
  }
}

static int dial(unsigned port) {
  int fd = socket(AF_VSOCK, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (fd < 0) return -1;
  int bound = 0;
  for (unsigned p = SLICC_RESERVED_HIGH; p >= SLICC_RESERVED_LOW; p--) {
    struct sockaddr_vm me = {.svm_family = AF_VSOCK, .svm_cid = VMADDR_CID_ANY, .svm_port = p};
    if (bind(fd, (struct sockaddr *)&me, sizeof me) == 0) {
      bound = 1;
      break;
    }
    if (errno != EADDRINUSE) break;
  }
  if (!bound) {
    close(fd);
    errno = EACCES;
    return -1;
  }
  struct sockaddr_vm host = {.svm_family = AF_VSOCK, .svm_cid = VMADDR_CID_HOST, .svm_port = port};
  while (connect(fd, (struct sockaddr *)&host, sizeof host) < 0) {
    if (errno == EINTR) continue;
    int saved = errno;
    close(fd);
    errno = saved;
    return -1;
  }
  return fd;
}

static int send_all(int fd, const char *data, size_t len) {
  while (len) {
    ssize_t n = send(fd, data, len, MSG_NOSIGNAL);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) return -1;
    data += n;
    len -= (size_t)n;
  }
  return 0;
}

static long long now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (long long)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

enum { GOT_FRAME = 0, GOT_EOF = -1, GOT_TIMEOUT = -2, GOT_SIGNAL = -3, GOT_ERROR = -4 };

static volatile sig_atomic_t interrupted;

static void on_interrupt(int signo) {
  (void)signo;
  interrupted = 1;
}

struct traps {
  struct sigaction intr, quit;
  sigset_t wait;
};

/*
 * sudo blocks SIGINT and SIGQUIT while the policy plugin runs. Catch them
 * here and unblock them only inside ppoll(), so Ctrl-C withdraws the request.
 */
static void trap_signals(struct traps *t) {
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sigemptyset(&sa.sa_mask);
  sa.sa_handler = on_interrupt;
  interrupted = 0;
  sigaction(SIGINT, &sa, &t->intr);
  sigaction(SIGQUIT, &sa, &t->quit);
  sigprocmask(SIG_BLOCK, NULL, &t->wait);
  sigdelset(&t->wait, SIGINT);
  sigdelset(&t->wait, SIGQUIT);
}

static void untrap_signals(struct traps *t) {
  sigaction(SIGINT, &t->intr, NULL);
  sigaction(SIGQUIT, &t->quit, NULL);
}

static int recv_exact(int fd, char *out, size_t len, long long deadline, const sigset_t *wait) {
  size_t got = 0;
  while (got < len) {
    if (interrupted) return GOT_SIGNAL;
    long long left = deadline - now_ms();
    if (left <= 0) return GOT_TIMEOUT;
    struct pollfd pfd = {.fd = fd, .events = POLLIN};
    long long slice = left > 60000 ? 60000 : left;
    struct timespec ts = {.tv_sec = slice / 1000, .tv_nsec = (slice % 1000) * 1000000};
    int r = ppoll(&pfd, 1, &ts, wait);
    if (r < 0 && errno == EINTR) continue;
    if (r < 0) return GOT_ERROR;
    if (r < 0) return GOT_ERROR;
    if (r == 0) continue;
    ssize_t n = recv(fd, out + got, len - got, MSG_DONTWAIT);
    if (n < 0 && (errno == EINTR || errno == EAGAIN)) continue;
    if (n < 0) return GOT_ERROR;
    if (n == 0) return GOT_EOF;
    got += (size_t)n;
  }
  return GOT_FRAME;
}

static int recv_frame(int fd, char **out, long long deadline, const sigset_t *wait) {
  unsigned char head[4];
  int r = recv_exact(fd, (char *)head, 4, deadline, wait);
  if (r != GOT_FRAME) return r;
  size_t len = ((size_t)head[0] << 24) | ((size_t)head[1] << 16) | ((size_t)head[2] << 8) | head[3];
  if (len > SLICC_FRAME_MAX) return GOT_ERROR;
  char *data = malloc(len + 1);
  if (!data) return GOT_ERROR;
  r = recv_exact(fd, data, len, deadline, wait);
  if (r != GOT_FRAME) {
    free(data);
    return r;
  }
  data[len] = 0;
  *out = data;
  return GOT_FRAME;
}

static int json_string(const char *json, const char *key, char *out, size_t cap) {
  char needle[64];
  snprintf(needle, sizeof needle, "\"%s\":\"", key);
  const char *p = strstr(json, needle);
  if (!p || cap == 0) return -1;
  p += strlen(needle);
  size_t n = 0;
  while (*p && *p != '"') {
    char c = *p++;
    if (c == '\\' && *p) {
      char e = *p++;
      if (e == 'n')
        c = '\n';
      else if (e == 't')
        c = '\t';
      else if (e == 'u' && strlen(p) >= 4) {
        char hex[5] = {p[0], p[1], p[2], p[3], 0};
        long code = strtol(hex, NULL, 16);
        p += 4;
        c = code > 0 && code < 0x80 ? (char)code : '?';
      } else
        c = e;
    }
    if (n + 1 < cap) out[n++] = c;
  }
  out[n] = 0;
  return 0;
}

struct options {
  unsigned port;
  int timeout;
  int debug;
  int tty_info;
};

static int have_tty(void) {
  int fd = open("/dev/tty", O_RDWR | O_NOCTTY | O_CLOEXEC);
  if (fd < 0) return 0;
  close(fd);
  return 1;
}

static void parse_args(int argc, const char **argv, struct options *o) {
  for (int i = 0; i < argc; i++) {
    if (strncmp(argv[i], "port=", 5) == 0)
      o->port = (unsigned)atoi(argv[i] + 5);
    else if (strncmp(argv[i], "timeout=", 8) == 0)
      o->timeout = atoi(argv[i] + 8);
    else if (strcmp(argv[i], "debug") == 0)
      o->debug = 1;
    else if (strcmp(argv[i], "info=tty") == 0)
      o->tty_info = 1;
  }
}

static char *request_json(pam_handle_t *pamh) {
  struct buf b = {0};
  char cwd[4096];
  pid_t sid = getsid(0);
  buf_puts(&b, "{\"v\":1,\"op\":\"auth\"");
  buf_field(&b, "service", item(pamh, PAM_SERVICE));
  buf_field(&b, "user", item(pamh, PAM_USER));
  buf_field(&b, "ruser", item(pamh, PAM_RUSER));
  buf_field(&b, "rhost", item(pamh, PAM_RHOST));
  buf_field(&b, "tty", item(pamh, PAM_TTY));
  buf_printf(&b, ",\"uid\":%u,\"euid\":%u,\"gid\":%u", (unsigned)getuid(), (unsigned)geteuid(),
             (unsigned)getgid());
  buf_printf(&b, ",\"pid\":%d,\"ppid\":%d,\"sid\":%d", (int)getpid(), (int)getppid(), (int)sid);
  buf_printf(&b, ",\"started\":%lld,\"ppidStarted\":%lld,\"sidStarted\":%lld", start_time(getpid()),
             start_time(getppid()), sid > 0 ? start_time(sid) : -1LL);
  buf_printf(&b, ",\"stdin\":\"%s\"", isatty(0) ? "tty" : "none");
  buf_field(&b, "cwd", getcwd(cwd, sizeof cwd) ? cwd : NULL);
  put_argv(&b);
  put_env(&b);
  buf_puts(&b, "}");
  if (b.failed) {
    free(b.data);
    return NULL;
  }
  return b.data;
}

static int ask(pam_handle_t *pamh, const struct options *o) {
  unsigned port = o->port;
  int timeout = o->timeout;
  int debug = o->debug;
  int info = !o->tty_info || have_tty();
  char *json = request_json(pamh);
  if (!json) return PAM_BUF_ERR;
  int fd = dial(port);
  if (fd < 0) {
    if (debug) {
      char msg[160];
      snprintf(msg, sizeof msg, "pam_slicc: no approver on vsock port %u: %s", port,
               strerror(errno));
      say(pamh, PAM_ERROR_MSG, msg);
    }
    free(json);
    return PAM_AUTHINFO_UNAVAIL;
  }
  size_t len = strlen(json);
  unsigned char head[4] = {(unsigned char)(len >> 24), (unsigned char)(len >> 16),
                           (unsigned char)(len >> 8), (unsigned char)len};
  int sent = send_all(fd, (char *)head, 4) == 0 && send_all(fd, json, len) == 0;
  free(json);
  if (!sent) {
    close(fd);
    return PAM_AUTHINFO_UNAVAIL;
  }
  long long deadline = now_ms() + (long long)timeout * 1000;
  int result = PAM_AUTH_ERR;
  struct traps traps;
  trap_signals(&traps);
  for (;;) {
    char *frame = NULL;
    int r = recv_frame(fd, &frame, deadline, &traps.wait);
    if (r == GOT_SIGNAL) {
      say(pamh, PAM_ERROR_MSG, "sudo: the request was withdrawn");
      result = PAM_AUTH_ERR;
      break;
    }
    if (r == GOT_TIMEOUT) {
      say(pamh, PAM_ERROR_MSG, "sudo: the request expired");
      result = PAM_AUTH_ERR;
      break;
    }
    if (r != GOT_FRAME) {
      say(pamh, PAM_ERROR_MSG, "slicc: the approver went away");
      result = PAM_AUTHINFO_UNAVAIL;
      break;
    }
    char op[32] = "", text[1024] = "", answer[32] = "";
    json_string(frame, "op", op, sizeof op);
    json_string(frame, "text", text, sizeof text);
    json_string(frame, "answer", answer, sizeof answer);
    free(frame);
    if (strcmp(op, "info") == 0) {
      /* sudo prints PAM_TEXT_INFO on stdout, which would end up in $(sudo ...). */
      if (*text && info) say(pamh, PAM_ERROR_MSG, text);
      continue;
    }
    if (strcmp(op, "reply") != 0) continue;
    if (strcmp(answer, "allow") == 0) {
      result = PAM_SUCCESS;
    } else {
      say(pamh, PAM_ERROR_MSG, *text ? text : "sudo: approval denied");
      result = PAM_AUTH_ERR;
    }
    break;
  }
  untrap_signals(&traps);
  close(fd);
  return result;
}

SLICC_EXPORT PAM_EXTERN int pam_sm_authenticate(pam_handle_t *pamh, int flags, int argc, const char **argv) {
  (void)flags;
  struct options o = {.port = SLICC_PORT, .timeout = SLICC_TIMEOUT};
  parse_args(argc, argv, &o);
  if (geteuid() != 0) return PAM_AUTHINFO_UNAVAIL;
  return ask(pamh, &o);
}

SLICC_EXPORT PAM_EXTERN int pam_sm_setcred(pam_handle_t *pamh, int flags, int argc, const char **argv) {
  (void)pamh;
  (void)flags;
  (void)argc;
  (void)argv;
  return PAM_SUCCESS;
}
