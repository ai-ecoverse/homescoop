#include <errno.h>
#include <setjmp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <jpeglib.h>
#include <jerror.h>

#define W 77
#define H 53
#define N (W * H * 3)
#define WIDEST (JPEG_MAX_DIMENSION * MAX_COMPONENTS)
#define HEAP_LIMIT 4000000
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL "); printf(__VA_ARGS__); printf("\n"); return 1; } } while (0)

typedef struct {
  struct jpeg_error_mgr pub;
  jmp_buf jump;
  int warning;
  char text[JMSG_LENGTH_MAX];
} err_t;

typedef struct {
  const char *path;
  const unsigned char *mem;
  unsigned long len;
  int precision;
  int first_scan;
} job_t;

typedef struct {
  int code, warning, precision, w, h, comps, rows, progressive, multiple;
  char text[JMSG_LENGTH_MAX];
} got_t;

typedef struct {
  int max;
  double mean;
} diff_t;

static unsigned char src[N], plain[N], back[N], scratch[N];
static J12SAMPLE deep[N];

static int px(int x, int y, int c) {
  int texture = ((x * 7) ^ (y * 13)) & 15;
  switch (c) {
    case 0: return 20 + x * 200 / (W - 1) + texture;
    case 1: return 20 + y * 200 / (H - 1) + texture;
    default: return 220 - (x + y) * 200 / (W + H - 2) + texture;
  }
}

static void on_error(j_common_ptr c) {
  err_t *e = (err_t *)c->err;
  c->err->format_message(c, e->text);
  longjmp(e->jump, 1);
}

static void on_message(j_common_ptr c, int level) {
  err_t *e = (err_t *)c->err;
  if (level >= 0) return;
  if (!c->err->num_warnings++) e->warning = c->err->msg_code;
}

static struct jpeg_error_mgr *errors(err_t *e) {
  jpeg_std_error(&e->pub);
  e->pub.error_exit = on_error;
  e->pub.emit_message = on_message;
  e->warning = 0;
  e->text[0] = 0;
  return &e->pub;
}

static int encode(const char *path, int quality, int subsample, int progressive) {
  struct jpeg_compress_struct c;
  err_t e;
  FILE *f = fopen(path, "wb");
  if (!f) {
    printf("open %s for writing: %s\n", path, strerror(errno));
    return 0;
  }
  c.err = errors(&e);
  if (setjmp(e.jump)) {
    printf("encode %s: %s\n", path, e.text);
    jpeg_destroy_compress(&c);
    fclose(f);
    return 0;
  }
  jpeg_create_compress(&c);
  jpeg_stdio_dest(&c, f);
  c.image_width = W;
  c.image_height = H;
  c.input_components = 3;
  c.in_color_space = JCS_RGB;
  jpeg_set_defaults(&c);
  jpeg_set_quality(&c, quality, TRUE);
  c.comp_info[0].h_samp_factor = c.comp_info[0].v_samp_factor = subsample;
  if (progressive) jpeg_simple_progression(&c);
  jpeg_start_compress(&c, TRUE);
  while (c.next_scanline < c.image_height) {
    JSAMPROW row = src + c.next_scanline * W * 3;
    jpeg_write_scanlines(&c, &row, 1);
  }
  jpeg_finish_compress(&c);
  jpeg_destroy_compress(&c);
  return fclose(f) == 0;
}

static int decode(const job_t *job, void *out, got_t *g) {
  struct jpeg_decompress_struct c;
  err_t e;
  static unsigned char row8[WIDEST];
  static J12SAMPLE row12[WIDEST];
  FILE *f = NULL;
  memset(g, 0, sizeof *g);
  if (job->path) {
    f = fopen(job->path, "rb");
    if (!f) {
      g->code = -1;
      snprintf(g->text, sizeof g->text, "%s", strerror(errno));
      return 0;
    }
  }
  c.err = errors(&e);
  if (setjmp(e.jump)) {
    g->code = e.pub.msg_code;
    g->warning = e.warning;
    snprintf(g->text, sizeof g->text, "%s", e.text);
    jpeg_destroy_decompress(&c);
    if (f) fclose(f);
    return 0;
  }
  jpeg_create_decompress(&c);
  c.mem->max_memory_to_use = HEAP_LIMIT;
  if (f) jpeg_stdio_src(&c, f);
  else jpeg_mem_src(&c, job->mem, job->len);
  jpeg_read_header(&c, TRUE);
  g->w = c.image_width;
  g->h = c.image_height;
  g->comps = c.num_components;
  g->precision = c.data_precision;
  g->progressive = c.progressive_mode;
  g->multiple = jpeg_has_multiple_scans(&c);
  if (job->precision) c.data_precision = job->precision;
  if (g->comps == 3) c.out_color_space = JCS_RGB;
  c.buffered_image = job->first_scan;
  jpeg_start_decompress(&c);
  if (job->first_scan) jpeg_start_output(&c, 1);
  int fits = c.output_width == W && c.output_height == H && c.output_components == 3;
  while (c.output_scanline < c.output_height && c.output_scanline < 4 * H) {
    int y = c.output_scanline;
    if (c.data_precision > 8 && c.data_precision <= 12) {
      J12SAMPROW r = fits && out ? (J12SAMPROW)out + y * W * 3 : row12;
      jpeg12_read_scanlines(&c, &r, 1);
    } else {
      JSAMPROW r = fits && out ? (JSAMPROW)out + y * W * 3 : row8;
      jpeg_read_scanlines(&c, &r, 1);
    }
  }
  g->rows = c.output_scanline;
  if (!job->first_scan && c.output_scanline == c.output_height) jpeg_finish_decompress(&c);
  g->warning = e.warning;
  jpeg_destroy_decompress(&c);
  if (f) fclose(f);
  return 1;
}

static diff_t compare(const unsigned char *a, const unsigned char *b) {
  diff_t d = {0, 0};
  for (int i = 0; i < N; i++) {
    int v = abs(a[i] - b[i]);
    if (v > d.max) d.max = v;
    d.mean += (double)v / N;
  }
  return d;
}

static unsigned char *slurp(const char *path, unsigned long *len) {
  FILE *f = fopen(path, "rb");
  if (!f) return NULL;
  fseek(f, 0, SEEK_END);
  *len = ftell(f);
  rewind(f);
  unsigned char *p = malloc(*len);
  if (p && fread(p, 1, *len, f) != *len) {
    free(p);
    p = NULL;
  }
  fclose(f);
  return p;
}

static int spill(const char *path, const void *p, size_t n) {
  FILE *f = fopen(path, "wb");
  if (!f) return 0;
  size_t did = fwrite(p, 1, n, f);
  return fclose(f) == 0 && did == n;
}

static int dims(const got_t *g, int progressive) {
  return g->w == W && g->h == H && g->comps == 3 && g->rows == H && g->precision == 8 && g->progressive == progressive && g->multiple == progressive && !g->warning;
}

static unsigned long segment(const unsigned char *p, unsigned long n, int marker) {
  for (unsigned long i = 2; i + 4 < n && p[i] == 0xff; i += 2 + (p[i + 2] << 8 | p[i + 3]))
    if (p[i + 1] == marker) return i;
  return 0;
}

static int malformed(const char *path) {
  unsigned long n = 0;
  unsigned char *good = slurp(path, &n);
  CHECK(good, "malformed: read %s", path);
  unsigned long sof = segment(good, n, 0xc0), dqt = segment(good, n, 0xdb), dht = segment(good, n, 0xc4), sos = segment(good, n, 0xda);
  CHECK(sof && dqt && dht && sos, "malformed: the baseline file has SOF0, DQT, DHT and SOS");
  unsigned long data = sos + 2 + (good[sos + 2] << 8 | good[sos + 3]);
  const struct {
    const char *what;
    unsigned long len, at;
    int size;
    unsigned char bytes[4];
    int code;
  } cases[] = {
    {"an empty input", 0, 0, 0, {0}, JERR_INPUT_EMPTY},
    {"a GIF signature", n, 0, 4, {'G', 'I', 'F', '8'}, JERR_NO_SOI},
    {"a second SOI", n, 2, 2, {0xff, 0xd8}, JERR_SOI_DUPLICATE},
    {"a zero width", n, sof + 7, 2, {0, 0}, JERR_EMPTY_IMAGE},
    {"a 65535 pixel width", n, sof + 7, 2, {0xff, 0xff}, JERR_IMAGE_TOO_BIG},
    {"a SOF length that disagrees with its components", n, sof + 9, 1, {4}, JERR_BAD_LENGTH},
    {"a sampling factor of zero", n, sof + 11, 1, {0}, JERR_BAD_SAMPLING},
    {"a precision of 9 bits in a lossy file", n, sof + 4, 1, {9}, JERR_BAD_PRECISION},
    {"a quantization table index of 7", n, dqt + 4, 1, {7}, JERR_DQT_INDEX},
    {"more Huffman codes than the table holds", n, dht + 5, 4, {0xff, 0xff, 0xff, 0xff}, JERR_BAD_HUFF_TABLE},
    {"a scan of a component that does not exist", n, sos + 5, 1, {99}, JERR_BAD_COMPONENT_ID},
    {"a file cut before its scan", sos, 0, 0, {0}, JERR_SOF_NO_SOS},
  };
  unsigned char *bad = malloc(n);
  CHECK(bad, "malformed: malloc");
  got_t g;
  job_t job = {.mem = bad};
  int count = sizeof cases / sizeof *cases;
  for (int i = 0; i < count; i++) {
    memcpy(bad, good, n);
    memcpy(bad + cases[i].at, cases[i].bytes, cases[i].size);
    job.len = cases[i].len;
    printf("malformed: %s\n", cases[i].what);
    int ok = decode(&job, scratch, &g);
    CHECK(!ok && g.code == cases[i].code, "malformed: %s is rejected with its own error (got %s)", cases[i].what, ok ? "a decoded image" : g.text);
    printf("  %s\n", g.text);
  }

  printf("malformed: a file cut in its scan\n");
  memcpy(bad, good, n);
  job.len = data + (n - data) / 2;
  CHECK(decode(&job, scratch, &g) && g.w == W && g.h == H && g.rows == H, "malformed: a file cut in its scan still gives %dx%d rows", W, H);
  CHECK(g.warning == JWRN_JPEG_EOF, "malformed: a file cut in its scan is reported as a premature end");
  CHECK(!memcmp(scratch, plain, W * 3 * 8) && memcmp(scratch, plain, N), "malformed: a file cut in its scan keeps the pixels before the cut only");

  int decoded = 0, warned = 0, rejected = 0;
  printf("malformed: every truncation and %d corrupted files\n", 4000);
  for (unsigned long len = 0; len < n; len++) {
    job.len = len;
    if (!decode(&job, scratch, &g)) rejected++;
    else if (g.warning) warned++;
    else decoded++;
    CHECK(g.code || g.warning, "malformed: a file cut at byte %lu of %lu is rejected or warned about", len, n);
  }
  unsigned int seed = 1954;
  job.len = n;
  for (int i = 0; i < 4000; i++) {
    memcpy(bad, good, n);
    for (int k = 0; k < 1 + i % 3; k++) {
      seed = seed * 1103515245u + 12345u;
      unsigned long at = (seed >> 8) % (i % 2 ? data : n);
      seed = seed * 1103515245u + 12345u;
      bad[at] = seed >> 16;
    }
    if (!decode(&job, scratch, &g)) rejected++;
    else if (g.warning) warned++;
    else decoded++;
  }
  printf("  %d rejected, %d decoded with a warning, %d decoded\n", rejected, warned, decoded);
  CHECK(rejected > 500 && warned > 500, "malformed: the corrupted files reach both the errors and the warnings");
  job.mem = good;
  CHECK(decode(&job, back, &g) && dims(&g, 0) && !memcmp(back, plain, N), "malformed: the intact file still decodes to the same pixels afterwards");
  free(good);
  free(bad);
  return 0;
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  for (int i = 0; i < N; i++) src[i] = px(i / 3 % W, i / 3 / W, i % 3);
  got_t g;
  if (argc == 3 && !strcmp(argv[1], "encode")) return !encode(argv[2], 100, 1, 0);
  if (argc == 3 && !strcmp(argv[1], "decode")) {
    job_t job = {.path = argv[2]};
    if (!decode(&job, back, &g)) {
      printf("decode %s: %s\n", argv[2], g.text);
      return 1;
    }
    printf("%dx%d max %d\n", g.w, g.h, compare(back, src).max);
    return 0;
  }

  const char *dir = argc > 1 ? argv[1] : ".";
  char full[512], half[512], prog[512], raw[512], raw12[512];
  snprintf(full, sizeof full, "%s/baseline.jpg", dir);
  snprintf(half, sizeof half, "%s/subsampled.jpg", dir);
  snprintf(prog, sizeof prog, "%s/progressive.jpg", dir);
  snprintf(raw, sizeof raw, "%s/baseline.rgb", dir);
  snprintf(raw12, sizeof raw12, "%s/baseline.rgb12", dir);
  printf("header %d.%d.%d\n", LIBJPEG_TURBO_VERSION_NUMBER / 1000000, LIBJPEG_TURBO_VERSION_NUMBER / 1000 % 1000, LIBJPEG_TURBO_VERSION_NUMBER % 1000);

  CHECK(encode(full, 100, 1, 0), "baseline: encode 4:4:4 at quality 100");
  job_t job = {.path = full};
  CHECK(decode(&job, plain, &g), "baseline: decode: %s", g.text);
  CHECK(dims(&g, 0), "baseline: %dx%d, 3 components, 8 bits, one scan (got %dx%d, %d, %d)", W, H, g.w, g.h, g.comps, g.precision);
  diff_t d = compare(plain, src);
  printf("baseline %dx%d max %d mean %.3f\n", g.w, g.h, d.max, d.mean);
  CHECK(d.max <= 4 && d.mean <= 1, "baseline: 4:4:4 pixels within 4 of the source, 1 on average (got %d, %.3f)", d.max, d.mean);
  CHECK(spill(raw, plain, N), "baseline: write %s", raw);

  CHECK(encode(half, 90, 2, 0), "baseline: encode 4:2:0 at quality 90");
  job.path = half;
  CHECK(decode(&job, back, &g) && dims(&g, 0), "baseline: decode 4:2:0: %s", g.text);
  d = compare(back, src);
  printf("subsampled %dx%d max %d mean %.3f\n", g.w, g.h, d.max, d.mean);
  CHECK(d.max <= 24 && d.mean <= 4, "baseline: 4:2:0 pixels within 24 of the source, 4 on average (got %d, %.3f)", d.max, d.mean);

  CHECK(encode(prog, 90, 2, 1), "progressive: encode 4:2:0 at quality 90");
  job.path = prog;
  CHECK(decode(&job, scratch, &g), "progressive: decode: %s", g.text);
  CHECK(dims(&g, 1), "progressive: %dx%d, 3 components, several scans (got %dx%d, %d)", W, H, g.w, g.h, g.comps);
  CHECK(!memcmp(scratch, back, N), "progressive: the pixels of the baseline file of the same quality, exactly");
  job.first_scan = 1;
  CHECK(decode(&job, scratch, &g) && g.w == W && g.h == H && g.rows == H, "progressive: decode the first scan alone: %s", g.text);
  diff_t first = compare(scratch, src);
  printf("progressive %dx%d first scan max %d mean %.3f\n", g.w, g.h, first.max, first.mean);
  CHECK(first.mean > d.mean && first.mean <= 16, "progressive: the first scan alone is a coarser image of the source (got %.3f)", first.mean);
  job.first_scan = 0;

  job.path = full;
  job.precision = 12;
  CHECK(decode(&job, deep, &g), "12-bit output: decode the 8-bit file: %s", g.text);
  CHECK(dims(&g, 0), "12-bit output: %dx%d, 3 components from an 8-bit file (got %dx%d, %d, %d)", W, H, g.w, g.h, g.comps, g.precision);
  double far = 0, mean = 0;
  int between = 0;
  for (int i = 0; i < N; i++) {
    CHECK(deep[i] >= 0 && deep[i] <= MAXJ12SAMPLE, "12-bit output: samples are 0 to 4095 (got %d)", deep[i]);
    double v = deep[i] / 16.0 - src[i];
    if (v < 0) v = -v;
    if (v > far) far = v;
    mean += v / N;
    between += deep[i] % 16 != 0;
  }
  printf("12-bit %dx%d max %.3f mean %.3f, %d of %d samples between 8-bit steps\n", g.w, g.h, far, mean, between, N);
  CHECK(far <= 4 && mean <= 1, "12-bit output: samples / 16 within 4 of the source, 1 on average (got %.3f, %.3f)", far, mean);
  CHECK(between > N / 2, "12-bit output: more than half of the samples fall between 8-bit steps (got %d of %d)", between, N);
  CHECK(spill(raw12, deep, sizeof deep), "12-bit output: write %s", raw12);

  if (malformed(full)) return 1;
  printf("probe ok\n");
  return 0;
}
