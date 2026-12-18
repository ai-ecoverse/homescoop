#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>
#include <linux/capability.h>
#include <linux/vm_sockets.h>

#include <security/pam_appl.h>
#include <security/pam_modules.h>

typedef int (*authenticate)(pam_handle_t *, int, int, const char **);

static const void *items[16];
static int handle;

static void quote(const char *s) {
  for (; s && *s; s++) {
    unsigned char c = (unsigned char)*s;
    if (c < 0x20 || c == '\\')
      printf("\\x%02x", c);
    else
      putchar(c);
  }
}

static int talk(int n, const struct pam_message **msg, struct pam_response **resp, void *data) {
  (void)data;
  for (int i = 0; i < n; i++) {
    printf("msg %d ", msg[i]->msg_style);
    quote(msg[i]->msg);
    putchar('\n');
  }
  fflush(stdout);
  *resp = NULL;
  return PAM_SUCCESS;
}

static struct pam_conv conv = {.conv = talk};

int pam_get_item(const pam_handle_t *pamh, int type, const void **item) {
  (void)pamh;
  if (type < 0 || type >= (int)(sizeof items / sizeof items[0])) return PAM_BAD_ITEM;
  *item = type == PAM_CONV ? &conv : items[type];
  return PAM_SUCCESS;
}

static int bind_cap(int on) {
  struct __user_cap_header_struct head = {.version = _LINUX_CAPABILITY_VERSION_3, .pid = 0};
  struct __user_cap_data_struct data[2];
  if (syscall(SYS_capget, &head, data) != 0) return -1;
  unsigned bit = 1u << CAP_NET_BIND_SERVICE;
  if (on) {
    data[0].effective |= bit;
  } else {
    data[0].effective &= ~bit;
    data[0].permitted &= ~bit;
  }
  return (int)syscall(SYS_capset, &head, data);
}

static const char *probe(void) {
  int fd = socket(AF_VSOCK, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (fd < 0) return strerror(errno);
  struct sockaddr_vm me = {.svm_family = AF_VSOCK, .svm_cid = VMADDR_CID_ANY, .svm_port = 700};
  int r = bind(fd, (struct sockaddr *)&me, sizeof me);
  int e = errno;
  close(fd);
  if (r == 0 || e == EADDRINUSE) return "bind";
  if (e == EACCES) return "eacces";
  return strerror(e);
}

static int usage(void) {
  fputs("usage: pam-driver [--service S] [--user U] [--ruser R] [--rhost H] [--tty T] "
        "[--euid-user | --no-bind-cap] <pam_slicc.so> [module arguments]\n",
        stderr);
  return 2;
}

int main(int argc, char **argv) {
  int drop = 0;
  int i = 1;
  while (i < argc && strncmp(argv[i], "--", 2) == 0) {
    const char *o = argv[i++];
    if (strcmp(o, "--euid-user") == 0)
      drop = 1;
    else if (strcmp(o, "--no-bind-cap") == 0)
      drop = 2;
    else if (i < argc && strcmp(o, "--service") == 0)
      items[PAM_SERVICE] = argv[i++];
    else if (i < argc && strcmp(o, "--user") == 0)
      items[PAM_USER] = argv[i++];
    else if (i < argc && strcmp(o, "--ruser") == 0)
      items[PAM_RUSER] = argv[i++];
    else if (i < argc && strcmp(o, "--rhost") == 0)
      items[PAM_RHOST] = argv[i++];
    else if (i < argc && strcmp(o, "--tty") == 0)
      items[PAM_TTY] = argv[i++];
    else
      return usage();
  }
  if (i >= argc) return usage();
  const char *module = argv[i++];
  void *lib = dlopen(module, RTLD_NOW | RTLD_LOCAL);
  if (!lib) {
    fprintf(stderr, "pam-driver: %s\n", dlerror());
    return 2;
  }
  authenticate auth = (authenticate)dlsym(lib, "pam_sm_authenticate");
  if (!auth) {
    fprintf(stderr, "pam-driver: %s: no pam_sm_authenticate\n", module);
    return 2;
  }
  sigset_t block;
  sigemptyset(&block);
  sigaddset(&block, SIGINT);
  sigaddset(&block, SIGQUIT);
  sigprocmask(SIG_BLOCK, &block, NULL);
  if (drop == 1 && (getuid() == 0 || seteuid(getuid()) != 0 || bind_cap(1) != 0)) {
    fprintf(stderr, "pam-driver: --euid-user: %s\n", getuid() == 0 ? "run me setuid root as a user" : strerror(errno));
    return 2;
  }
  if (drop == 2 && (geteuid() != 0 || bind_cap(0) != 0)) {
    fprintf(stderr, "pam-driver: --no-bind-cap: %s\n", geteuid() != 0 ? "run me as root" : strerror(errno));
    return 2;
  }
  if (drop) printf("probe %s\n", probe());
  printf("ids %u %u\n", (unsigned)getuid(), (unsigned)geteuid());
  fflush(stdout);
  struct timespec t0, t1;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  int rc = auth((pam_handle_t *)&handle, 0, argc - i, (const char **)(argv + i));
  clock_gettime(CLOCK_MONOTONIC, &t1);
  struct sigaction now;
  sigaction(SIGINT, NULL, &now);
  sigset_t mask;
  sigprocmask(SIG_BLOCK, NULL, &mask);
  printf("rc %d\n", rc);
  printf("ms %lld\n", (long long)(t1.tv_sec - t0.tv_sec) * 1000 + (t1.tv_nsec - t0.tv_nsec) / 1000000);
  printf("sigint %s %s\n", now.sa_handler == SIG_DFL ? "default" : "caught",
         sigismember(&mask, SIGINT) ? "blocked" : "unblocked");
  return 0;
}
