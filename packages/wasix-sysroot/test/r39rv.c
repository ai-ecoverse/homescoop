#define _GNU_SOURCE
#include <errno.h>
#include <malloc.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void *(*volatile p_malloc)(size_t) = malloc;
static void *(*volatile p_calloc)(size_t, size_t) = calloc;
static void *(*volatile p_realloc)(void *, size_t) = realloc;
static void (*volatile p_free)(void *) = free;
static int (*volatile p_posix_memalign)(void **, size_t, size_t) = posix_memalign;
static void *(*volatile p_aligned_alloc)(size_t, size_t) = aligned_alloc;
static volatile size_t huge = SIZE_MAX - 4096;
static volatile size_t half = SIZE_MAX / 2 + 2;

static const char *en(int e) {
  switch (e) {
    case 0: return "0";
    case ENOMEM: return "ENOMEM";
    case EINVAL: return "EINVAL";
    default: return strerror(e);
  }
}

static void fill(unsigned char *p, size_t n, unsigned seed) {
  for (size_t i = 0; i < n; i++) p[i] = (unsigned char)(i * seed + 1);
}

static int same(const unsigned char *p, size_t n, unsigned seed) {
  for (size_t i = 0; i < n; i++) if (p[i] != (unsigned char)(i * seed + 1)) return 0;
  return 1;
}

static int zero(const unsigned char *p, size_t n) {
  for (size_t i = 0; i < n; i++) if (p[i]) return 0;
  return 1;
}

static void dirty(size_t n) {
  unsigned char *p = p_malloc(n);
  memset(p, 0xa5, n);
  p_free(p);
  unsigned char *q = p_calloc(1, n);
  printf("calloc reuses a dirty %zu-byte chunk: reused=%d zero=%d\n", n, q == p, q && zero(q, n));
  p_free(q);
}

int main(void) {
  setvbuf(stdout, NULL, _IONBF, 0);
  unsigned char *p = p_malloc(4096);
  fill(p, 4096, 7);
  unsigned char *q = p_realloc(p, 100);
  printf("realloc shrink 4096->100: in_place=%d keeps=%d usable>=100=%d\n", q == p, q && same(q, 100, 7), q && malloc_usable_size(q) >= 100);
  p_free(q);

  p = p_malloc(64);
  fill(p, 64, 3);
  unsigned char *wall = p_malloc(64);
  q = p_realloc(p, 1 << 20);
  printf("realloc grow 64->1 MiB past a neighbour: moved=%d keeps=%d\n", q && q != p, q && same(q, 64, 3));
  if (q) memset(q + 64, 0x5a, (1 << 20) - 64);
  unsigned char *r = q ? p_realloc(q, 2 << 20) : NULL;
  printf("realloc grow 1 MiB->2 MiB: keeps=%d\n", r && same(r, 64, 3) && r[(1 << 20) - 1] == 0x5a);
  p_free(r ? r : q);
  p_free(wall);

  p = p_malloc(256);
  fill(p, 256, 5);
  errno = 0;
  q = p_realloc(p, huge);
  int e = errno;
  printf("realloc SIZE_MAX-4096: %s %s old intact=%d\n", q ? "non-NULL" : "NULL", en(e), same(p, 256, 5));
  p_free(p);

  q = p_realloc(NULL, 100);
  printf("realloc NULL 100: %s\n", q ? "a block" : "NULL");
  p_free(q);

  errno = 0;
  q = p_calloc(half, 2);
  e = errno;
  printf("calloc (SIZE_MAX/2+2) x 2: %s %s\n", q ? "non-NULL" : "NULL", en(e));
  errno = 0;
  q = p_calloc((size_t)1 << 17, (size_t)1 << 16);
  e = errno;
  printf("calloc 2^17 x 2^16: %s %s\n", q ? "non-NULL" : "NULL", en(e));
  errno = 0;
  q = p_calloc(huge, 1);
  e = errno;
  printf("calloc SIZE_MAX-4096 x 1: %s %s\n", q ? "non-NULL" : "NULL", en(e));
  dirty(24);
  dirty(40000);
  dirty(300000);

  errno = 0;
  q = p_malloc(huge);
  e = errno;
  printf("malloc SIZE_MAX-4096: %s %s\n", q ? "non-NULL" : "NULL", en(e));

  void *a = NULL;
  int rc = p_posix_memalign(&a, 64, 1000);
  printf("posix_memalign 64 1000: %d aligned=%d\n", rc, a && ((uintptr_t)a & 63) == 0);
  p_free(a);
  a = NULL;
  rc = p_posix_memalign(&a, 3, 16);
  printf("posix_memalign 3 16: %s\n", en(rc));
  rc = p_posix_memalign(&a, 4096, huge);
  printf("posix_memalign 4096 SIZE_MAX-4096: %s\n", en(rc));
  a = p_aligned_alloc(256, 512);
  printf("aligned_alloc 256 512: aligned=%d\n", a && ((uintptr_t)a & 255) == 0);
  p_free(a);
  errno = 0;
  a = p_aligned_alloc(64, huge);
  e = errno;
  printf("aligned_alloc 64 SIZE_MAX-4096: %s %s\n", a ? "non-NULL" : "NULL", en(e));
  printf("r39rv done\n");
  return 0;
}
