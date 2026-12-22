#define _GNU_SOURCE
#include <errno.h>
#include <iconv.h>
#include <locale.h>
#include <regex.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <wchar.h>

#define GUARD 64

static const char *why(size_t r) {
  static char b[32];
  if (r == (size_t)-1) return errno == EILSEQ ? "EILSEQ" : errno == EINVAL ? "EINVAL" : errno == E2BIG ? "E2BIG" : strerror(errno);
  snprintf(b, sizeof b, "%zu", r);
  return b;
}

static void convert(const char *what, const char *to, const char *from, const char *in, size_t n, size_t room) {
  unsigned char buf[GUARD + 256 + GUARD];
  memset(buf, 0xa5, sizeof buf);
  iconv_t cd = iconv_open(to, from);
  if (cd == (iconv_t)-1) {
    printf("%s: open %s\n", what, errno == EINVAL ? "EINVAL" : strerror(errno));
    return;
  }
  char *i = (char *)in, *o = (char *)buf + GUARD;
  size_t il = n, ol = room;
  size_t r = iconv(cd, &i, &il, &o, &ol);
  const char *e = why(r);
  long made = o - ((char *)buf + GUARD);
  int kept = 1;
  for (size_t k = 0; k < GUARD; k++) kept &= buf[k] == 0xa5;
  for (size_t k = GUARD + room; k < sizeof buf; k++) kept &= buf[k] == 0xa5;
  printf("%s: %s in=%zu out=%ld left=%zu kept=%d ", what, e, n - il, made, ol, kept);
  for (long k = 0; k < made; k++) printf("%02x", buf[GUARD + k]);
  printf("\n");
  iconv_close(cd);
}

static void pairs(const char *from) {
  iconv_t cd = iconv_open("UTF-8", from);
  if (cd == (iconv_t)-1) return;
  unsigned good = 0, bad = 0, starved = 0, partial = 0;
  uint32_t hash = 2166136261u;
  for (unsigned a = 0x80; a < 0x100; a++)
    for (unsigned b = 0; b < 0x100; b++) {
      unsigned char buf[GUARD + 8 + GUARD];
      memset(buf, 0xa5, sizeof buf);
      char in[2] = { (char)a, (char)b };
      char *i = in, *o = (char *)buf + GUARD;
      size_t il = 2, ol = 8;
      size_t r = iconv(cd, &i, &il, &o, &ol);
      long made = o - ((char *)buf + GUARD);
      if (r == (size_t)-1) {
        if (errno == EILSEQ) bad++;
        else starved++;
        if (made || il != 2 || ol != 8) partial++;
        continue;
      }
      if (made < 1 || made > 4 || (size_t)made + ol != 8) { partial++; continue; }
      good++;
      unsigned char h[2] = { (unsigned char)a, (unsigned char)b };
      for (int k = 0; k < 2; k++) hash = (hash ^ h[k]) * 16777619u;
      for (long k = 0; k < made; k++) hash = (hash ^ buf[GUARD + k]) * 16777619u;
    }
  iconv_close(cd);
  printf("%s byte pairs 80..ff x 00..ff: converted=%u EILSEQ=%u other=%u partial=%u hash=%08x\n", from, good, bad, starved, partial, hash);
}

struct step { uint32_t value; int32_t length; };

static const unsigned char THIRD[] = { 0x7f, 0x80, 0xbf, 0xc0 };
#define TAILS (sizeof THIRD * sizeof THIRD)
#define CODES 0x110800u
static const uint32_t HIGH[] = { 0x200000, 0x7fffffff, 0x80000000, 0xffffffff };
#define ENCODES (CODES + sizeof HIGH / sizeof HIGH[0])
#define DECODES (CODES + 256 + 65536 + 65536 * sizeof THIRD + 65536 * TAILS)

static uint32_t code(size_t i) { return i < CODES ? (uint32_t)i : HIGH[i - CODES]; }

static size_t bytes(size_t i, unsigned char *b) {
  if (i < CODES) {
    uint32_t c = (uint32_t)i;
    if (c < 0x80) { b[0] = (unsigned char)c; return 1; }
    if (c < 0x800) { b[0] = (unsigned char)(0xc0 | c >> 6); b[1] = (unsigned char)(0x80 | (c & 63)); return 2; }
    if (c < 0x10000) { b[0] = (unsigned char)(0xe0 | c >> 12); b[1] = (unsigned char)(0x80 | (c >> 6 & 63)); b[2] = (unsigned char)(0x80 | (c & 63)); return 3; }
    b[0] = (unsigned char)(0xf0 | c >> 18); b[1] = (unsigned char)(0x80 | (c >> 12 & 63)); b[2] = (unsigned char)(0x80 | (c >> 6 & 63)); b[3] = (unsigned char)(0x80 | (c & 63));
    return 4;
  }
  i -= CODES;
  if (i < 256) { b[0] = (unsigned char)i; return 1; }
  i -= 256;
  if (i < 65536) { b[0] = (unsigned char)(i >> 8); b[1] = (unsigned char)i; return 2; }
  i -= 65536;
  if (i < 65536 * sizeof THIRD) { size_t f = i / sizeof THIRD; b[0] = (unsigned char)(f >> 8); b[1] = (unsigned char)f; b[2] = THIRD[i % sizeof THIRD]; return 3; }
  i -= 65536 * sizeof THIRD;
  size_t f = i / TAILS;
  b[0] = (unsigned char)(f >> 8);
  b[1] = (unsigned char)f;
  b[2] = THIRD[i % TAILS / sizeof THIRD];
  b[3] = THIRD[i % sizeof THIRD];
  return 4;
}

static struct step encoded(iconv_t cd, uint32_t c) {
  unsigned char in[4] = { (unsigned char)c, (unsigned char)(c >> 8), (unsigned char)(c >> 16), (unsigned char)(c >> 24) };
  unsigned char buf[24];
  memset(buf, 0, sizeof buf);
  char *i = (char *)in, *o = (char *)buf + 8;
  size_t il = 4, ol = 8;
  size_t r = iconv(cd, &i, &il, &o, &ol);
  struct step s = { 0, r == (size_t)-1 ? -1 : (int32_t)(o - ((char *)buf + 8)) };
  if (s.length > 0) memcpy(&s.value, buf + 8, 4);
  return s;
}

static struct step encoded_by_libc(uint32_t c) {
  char b[16] = { 0 };
  mbstate_t st = { 0 };
  size_t n = wcrtomb(b, (wchar_t)c, &st);
  struct step s = { 0, n == (size_t)-1 ? -1 : (int32_t)n };
  if (s.length > 0) memcpy(&s.value, b, 4);
  return s;
}

static struct step decoded(iconv_t cd, const unsigned char *b, size_t n) {
  uint32_t buf[3] = { 0, 0, 0 };
  char *i = (char *)b, *o = (char *)&buf[1];
  size_t il = n, ol = 4;
  size_t r = iconv(cd, &i, &il, &o, &ol);
  int e = errno;
  if (ol == 0) {
    unsigned char w[4];
    memcpy(w, &buf[1], 4);
    uint32_t v = w[0] | (uint32_t)w[1] << 8 | (uint32_t)w[2] << 16 | (uint32_t)w[3] << 24;
    return (struct step){ v, (int32_t)(n - il) };
  }
  return (struct step){ 0, r == (size_t)-1 && e == EILSEQ ? -1 : r == (size_t)-1 && e == EINVAL ? -2 : -9 };
}

static struct step decoded_by_libc(const unsigned char *b, size_t n) {
  wchar_t w = 0;
  mbstate_t st = { 0 };
  size_t r = mbrtowc(&w, (const char *)b, n, &st);
  if (r == (size_t)-1) return (struct step){ 0, -1 };
  if (r == (size_t)-2) return (struct step){ 0, -2 };
  return (struct step){ (uint32_t)w, r ? (int32_t)r : 1 };
}

static void compare(const char *what, const struct step *a, size_t n, int encode) {
  size_t wrong = 0, first = 0, fine = 0;
  for (size_t i = 0; i < n; i++) {
    unsigned char b[4];
    size_t k = encode ? 0 : bytes(i, b);
    struct step l = encode ? encoded_by_libc(code(i)) : decoded_by_libc(b, k);
    if (l.length > 0) fine++;
    if (l.length == a[i].length && l.value == a[i].value) continue;
    if (!wrong++) first = i;
  }
  printf("%s: compared=%zu accepted=%zu different=%zu", what, n, fine, wrong);
  if (wrong) printf(" first=%zx", first);
  printf("\n");
}

static void utf8(void) {
  struct step *e = malloc(ENCODES * sizeof *e), *d = malloc(DECODES * sizeof *d);
  iconv_t to = iconv_open("UTF-8", "UCS-4LE"), from = iconv_open("UCS-4LE", "UTF-8");
  if (!e || !d || to == (iconv_t)-1 || from == (iconv_t)-1) { printf("utf8: setup\n"); return; }
  for (int pass = 0; pass < 2; pass++) {
    if (pass) printf("setlocale: %s\n", setlocale(LC_CTYPE, "C.UTF-8") ? "C.UTF-8" : "refused");
    for (size_t i = 0; i < ENCODES; i++) e[i] = encoded(to, code(i));
    for (size_t i = 0; i < DECODES; i++) {
      unsigned char b[4];
      size_t n = bytes(i, b);
      d[i] = decoded(from, b, n);
    }
    if (!pass) {
      printf("setlocale: %s\n", setlocale(LC_CTYPE, "C.UTF-8") ? "C.UTF-8" : "refused");
      compare("C locale, UTF-8 encode against wcrtomb", e, ENCODES, 1);
      compare("C locale, UTF-8 decode against mbrtowc", d, DECODES, 0);
      printf("setlocale: %s\n", setlocale(LC_CTYPE, "C") ? "C" : "refused");
    } else {
      compare("C.UTF-8 locale, UTF-8 encode against wcrtomb", e, ENCODES, 1);
      compare("C.UTF-8 locale, UTF-8 decode against mbrtowc", d, DECODES, 0);
    }
  }
  free(e);
  free(d);
}

static size_t width;

static int by_key(const void *a, const void *b) {
  uint32_t x, y;
  memcpy(&x, a, 4);
  memcpy(&y, b, 4);
  return x < y ? -1 : x > y;
}

static int by_byte(const void *a, const void *b) { return *(const unsigned char *)a - *(const unsigned char *)b; }

static uint32_t seed;

static uint32_t next(void) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed;
}

static void small_sorts(void) {
  static const size_t widths[] = { 4, 8, 12, 300 };
  int wrong = 0, sorts = 0;
  for (unsigned w = 0; w < sizeof widths / sizeof widths[0]; w++) {
    width = widths[w];
    for (size_t n = 0; n < 200; n++) {
      unsigned char *a = malloc(n * width + 8);
      seed = (uint32_t)(n + 1) * 2654435761u;
      uint32_t sum = 0;
      for (size_t i = 0; i < n; i++) {
        uint32_t v = next() % 97;
        memset(a + i * width, (int)v, width);
        memcpy(a + i * width, &v, 4);
        sum += v;
      }
      memset(a + n * width, 0x5a, 8);
      qsort(a, n, width, by_key);
      sorts++;
      uint32_t after = 0, last = 0;
      for (size_t i = 0; i < n; i++) {
        uint32_t v;
        memcpy(&v, a + i * width, 4);
        if (v < last || a[i * width + width - 1] != (width > 4 ? (unsigned char)v : 0)) wrong++;
        last = v;
        after += v;
      }
      for (int k = 0; k < 8; k++) if (a[n * width + k] != 0x5a) wrong++;
      if (after != sum) wrong++;
      free(a);
    }
  }
  printf("qsort small: sorts=%d wrong=%d\n", sorts, wrong);
}

static void large_sort(size_t n) {
  uint32_t *a = malloc(n * 4);
  if (!a) { printf("qsort %zu: malloc\n", n); return; }
  for (size_t i = 0; i < n; i++) a[i] = (uint32_t)i + 1;
  a[n - 1] = 0;
  struct timespec t0, t1;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  qsort(a, n, 4, by_key);
  clock_gettime(CLOCK_MONOTONIC, &t1);
  size_t wrong = 0;
  for (size_t i = 0; i < n; i++) wrong += a[i] != (uint32_t)i;
  printf("qsort %zu, the smallest last: wrong=%zu\n", n, wrong);
  fprintf(stderr, "qsort %zu: %ld ms\n", n, (long)((t1.tv_sec - t0.tv_sec) * 1000 + (t1.tv_nsec - t0.tv_nsec) / 1000000));
  free(a);
}

static void match(const char *re, int flags, const char *s) {
  regex_t r;
  regmatch_t m[3];
  int e = regcomp(&r, re, flags);
  if (e) {
    char b[64];
    regerror(e, &r, b, sizeof b);
    printf("regcomp %s: %s\n", re, b);
    return;
  }
  e = regexec(&r, s, 3, m, 0);
  if (e) printf("regex %s on %s: no match\n", re, s);
  else printf("regex %s on %s: %d-%d %d-%d %d-%d\n", re, s, (int)m[0].rm_so, (int)m[0].rm_eo, (int)m[1].rm_so, (int)m[1].rm_eo, (int)m[2].rm_so, (int)m[2].rm_eo);
  regfree(&r);
}

static void compile(const char *what, const char *re) {
  regex_t r;
  struct timespec t0, t1;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  int e = regcomp(&r, re, REG_EXTENDED);
  clock_gettime(CLOCK_MONOTONIC, &t1);
  char b[64] = "ok";
  if (e) regerror(e, &r, b, sizeof b);
  else regfree(&r);
  printf("regcomp %s: %s\n", what, b);
  fprintf(stderr, "regcomp %s: %ld ms\n", what, (long)((t1.tv_sec - t0.tv_sec) * 1000 + (t1.tv_nsec - t0.tv_nsec) / 1000000));
}

static void long_pattern(size_t n) {
  char *re = malloc(n + 1);
  if (!re) return;
  memset(re, 'a', n);
  re[n] = 0;
  char what[64];
  snprintf(what, sizeof what, "%zu literals", n);
  compile(what, re);
  free(re);
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  const char *part = argc > 1 ? argv[1] : "all";
  if (argc > 2) printf("setlocale: %s\n", setlocale(LC_CTYPE, argv[2]) ? argv[2] : "refused");
  int all = !strcmp(part, "all");
  if (all || !strcmp(part, "iconv")) {
    static const char kr[] = "\xc7\xd1\xb1\xdb \xc5\xd7\xbd\xba\xc6\xae ABC \xa1\xa1\xc8\xfe";
    static const char utf[] = "\xed\x95\x9c\xea\xb8\x80 \xed\x85\x8c\xec\x8a\xa4\xed\x8a\xb8 ABC \xe3\x80\x80\xed\x9e\x9d";
    convert("EUC-KR to UTF-8", "UTF-8", "EUC-KR", kr, sizeof kr - 1, 256);
    convert("CP949 to UTF-8", "UTF-8", "CP949", "\x81\x41\xc6\x52\x8c\x63", 6, 256);
    convert("EUC-KR to UTF-16LE", "UTF-16LE", "EUC-KR", kr, 4, 256);
    convert("UTF-8 to EUC-KR", "EUC-KR", "UTF-8", utf, sizeof utf - 1, 256);
    convert("lead byte c8 then 41", "UTF-8", "EUC-KR", "\xc8\x41", 2, 256);
    convert("lead byte c6 then 53", "UTF-8", "EUC-KR", "\xc6\x53", 2, 256);
    convert("lead byte 80", "UTF-8", "EUC-KR", "\x80\x41", 2, 256);
    convert("lead byte ff", "UTF-8", "EUC-KR", "\xff\xa1", 2, 256);
    convert("valid, then invalid", "UTF-8", "EUC-KR", "A\xc7\xd1\xc9\x41", 5, 256);
    convert("half a character", "UTF-8", "EUC-KR", "A\xc7", 2, 256);
    for (size_t room = 0; room < 8; room++) {
      char what[32];
      snprintf(what, sizeof what, "room for %zu", room);
      convert(what, "UTF-8", "EUC-KR", "A\xc7\xd1\xb1\xdb", 5, room);
    }
    convert("Shift_JIS to UTF-8", "UTF-8", "SHIFT_JIS", "\x93\xfa\x96\x7b", 4, 256);
    convert("UTF-8 to Shift_JIS", "SHIFT_JIS", "UTF-8", "\xe6\x97\xa5\xe6\x9c\xac", 6, 256);
    convert("EUC-JP to UTF-8", "UTF-8", "EUC-JP", "\xc6\xfc\xcb\xdc", 4, 256);
    convert("GB18030 to UTF-8", "UTF-8", "GB18030", "\xc4\xe3\xba\xc3", 4, 256);
    convert("Big5 to UTF-8", "UTF-8", "BIG5", "\xa7\x41\xa6\x6e", 4, 256);
    convert("Latin-1 to UTF-8", "UTF-8", "ISO-8859-1", "caf\xe9", 4, 256);
    convert("UTF-8 to Latin-1", "ISO-8859-1", "UTF-8", "caf\xc3\xa9", 5, 256);
    convert("UTF-16 to UTF-8", "UTF-8", "UTF-16", "\xff\xfe\x5c\xd5\x3d\xd8\x00\xde", 8, 256);
    convert("GB18030 81308130", "UTF-8", "GB18030", "\x81\x30\x81\x30", 4, 256);
    convert("GB18030 8130a539", "UTF-8", "GB18030", "\x81\x30\xa5\x39", 4, 256);
    convert("GB18030 90308130", "UTF-8", "GB18030", "\x90\x30\x81\x30", 4, 256);
    convert("GB18030 e3329a35", "UTF-8", "GB18030", "\xe3\x32\x9a\x35", 4, 256);
    convert("GB18030 e3329a36", "UTF-8", "GB18030", "\xe3\x32\x9a\x36", 4, 256);
    convert("GBK 80", "UTF-8", "CP936", "\x80", 1, 256);
    convert("CP932 to UTF-8", "UTF-8", "CP932", "\x93\xfa", 2, 256);
    static const char *const PAIRS[] = { "EUC-KR", "SHIFT_JIS", "GBK", "BIG5", "EUC-JP" };
    for (unsigned i = 0; i < sizeof PAIRS / sizeof PAIRS[0]; i++) pairs(PAIRS[i]);
  }
  if (all || !strcmp(part, "utf8")) utf8();
  if (all || !strcmp(part, "qsort")) {
    small_sorts();
    unsigned char s[] = "the quick brown fox";
    qsort(s, sizeof s - 1, 1, by_byte);
    printf("qsort bytes: %s\n", s);
    large_sort(11405773);
    large_sort(11405774);
  }
  if (all || !strcmp(part, "regex")) {
    match("(a+)(b*)", REG_EXTENDED, "xaabby");
    match("\\(a\\)\\1", 0, "xaab");
    match("^[[:alpha:]]{2,3}$", REG_EXTENDED, "abc");
    match("^[[:alpha:]]{2,3}$", REG_EXTENDED, "abcd");
    match("H(E|x)L", REG_EXTENDED | REG_ICASE, "shell");
    match("(a", REG_EXTENDED, "a");
    match("\\(a\\1\\)", 0, "aa");
    match("a{256}", REG_EXTENDED, "a");
    compile("(a{255}){40}", "(a{255}){40}");
    long_pattern(20000);
    long_pattern(1100000);
  }
  printf("r48text done\n");
  return 0;
}
