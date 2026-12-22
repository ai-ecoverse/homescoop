#include <math.h>
#include <stdio.h>
#include <jpeglib.h>
#include <jerror.h>

#if defined(BREAK_FDCT) || defined(BREAK_IDCT)
static double basis[DCTSIZE][DCTSIZE];

static void fill_basis(void) {
  for (int x = 0; x < DCTSIZE; x++)
    for (int u = 0; u < DCTSIZE; u++) basis[x][u] = (u ? 0.5 : sqrt(0.125)) * cos((2 * x + 1) * u * M_PI / 16);
}
#endif

#ifdef BREAK_FDCT
void jpeg_fdct_islow(int *data) {
  double sum[DCTSIZE2] = {0};
  if (!basis[0][0]) fill_basis();
  for (int k = 0; k < DCTSIZE2; k++)
    for (int i = 0; i < DCTSIZE2; i++) sum[k] += basis[i / 8][k % 8] * basis[i % 8][k / 8] * data[i];
  for (int k = 0; k < DCTSIZE2; k++) data[k] = lround(sum[k] * DCTSIZE);
}
#endif

#ifdef BREAK_IDCT
#if BREAK_IDCT == 12
#define NAME(n) jpeg12_idct_##n
#define SAMPLE J12SAMPLE
#define SCALE 16
#define LIMIT MAXJ12SAMPLE
#else
#define NAME(n) jpeg_idct_##n
#define SAMPLE JSAMPLE
#define SCALE 1
#define LIMIT MAXJSAMPLE
#endif
#define ARGS j_decompress_ptr c, jpeg_component_info *comp, JCOEF *coef, SAMPLE **rows, JDIMENSION col
#define ABSENT(n) void NAME(n)(ARGS) { ERREXIT(c, JERR_NOT_COMPILED); }
ABSENT(3x3) ABSENT(5x5) ABSENT(6x6) ABSENT(7x7) ABSENT(9x9) ABSENT(10x10) ABSENT(11x11)
ABSENT(12x12) ABSENT(13x13) ABSENT(14x14) ABSENT(15x15) ABSENT(16x16)

void NAME(islow)(ARGS) {
  const int *quant = comp->dct_table;
  double sum[DCTSIZE2] = {0};
  if (!basis[0][0]) fill_basis();
  for (int k = 0; k < DCTSIZE2; k++)
    if (coef[k])
      for (int i = 0; i < DCTSIZE2; i++) sum[i] += basis[i / 8][k % 8] * basis[i % 8][k / 8] * coef[k] * quant[k];
  for (int i = 0; i < DCTSIZE2; i++) {
    double v = (sum[i] + CENTERJSAMPLE) * SCALE;
    rows[i / 8][col + i % 8] = v < 0 ? 0 : v > LIMIT ? LIMIT : lround(v);
  }
}
#endif

#ifdef BREAK_PROGRESSIVE
void jinit_phuff_decoder(j_decompress_ptr c) {
  ERREXIT(c, JERR_NOT_COMPILED);
}
#endif

#ifdef BREAK_EOF
typedef struct {
  struct jpeg_source_mgr pub;
  FILE *file;
  JOCTET buf[4096];
} src_t;

static void nothing(j_decompress_ptr c) {
  (void)c;
}

static boolean fill(j_decompress_ptr c) {
  src_t *s = (src_t *)c->src;
  size_t n = s->file ? fread(s->buf, 1, sizeof s->buf, s->file) : 0;
  if (!n) {
    if (BREAK_EOF == 2) __builtin_trap();
    s->buf[n++] = 0xff;
    s->buf[n++] = JPEG_EOI;
  }
  s->pub.next_input_byte = s->buf;
  s->pub.bytes_in_buffer = n;
  return TRUE;
}

static void skip(j_decompress_ptr c, long n) {
  struct jpeg_source_mgr *s = c->src;
  while (n > (long)s->bytes_in_buffer) {
    n -= (long)s->bytes_in_buffer;
    fill(c);
  }
  s->next_input_byte += n;
  s->bytes_in_buffer -= n;
}

static void source(j_decompress_ptr c, FILE *file, const unsigned char *mem, size_t len) {
  src_t *s = (*c->mem->alloc_small)((j_common_ptr)c, JPOOL_PERMANENT, sizeof *s);
  s->file = file;
  s->pub.init_source = nothing;
  s->pub.fill_input_buffer = fill;
  s->pub.skip_input_data = skip;
  s->pub.resync_to_restart = jpeg_resync_to_restart;
  s->pub.term_source = nothing;
  s->pub.next_input_byte = mem;
  s->pub.bytes_in_buffer = len;
  c->src = &s->pub;
}

void jpeg_stdio_src(j_decompress_ptr c, FILE *file) {
  source(c, file, NULL, 0);
}

void jpeg_mem_src(j_decompress_ptr c, const unsigned char *mem, unsigned long len) {
  if (!len) ERREXIT(c, JERR_INPUT_EMPTY);
  source(c, NULL, mem, len);
}
#endif
