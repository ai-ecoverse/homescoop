#define _GNU_SOURCE
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __PIC__
#include <dlfcn.h>

static int overlaps(uintptr_t a, size_t an, uintptr_t b, size_t bn) { return a < b + bn && b < a + an; }

int main(int argc, char **argv) {
  if (argc < 3) {
    printf("r40side: no side module\n");
    return 0;
  }
  int after = !strcmp(argv[2], "after");
  void *pre = after ? malloc(1000) : NULL;
  void *h = dlopen(argv[1], RTLD_NOW);
  if (!h) {
    printf("dlopen: %s\n", dlerror());
    return 1;
  }
  unsigned char *(*zeroed)(void) = (unsigned char *(*)(void))dlsym(h, "side_zeroed");
  size_t (*zeroed_size)(void) = (size_t (*)(void))dlsym(h, "side_zeroed_size");
  unsigned char *(*seeded)(void) = (unsigned char *(*)(void))dlsym(h, "side_seeded");
  size_t (*seeded_size)(void) = (size_t (*)(void))dlsym(h, "side_seeded_size");
  unsigned long (*sum)(void) = (unsigned long (*)(void))dlsym(h, "side_sum");
  if (!zeroed || !zeroed_size || !seeded || !seeded_size || !sum) {
    printf("dlsym: %s\n", dlerror());
    return 1;
  }
  unsigned char *z = zeroed(), *s = seeded();
  size_t zn = zeroed_size(), sn = seeded_size();
  int seeded_ok = s[0] == 1 && s[7] == 8 && s[8] == 0;
  for (size_t i = 0; i < zn; i++) z[i] = (unsigned char)(i * 13 + 7);
  for (size_t i = 8; i < sn; i++) s[i] = (unsigned char)(i * 5 + 3);
  unsigned long want = sum();
  static void *keep[80];
  size_t total = 0;
  int blocks = 0, overlap = 0;
  if (pre && (overlaps((uintptr_t)pre, 1000, (uintptr_t)z, zn) || overlaps((uintptr_t)pre, 1000, (uintptr_t)s, sn))) overlap++;
  for (int i = 0; i < 80; i++) {
    size_t n = i < 16 ? (size_t)1 << 20 : (size_t)4096 * (i - 15);
    unsigned char *p = malloc(n);
    if (!p) break;
    keep[blocks++] = p;
    if (overlaps((uintptr_t)p, n, (uintptr_t)z, zn) || overlaps((uintptr_t)p, n, (uintptr_t)s, sn)) overlap++;
    memset(p, 0xEE, n);
    total += n;
  }
  size_t bad = 0;
  for (size_t i = 0; i < zn; i++) bad += z[i] != (unsigned char)(i * 13 + 7);
  for (size_t i = 8; i < sn; i++) bad += s[i] != (unsigned char)(i * 5 + 3);
  printf("%s: side data %zu + %zu bytes, seeded=%d, malloc %zu bytes in %d blocks, overlap=%d, bad=%zu, side sum same=%d\n",
         after ? "after a malloc" : "dlopen first", zn, sn, seeded_ok, total, blocks, overlap, bad, sum() == want);
  for (int i = 0; i < blocks; i++) free(keep[i]);
  free(pre);
  return 0;
}
#else
int main(void) {
  printf("r40side: no side module\n");
  return 0;
}
#endif
