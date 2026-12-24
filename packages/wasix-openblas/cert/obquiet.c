#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int sgelsd_(const int *, const int *, const int *, float *, const int *, float *, const int *, float *,
                   const float *, int *, float *, const int *, int *, int *);
extern int cgelsd_(const int *, const int *, const int *, float *, const int *, float *, const int *, float *,
                   const float *, int *, float *, const int *, float *, int *, int *);
extern int xerbla_array_(const char *, const int *, int *, int);

static int xerbla_calls;
int xerbla_(char *name, int *info) {
  xerbla_calls += !strncmp(name, "SGELSD", 6) && *info == 5;
  return 0;
}

static unsigned rs = 2605;
static float rnd(void) {
  rs = rs * 1103515245u + 12345u;
  return (float)((rs >> 16) % 2001) / 1000.0f - 1.0f;
}

static float solve(int c, int m, int n, float scale, int *rank, int *info) {
  int e = c ? 2 : 1, one = 1, k = m > n ? m : n, lw = 20000, lr = 20000, *iw = malloc(20000 * sizeof(int));
  float rcond = -1, *a = malloc(sizeof(float) * e * m * n), *a0 = malloc(sizeof(float) * e * m * n), *b = calloc(e * k, sizeof(float));
  float *x = calloc(e * n, sizeof(float)), *s = malloc(sizeof(float) * k), *w = malloc(sizeof(float) * e * lw), *rw = malloc(sizeof(float) * lr);
  for (int i = 0; i < e * m * n; i++) a[i] = a0[i] = rnd() * scale;
  for (int i = 0; i < e * n; i++) x[i] = rnd();
  for (int i = 0; i < m; i++)
    for (int j = 0; j < n; j++) {
      const float *p = a0 + e * (i + j * m), *q = x + e * j;
      b[e * i] += c ? p[0] * q[0] - p[1] * q[1] : p[0] * q[0];
      if (c) b[2 * i + 1] += p[0] * q[1] + p[1] * q[0];
    }
  float *b0 = malloc(sizeof(float) * e * k), top = 0, err = 0;
  memcpy(b0, b, sizeof(float) * e * k);
  if (c) cgelsd_(&m, &n, &one, a, &m, b, &k, s, &rcond, rank, w, &lw, rw, iw, info);
  else sgelsd_(&m, &n, &one, a, &m, b, &k, s, &rcond, rank, w, &lw, iw, info);
  for (int i = 0; i < m; i++) {
    float r[2] = {-b0[e * i], c ? -b0[2 * i + 1] : 0};
    for (int j = 0; j < n; j++) {
      const float *p = a0 + e * (i + j * m), *q = b + e * j;
      r[0] += c ? p[0] * q[0] - p[1] * q[1] : p[0] * q[0];
      if (c) r[1] += p[0] * q[1] + p[1] * q[0];
    }
    top = fmaxf(top, fabsf(b0[e * i]));
    err = fmaxf(err, hypotf(r[0], r[1]));
  }
  return top > 0 ? err / top : err;
}

int main(void) {
  static const int shapes[][2] = {{30, 4}, {4, 30}, {40, 30}, {30, 40}, {12, 12}};
  static const float scales[] = {1, 0, 1e-37f, 1e36f};
  int bad = 0, rows = 0, rank, info;
  for (int c = 0; c < 2; c++)
    for (int i = 0; i < 5; i++)
      for (int j = 0; j < 4; j++) {
        int m = shapes[i][0], n = shapes[i][1], full = m < n ? m : n;
        float err = solve(c, m, n, scales[j], &rank, &info);
        int ok = info == 0 && rank == (scales[j] ? full : 0) && err < 2e-4f;
        if (!ok) fprintf(stderr, "%cgelsd_ %dx%d scale %g: info %d rank %d residual %g\n", c ? 'c' : 's', m, n, scales[j], info, rank, err);
        bad += !ok;
        rows++;
      }
  int len = 6, five = 5;
  xerbla_array_("SGELSD", &len, &five, len);
  bad += xerbla_calls != 1;
  printf("obquiet %d solves, xerbla_array_ %d, %d bad\n", rows, xerbla_calls, bad);
  return bad != 0;
}
