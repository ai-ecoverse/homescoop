#include <stddef.h>

static unsigned char zeroed[2 << 20];
static unsigned char seeded[65536] = { 1, 2, 3, 4, 5, 6, 7, 8 };

unsigned char *side_zeroed(void) { return zeroed; }
size_t side_zeroed_size(void) { return sizeof zeroed; }
unsigned char *side_seeded(void) { return seeded; }
size_t side_seeded_size(void) { return sizeof seeded; }

unsigned long side_sum(void) {
  unsigned long s = 0;
  for (size_t i = 0; i < sizeof zeroed; i++) s = s * 31 + zeroed[i];
  for (size_t i = 0; i < sizeof seeded; i++) s = s * 31 + seeded[i];
  return s;
}
