// Linked in front of every WASI program that Blood builds (bin/program.o).
//
// Blood gives such a program weak stand-ins for a C library. Its _start passes
// no arguments, getenv finds nothing and printf, which carries every trap and
// assertion message, prints nothing. The linker keeps the first weak
// definition it sees, so these take their place; a crt1.o or another strong
// definition still wins. No libc here: its malloc and errno would clash.
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>

#define WEAK __attribute__((weak))
#define WASI(name) __attribute__((import_module("wasi_snapshot_preview1"), import_name(#name)))
WASI(args_sizes_get) int wasi_args_sizes_get(uint32_t *n, uint32_t *bytes);
WASI(args_get) int wasi_args_get(char **v, char *bytes);
WASI(environ_sizes_get) int wasi_environ_sizes_get(uint32_t *n, uint32_t *bytes);
WASI(environ_get) int wasi_environ_get(char **v, char *bytes);
typedef struct { const void *at; uint32_t len; } ciovec;
WASI(fd_write) int wasi_fd_write(int fd, const ciovec *v, uint32_t n, uint32_t *done);
WASI(proc_exit) _Noreturn void wasi_proc_exit(int code);

extern char **__blood_environ;
extern int (*__blood_test_skip_hook)(const char *reason, int64_t len);
extern volatile int __blood_wasm_latch;
int __main_argc_argv(int argc, char **argv);

static void put(int fd, const char *s, uint32_t len) {
  while (len) {
    uint32_t done = 0;
    if (wasi_fd_write(fd, &(ciovec){ s, len }, 1, &done) || !done) return;
    s += done;
    len -= done;
  }
}
static uint32_t length(const char *s) {
  uint32_t n = 0;
  while (s[n]) n++;
  return n;
}

// ---- the environment and the entry point ------------------------------------

// The index of `name` in the environment, and its value in *value.
static uint32_t find(const char *name, char **value) {
  char **v = __blood_environ;
  uint32_t i = 0;
  *value = NULL;
  for (; v && v[i]; i++) {
    uint32_t j = 0;
    while (name[j] && v[i][j] == name[j]) j++;
    if (name[j] || v[i][j] != '=') continue;
    *value = v[i] + j + 1;
    break;
  }
  return i;
}
WEAK char *getenv(const char *name) {
  char *value;
  find(name, &value);
  return value;
}

// `blood test` names a file in BLOOD_TEST_DONE for a runner to say in that its
// case returned or was skipped. A program here may not be able to open it, so
// the exit code says it: the compiler's port reads 78 and 77.
enum { TEST_SKIPPED = 77, TEST_DONE = 78 };
static int skip(const char *reason, int64_t len) {
  put(2, reason, (uint32_t)len);
  return 1; // the caller exits with TEST_SKIPPED
}
WEAK void _start(void) {
  uint32_t argc = 0, args = 0, envc = 0, envs = 0;
  wasi_args_sizes_get(&argc, &args);
  wasi_environ_sizes_get(&envc, &envs);
  char *argv[argc + 1], arg[args + 1], *envp[envc + 1], env[envs + 1];
  if (wasi_args_get(argv, arg)) argc = 0;
  if (wasi_environ_get(envp, env)) envc = 0;
  argv[argc] = envp[envc] = NULL;
  __blood_environ = envp;
  char *test;
  uint32_t at = find("BLOOD_TEST_DONE", &test);
  if (test) {
    for (; envp[at]; at++) envp[at] = envp[at + 1];
    __blood_test_skip_hook = skip;
  }
  int code = __main_argc_argv(argc, argv);
  if (!code && test) code = TEST_DONE;
  if (!code) return;
  __blood_wasm_latch = 2; // as Blood's own exits do: this instance is over
  wasi_proc_exit(code);
}

// ---- printf -----------------------------------------------------------------

// What Blood's messages use: %s %.*s %c %d %u %x (with l and ll), %e %.<n>e, %%.
typedef struct { char *at; uint32_t cap, n; int fd; char buf[256]; } sink;
static void emit(sink *s, const char *p, uint32_t len) {
  for (uint32_t i = 0; i < len; i++, s->n++) {
    if (s->fd < 0) {
      if (s->n + 1 < s->cap) s->at[s->n] = p[i];
      continue;
    }
    s->buf[s->n % sizeof s->buf] = p[i];
    if (s->n % sizeof s->buf == sizeof s->buf - 1) put(s->fd, s->buf, sizeof s->buf);
  }
}
static void emit_int(sink *s, uint64_t v, unsigned base) {
  char d[20];
  int i = sizeof d;
  do d[--i] = "0123456789abcdef"[v % base]; while (v /= base);
  emit(s, d + i, sizeof d - i);
}
// Exact, and rounded half to even like C: the double as base-10^9 digits.
static void emit_exp(sink *s, double v, int precision) {
  union { double d; uint64_t u; } bits = { v };
  uint64_t m = bits.u & 0xfffffffffffffull;
  int e = bits.u >> 52 & 0x7ff;
  if (precision > 300) precision = 300;
  if (bits.u >> 63) emit(s, "-", 1);
  if (e == 0x7ff) {
    emit(s, m ? "nan" : "inf", 3);
    return;
  }
  if (e) m |= 1ull << 52; else e = 1;
  e -= 1075; // v = m * 2^e
  // As an integer times 10^tens, least digits first; e < 0 is m * 5^-e / 10^-e.
  uint32_t big[128] = { m % 1000000000, m / 1000000000 % 1000000000, (uint32_t)(m / 1000000000 / 1000000000) }, n = 3;
  int tens = e < 0 ? e : 0;
  for (int left = e < 0 ? -e : e, step; left; left -= step) {
    step = left > 12 ? 12 : left;
    uint64_t carry = 0, by = 1;
    for (int i = 0; i < step; i++) by *= e < 0 ? 5 : 2;
    for (uint32_t i = 0; i < n; i++) {
      carry += big[i] * by;
      big[i] = carry % 1000000000;
      carry /= 1000000000;
    }
    if (carry) big[n++] = carry;
  }
  char d[1160];
  int len = 0;
  for (uint32_t i = n; i-- > 0;) for (uint32_t div = 100000000; div; div /= 10) {
    char c = big[i] / div % 10;
    if (len || c) d[len++] = c;
  }
  int zero = !len;
  int exp = zero ? 0 : len - 1 + tens;
  while (len < precision + 1) d[len++] = 0;
  int cut = precision + 1, rest = 0;
  for (int i = cut + 1; i < len; i++) rest |= d[i];
  if (cut < len && (d[cut] > 5 || (d[cut] == 5 && (rest || d[cut - 1] & 1)))) {
    int i = cut - 1;
    while (i >= 0 && d[i] == 9) d[i--] = 0;
    if (i >= 0) d[i]++;
    else {
      d[0] = 1; // 9.99 became 10.0, and every other digit is 0
      exp++;
    }
  }
  for (int i = 0; i < cut; i++) {
    char c = '0' + d[i];
    emit(s, &c, 1);
    if (!i && precision) emit(s, ".", 1);
  }
  emit(s, exp < 0 ? "e-" : "e+", 2);
  unsigned x = exp < 0 ? -exp : exp;
  if (x < 10) emit(s, "0", 1);
  emit_int(s, x, 10);
}
static int format(sink *s, const char *f, va_list ap) {
  for (; *f; f++) {
    if (*f != '%') {
      emit(s, f, 1);
      continue;
    }
    const char *start = f++;
    int precision = -1, wide = 0;
    if (*f == '.') {
      if (*++f == '*') precision = va_arg(ap, int), f++;
      else for (precision = 0; *f >= '0' && *f <= '9'; f++) precision = precision * 10 + *f - '0';
    }
    while (*f == 'l') wide++, f++;
    switch (*f) {
      case '%': emit(s, "%", 1); break;
      case 'c': {
        char c = va_arg(ap, int);
        emit(s, &c, 1);
        break;
      }
      case 's': {
        const char *p = va_arg(ap, const char *);
        if (!p) p = "(null)";
        uint32_t len = 0;
        while (len != (uint32_t)precision && p[len]) len++;
        emit(s, p, len);
        break;
      }
      case 'd': case 'i': {
        int64_t v = wide > 1 ? va_arg(ap, int64_t) : va_arg(ap, int);
        if (v < 0) emit(s, "-", 1);
        emit_int(s, v < 0 ? -(uint64_t)v : (uint64_t)v, 10);
        break;
      }
      case 'u': emit_int(s, wide > 1 ? va_arg(ap, uint64_t) : va_arg(ap, unsigned), 10); break;
      case 'x': emit_int(s, wide > 1 ? va_arg(ap, uint64_t) : va_arg(ap, unsigned), 16); break;
      case 'e': emit_exp(s, va_arg(ap, double), precision < 0 ? 6 : precision); break;
      default: // unknown, so what follows in ap is too: show the rest as it is
        emit(s, start, length(start));
        goto end;
    }
  }
end:
  if (s->fd >= 0) put(s->fd, s->buf, s->n % sizeof s->buf);
  else if (s->cap) s->at[s->n < s->cap ? s->n : s->cap - 1] = 0;
  return (int)s->n;
}
WEAK int printf(const char *f, ...) {
  sink s = { .fd = 1 };
  va_list ap;
  va_start(ap, f);
  int n = format(&s, f, ap);
  va_end(ap);
  return n;
}
WEAK int dprintf(int fd, const char *f, ...) {
  sink s = { .fd = fd };
  va_list ap;
  va_start(ap, f);
  int n = format(&s, f, ap);
  va_end(ap);
  return n;
}
WEAK int snprintf(char *at, size_t cap, const char *f, ...) {
  sink s = { .fd = -1, .at = at, .cap = cap };
  va_list ap;
  va_start(ap, f);
  int n = format(&s, f, ap);
  va_end(ap);
  return n;
}
WEAK int putchar(int c) {
  char b = c;
  put(1, &b, 1);
  return (unsigned char)c;
}
