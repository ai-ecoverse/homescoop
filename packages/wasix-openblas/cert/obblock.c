#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <cblas.h>

typedef int bi;

extern int sgemm_(const char *, const char *, const bi *, const bi *, const bi *, const float *, const float *,
                  const bi *, const float *, const bi *, const float *, float *, const bi *);
extern int dgemm_(const char *, const char *, const bi *, const bi *, const bi *, const double *, const double *,
                  const bi *, const double *, const bi *, const double *, double *, const bi *);
extern int zgemm_(const char *, const char *, const bi *, const bi *, const bi *, const double *, const double *,
                  const bi *, const double *, const bi *, const double *, double *, const bi *);
extern int dgesdd_(const char *, const bi *, const bi *, double *, const bi *, double *, double *, const bi *,
                   double *, const bi *, double *, const bi *, bi *, bi *);
extern int dgesvd_(const char *, const char *, const bi *, const bi *, double *, const bi *, double *, double *,
                   const bi *, double *, const bi *, double *, const bi *, bi *);
extern int dsyevd_(const char *, const char *, const bi *, double *, const bi *, double *, double *, const bi *,
                   bi *, const bi *, bi *);
extern int ssyevd_(const char *, const char *, const bi *, float *, const bi *, float *, float *, const bi *,
                   bi *, const bi *, bi *);
extern int zheevd_(const char *, const char *, const bi *, double *, const bi *, double *, double *, const bi *,
                   double *, const bi *, bi *, const bi *, bi *);
extern int dgetrf_(const bi *, const bi *, double *, const bi *, bi *, bi *);
extern int dgetri_(const bi *, double *, const bi *, const bi *, double *, const bi *, bi *);
extern int dgesv_(const bi *, const bi *, double *, const bi *, bi *, double *, const bi *, bi *);
extern int dpotrf_(const char *, const bi *, double *, const bi *, bi *);
extern int zpotrf_(const char *, const bi *, double *, const bi *, bi *);
extern int zgesv_(const bi *, const bi *, double *, const bi *, bi *, double *, const bi *, bi *);

static int rows, bad;
static unsigned long long rs = 1165;

static void row(const char *name, int ok, const char *detail) {
  printf("%s: %s (%s)\n", name, ok ? "ok" : "BAD", detail);
  rows++;
  bad += !ok;
}

static void *al(size_t n) {
  void *p = calloc(n ? n : 1, 1);
  if (!p) {
    printf("obblock: out of memory\n");
    exit(2);
  }
  return p;
}

static unsigned long long step(void) {
  rs = rs * 6364136223846793005ULL + 1442695040888963407ULL;
  return rs;
}

static double ur(void) { return (double)(step() >> 11) * 0x1p-53 * 2 - 1; }

static int ir(void) { return (int)((step() >> 33) % 9) - 4; }

static void worse(double *e, double d) {
  if (!(d <= *e)) *e = isnan(d) ? INFINITY : d;
}

static double dop(const double *a, int lda, char t, int i, int l) { return t == 'N' ? a[i + l * lda] : a[l + i * lda]; }

static void gemm_d(char ta, char tb, int m, int n, int k, double alpha, double beta) {
  int ar = ta == 'N' ? m : k, ac = ta == 'N' ? k : m, br = tb == 'N' ? k : n, bc = tb == 'N' ? n : k;
  int lda = ar + 3, ldb = br + 1, ldc = m + 2;
  double *a = al(sizeof *a * lda * ac), *b = al(sizeof *b * ldb * bc), *c = al(sizeof *c * ldc * n), *ref = al(sizeof *ref * m * n);
  for (int j = 0; j < ac; j++)
    for (int i = 0; i < lda; i++) a[i + j * lda] = i < ar ? ir() : NAN;
  for (int j = 0; j < bc; j++)
    for (int i = 0; i < ldb; i++) b[i + j * ldb] = i < br ? ir() : NAN;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < ldc; i++) c[i + j * ldc] = i >= m ? 12345 : beta == 0 ? NAN : ir();
  for (int j = 0; j < n; j++)
    for (int i = 0; i < m; i++) {
      double s = 0;
      for (int l = 0; l < k; l++) s += dop(a, lda, ta, i, l) * dop(b, ldb, tb, l, j);
      ref[i + j * m] = alpha * s + (beta == 0 ? 0 : beta * c[i + j * ldc]);
    }
  dgemm_(&ta, &tb, &m, &n, &k, &alpha, a, &lda, b, &ldb, &beta, c, &ldc);
  double e = 0;
  int pad = 1;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < ldc; i++) {
      if (i < m) worse(&e, fabs(c[i + j * ldc] - ref[i + j * m]));
      else pad &= c[i + j * ldc] == 12345;
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "dgemm_ %c%c %dx%dx%d%s", ta, tb, m, n, k, beta == 0 ? " beta=0" : "");
  snprintf(d, sizeof d, "err=%g ldc-pad=%s", e, pad ? "kept" : "written");
  row(name, e == 0 && pad, d);
  free(a), free(b), free(c), free(ref);
}

static void gemm_s(char ta, char tb, int m, int n, int k) {
  int ar = ta == 'N' ? m : k, ac = ta == 'N' ? k : m, br = tb == 'N' ? k : n, bc = tb == 'N' ? n : k;
  int lda = ar + 1, ldb = br + 2, ldc = m + 1;
  float *a = al(sizeof *a * lda * ac), *b = al(sizeof *b * ldb * bc), *c = al(sizeof *c * ldc * n), *ref = al(sizeof *ref * m * n);
  float alpha = -2, beta = 3;
  for (int j = 0; j < ac; j++)
    for (int i = 0; i < lda; i++) a[i + j * lda] = i < ar ? ir() : NAN;
  for (int j = 0; j < bc; j++)
    for (int i = 0; i < ldb; i++) b[i + j * ldb] = i < br ? ir() : NAN;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < ldc; i++) c[i + j * ldc] = i >= m ? 12345 : ir();
  for (int j = 0; j < n; j++)
    for (int i = 0; i < m; i++) {
      float s = 0;
      for (int l = 0; l < k; l++)
        s += (ta == 'N' ? a[i + l * lda] : a[l + i * lda]) * (tb == 'N' ? b[l + j * ldb] : b[j + l * ldb]);
      ref[i + j * m] = alpha * s + beta * c[i + j * ldc];
    }
  sgemm_(&ta, &tb, &m, &n, &k, &alpha, a, &lda, b, &ldb, &beta, c, &ldc);
  double e = 0;
  int pad = 1;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < ldc; i++) {
      if (i < m) worse(&e, fabs((double)c[i + j * ldc] - ref[i + j * m]));
      else pad &= c[i + j * ldc] == 12345;
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "sgemm_ %c%c %dx%dx%d", ta, tb, m, n, k);
  snprintf(d, sizeof d, "err=%g ldc-pad=%s", e, pad ? "kept" : "written");
  row(name, e == 0 && pad, d);
  free(a), free(b), free(c), free(ref);
}

static void zop(const double *a, int lda, char t, int i, int l, double *re, double *im) {
  const double *p = t == 'N' ? a + 2 * (i + l * lda) : a + 2 * (l + i * lda);
  *re = p[0];
  *im = t == 'C' ? -p[1] : p[1];
}

static void gemm_z(char ta, char tb, int m, int n, int k) {
  int ar = ta == 'N' ? m : k, ac = ta == 'N' ? k : m, br = tb == 'N' ? k : n, bc = tb == 'N' ? n : k;
  int lda = ar + 1, ldb = br + 2, ldc = m + 3;
  double *a = al(sizeof *a * 2 * lda * ac), *b = al(sizeof *b * 2 * ldb * bc), *c = al(sizeof *c * 2 * ldc * n), *ref = al(sizeof *ref * 2 * m * n);
  double alpha[2] = {2, -1}, beta[2] = {-1, 3};
  for (int j = 0; j < ac; j++)
    for (int i = 0; i < lda; i++) a[2 * (i + j * lda)] = i < ar ? ir() : NAN, a[2 * (i + j * lda) + 1] = i < ar ? ir() : NAN;
  for (int j = 0; j < bc; j++)
    for (int i = 0; i < ldb; i++) b[2 * (i + j * ldb)] = i < br ? ir() : NAN, b[2 * (i + j * ldb) + 1] = i < br ? ir() : NAN;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < ldc; i++) c[2 * (i + j * ldc)] = i >= m ? 12345 : ir(), c[2 * (i + j * ldc) + 1] = i >= m ? 12345 : ir();
  for (int j = 0; j < n; j++)
    for (int i = 0; i < m; i++) {
      double sr = 0, si = 0, xr, xi, yr, yi;
      for (int l = 0; l < k; l++) {
        zop(a, lda, ta, i, l, &xr, &xi);
        zop(b, ldb, tb, l, j, &yr, &yi);
        sr += xr * yr - xi * yi;
        si += xr * yi + xi * yr;
      }
      double cr = c[2 * (i + j * ldc)], ci = c[2 * (i + j * ldc) + 1];
      ref[2 * (i + j * m)] = alpha[0] * sr - alpha[1] * si + beta[0] * cr - beta[1] * ci;
      ref[2 * (i + j * m) + 1] = alpha[0] * si + alpha[1] * sr + beta[0] * ci + beta[1] * cr;
    }
  zgemm_(&ta, &tb, &m, &n, &k, alpha, a, &lda, b, &ldb, beta, c, &ldc);
  double e = 0;
  int pad = 1;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < ldc; i++)
      for (int p = 0; p < 2; p++) {
        if (i < m) worse(&e, fabs(c[2 * (i + j * ldc) + p] - ref[2 * (i + j * m) + p]));
        else pad &= c[2 * (i + j * ldc) + p] == 12345;
      }
  char name[64], d[256];
  snprintf(name, sizeof name, "zgemm_ %c%c %dx%dx%d", ta, tb, m, n, k);
  snprintf(d, sizeof d, "err=%g ldc-pad=%s", e, pad ? "kept" : "written");
  row(name, e == 0 && pad, d);
  free(a), free(b), free(c), free(ref);
}

static void gemm_cblas_row(int m, int n, int k) {
  int lda = m + 2, ldb = n + 1, ldc = n + 3;
  double *a = al(sizeof *a * k * lda), *b = al(sizeof *b * k * ldb), *c = al(sizeof *c * m * ldc), *ref = al(sizeof *ref * m * n);
  for (int l = 0; l < k; l++)
    for (int i = 0; i < lda; i++) a[l * lda + i] = i < m ? ir() : NAN;
  for (int l = 0; l < k; l++)
    for (int j = 0; j < ldb; j++) b[l * ldb + j] = j < n ? ir() : NAN;
  for (int i = 0; i < m; i++)
    for (int j = 0; j < ldc; j++) c[i * ldc + j] = j < n ? ir() : 12345;
  for (int i = 0; i < m; i++)
    for (int j = 0; j < n; j++) {
      double s = 0;
      for (int l = 0; l < k; l++) s += a[l * lda + i] * b[l * ldb + j];
      ref[i * n + j] = 2 * s - 3 * c[i * ldc + j];
    }
  cblas_dgemm(CblasRowMajor, CblasTrans, CblasNoTrans, m, n, k, 2.0, a, lda, b, ldb, -3.0, c, ldc);
  double e = 0;
  int pad = 1;
  for (int i = 0; i < m; i++)
    for (int j = 0; j < ldc; j++) {
      if (j < n) worse(&e, fabs(c[i * ldc + j] - ref[i * n + j]));
      else pad &= c[i * ldc + j] == 12345;
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "cblas_dgemm RowMajor TN %dx%dx%d", m, n, k);
  snprintf(d, sizeof d, "err=%g ldc-pad=%s", e, pad ? "kept" : "written");
  row(name, e == 0 && pad, d);
  free(a), free(b), free(c), free(ref);
}

static void zdotc(int n, int incx, int incy) {
  double *x = al(sizeof *x * 2 * n * incx), *y = al(sizeof *y * 2 * n * incy), r[2] = {NAN, NAN}, er = 0, ei = 0;
  for (int i = 0; i < n * incx; i++) x[2 * i] = ir(), x[2 * i + 1] = ir();
  for (int i = 0; i < n * incy; i++) y[2 * i] = ir(), y[2 * i + 1] = ir();
  for (int i = 0; i < n; i++) {
    double xr = x[2 * i * incx], xi = x[2 * i * incx + 1], yr = y[2 * i * incy], yi = y[2 * i * incy + 1];
    er += xr * yr + xi * yi;
    ei += xr * yi - xi * yr;
  }
  cblas_zdotc_sub(n, x, incx, y, incy, r);
  char name[64], d[256];
  snprintf(name, sizeof name, "cblas_zdotc_sub n=%d incx=%d incy=%d", n, incx, incy);
  snprintf(d, sizeof d, "got %g%+gi want %g%+gi", r[0], r[1], er, ei);
  row(name, r[0] == er && r[1] == ei, d);
  free(x), free(y);
}

static void orth(double *q, int n) {
  double *v = al(sizeof *v * n);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) q[i + j * n] = i == j;
  for (int r = 0; r < 3; r++) {
    double vv = 0;
    for (int i = 0; i < n; i++) v[i] = ur(), vv += v[i] * v[i];
    for (int j = 0; j < n; j++) {
      double s = 0;
      for (int i = 0; i < n; i++) s += v[i] * q[i + j * n];
      s *= 2 / vv;
      for (int i = 0; i < n; i++) q[i + j * n] -= s * v[i];
    }
  }
  free(v);
}

static double orth_err(const double *q, int ld, int rows_, int cols, int bycol) {
  double e = 0;
  for (int p = 0; p < cols; p++)
    for (int r = 0; r < cols; r++) {
      double s = 0;
      for (int i = 0; i < rows_; i++) s += bycol ? q[i + p * ld] * q[i + r * ld] : q[p + i * ld] * q[r + i * ld];
      worse(&e, fabs(s - (p == r)));
    }
  return e;
}

static void svd(int gesdd, char job, int m, int n) {
  int mn = m < n ? m : n, lda = m + 1;
  int ucol = job == 'A' ? m : job == 'S' ? mn : 1, vrow = job == 'A' ? n : job == 'S' ? mn : 1;
  int ldu = job == 'N' ? 1 : m, ldvt = job == 'N' ? 1 : vrow;
  double *u0 = al(sizeof *u0 * m * m), *v0 = al(sizeof *v0 * n * n), *s0 = al(sizeof *s0 * mn);
  double *a0 = al(sizeof *a0 * m * n), *a = al(sizeof *a * lda * n), *s = al(sizeof *s * mn);
  double *u = al(sizeof *u * ldu * ucol), *vt = al(sizeof *vt * ldvt * n);
  bi *iw = al(sizeof *iw * 8 * mn), info = -1, lw = -1;
  orth(u0, m);
  orth(v0, n);
  for (int k = 0; k < mn; k++) s0[k] = 0.5 + 0.75 * (mn - 1 - k);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < m; i++) {
      double t = 0;
      for (int k = 0; k < mn; k++) t += u0[i + k * m] * s0[k] * v0[j + k * n];
      a0[i + j * m] = a[i + j * lda] = t;
    }
  double q;
  char jobs[2] = {job, 0};
  if (gesdd) dgesdd_(jobs, &m, &n, a, &lda, s, u, &ldu, vt, &ldvt, &q, &lw, iw, &info);
  else dgesvd_(jobs, jobs, &m, &n, a, &lda, s, u, &ldu, vt, &ldvt, &q, &lw, &info);
  int qinfo = info;
  lw = (bi)q;
  double *work = al(sizeof *work * (lw > 1 ? lw : 1));
  info = -1;
  if (gesdd) dgesdd_(jobs, &m, &n, a, &lda, s, u, &ldu, vt, &ldvt, work, &lw, iw, &info);
  else dgesvd_(jobs, jobs, &m, &n, a, &lda, s, u, &ldu, vt, &ldvt, work, &lw, &info);
  double es = 0, er = 0, eu = 0, ev = 0, tol = 1e-12;
  int sorted = 1;
  for (int k = 0; k < mn; k++) {
    worse(&es, fabs(s[k] - s0[k]) / s0[0]);
    if (k && !(s[k] <= s[k - 1])) sorted = 0;
  }
  if (job != 'N') {
    for (int j = 0; j < n; j++)
      for (int i = 0; i < m; i++) {
        double t = 0;
        for (int k = 0; k < mn; k++) t += u[i + k * ldu] * s[k] * vt[k + j * ldvt];
        worse(&er, fabs(t - a0[i + j * m]) / s0[0]);
      }
    eu = orth_err(u, ldu, m, ucol, 1);
    ev = orth_err(vt, ldvt, n, vrow, 0);
  }
  char name[64], d[256];
  snprintf(name, sizeof name, "%s %c %dx%d", gesdd ? "dgesdd_" : "dgesvd_", job, m, n);
  snprintf(d, sizeof d, "info=%d query=%d lwork=%d sorted=%d s=%.3g A-USV'=%.3g U'U-I=%.3g VV'-I=%.3g", info, qinfo, lw, sorted, es, er, eu, ev);
  row(name, info == 0 && qinfo == 0 && sorted && es < tol && er < tol && eu < tol && ev < tol, d);
  free(u0), free(v0), free(s0), free(a0), free(a), free(s), free(u), free(vt), free(iw), free(work);
}

static void syevd(char jobz, char uplo, int n) {
  double *q = al(sizeof *q * n * n), *lam = al(sizeof *lam * n), *a0 = al(sizeof *a0 * n * n), *a = al(sizeof *a * n * n), *w = al(sizeof *w * n);
  orth(q, n);
  for (int k = 0; k < n; k++) lam[k] = 0.125 + 0.5 * (k - n / 3);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double t = 0;
      for (int k = 0; k < n; k++) t += q[i + k * n] * lam[k] * q[j + k * n];
      a0[i + j * n] = t;
      a[i + j * n] = (uplo == 'L' ? i >= j : i <= j) ? t : NAN;
    }
  double wq;
  bi iq, lw = -1, liw = -1, info = -1;
  char jz[2] = {jobz, 0}, ul[2] = {uplo, 0};
  dsyevd_(jz, ul, &n, a, &n, w, &wq, &lw, &iq, &liw, &info);
  int qinfo = info;
  lw = (bi)wq, liw = iq;
  double *work = al(sizeof *work * lw);
  bi *iw = al(sizeof *iw * liw);
  info = -1;
  dsyevd_(jz, ul, &n, a, &n, w, work, &lw, iw, &liw, &info);
  double scale = fabs(lam[0]) > fabs(lam[n - 1]) ? fabs(lam[0]) : fabs(lam[n - 1]), ew = 0, er = 0, eo = 0, tol = 1e-12;
  for (int k = 0; k < n; k++) worse(&ew, fabs(w[k] - lam[k]) / scale);
  if (jobz == 'V') {
    for (int k = 0; k < n; k++)
      for (int i = 0; i < n; i++) {
        double t = -w[k] * a[i + k * n];
        for (int j = 0; j < n; j++) t += a0[i + j * n] * a[j + k * n];
        worse(&er, fabs(t) / scale);
      }
    eo = orth_err(a, n, n, n, 1);
  }
  char name[64], d[256];
  snprintf(name, sizeof name, "dsyevd_ %c %c n=%d", jobz, uplo, n);
  snprintf(d, sizeof d, "info=%d query=%d lwork=%d liwork=%d w=%.3g Av-wv=%.3g V'V-I=%.3g", info, qinfo, lw, liw, ew, er, eo);
  row(name, info == 0 && qinfo == 0 && ew < tol && er < tol && eo < tol, d);
  free(q), free(lam), free(a0), free(a), free(w), free(work), free(iw);
}

static void ssyevd(int n) {
  double *q = al(sizeof *q * n * n), *lam = al(sizeof *lam * n), *a0 = al(sizeof *a0 * n * n);
  float *a = al(sizeof *a * n * n), *w = al(sizeof *w * n), wq;
  orth(q, n);
  for (int k = 0; k < n; k++) lam[k] = 0.125 + 0.5 * (k - n / 3);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double t = 0;
      for (int k = 0; k < n; k++) t += q[i + k * n] * lam[k] * q[j + k * n];
      a0[i + j * n] = t;
      a[i + j * n] = i >= j ? (float)t : NAN;
    }
  bi iq, lw = -1, liw = -1, info = -1;
  ssyevd_("V", "L", &n, a, &n, w, &wq, &lw, &iq, &liw, &info);
  int qinfo = info;
  lw = (bi)wq, liw = iq;
  float *work = al(sizeof *work * lw);
  bi *iw = al(sizeof *iw * liw);
  info = -1;
  ssyevd_("V", "L", &n, a, &n, w, work, &lw, iw, &liw, &info);
  double scale = fabs(lam[0]) > fabs(lam[n - 1]) ? fabs(lam[0]) : fabs(lam[n - 1]), ew = 0, er = 0, eo = 0, tol = 1e-5;
  for (int k = 0; k < n; k++) worse(&ew, fabs(w[k] - lam[k]) / scale);
  for (int k = 0; k < n; k++)
    for (int i = 0; i < n; i++) {
      double t = -(double)w[k] * a[i + k * n];
      for (int j = 0; j < n; j++) t += a0[i + j * n] * a[j + k * n];
      worse(&er, fabs(t) / scale);
    }
  for (int p = 0; p < n; p++)
    for (int r = 0; r < n; r++) {
      double s = 0;
      for (int i = 0; i < n; i++) s += (double)a[i + p * n] * a[i + r * n];
      worse(&eo, fabs(s - (p == r)));
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "ssyevd_ V L n=%d", n);
  snprintf(d, sizeof d, "info=%d query=%d lwork=%d liwork=%d w=%.3g Av-wv=%.3g V'V-I=%.3g", info, qinfo, lw, liw, ew, er, eo);
  row(name, info == 0 && qinfo == 0 && ew < tol && er < tol && eo < tol, d);
  free(q), free(lam), free(a0), free(a), free(w), free(work), free(iw);
}

static void zorth(double *q, int n) {
  double *v = al(sizeof *v * 2 * n);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) q[2 * (i + j * n)] = i == j, q[2 * (i + j * n) + 1] = 0;
  for (int r = 0; r < 3; r++) {
    double vv = 0;
    for (int i = 0; i < n; i++) v[2 * i] = ur(), v[2 * i + 1] = ur(), vv += v[2 * i] * v[2 * i] + v[2 * i + 1] * v[2 * i + 1];
    for (int j = 0; j < n; j++) {
      double sr = 0, si = 0;
      for (int i = 0; i < n; i++) {
        double qr = q[2 * (i + j * n)], qi = q[2 * (i + j * n) + 1];
        sr += v[2 * i] * qr + v[2 * i + 1] * qi;
        si += v[2 * i] * qi - v[2 * i + 1] * qr;
      }
      sr *= 2 / vv, si *= 2 / vv;
      for (int i = 0; i < n; i++) {
        q[2 * (i + j * n)] -= v[2 * i] * sr - v[2 * i + 1] * si;
        q[2 * (i + j * n) + 1] -= v[2 * i] * si + v[2 * i + 1] * sr;
      }
    }
  }
  free(v);
}

static void heevd(int n) {
  double *q = al(sizeof *q * 2 * n * n), *lam = al(sizeof *lam * n), *a0 = al(sizeof *a0 * 2 * n * n), *a = al(sizeof *a * 2 * n * n), *w = al(sizeof *w * n);
  zorth(q, n);
  for (int k = 0; k < n; k++) lam[k] = 0.125 + 0.5 * (k - n / 3);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double tr = 0, ti = 0;
      for (int k = 0; k < n; k++) {
        double xr = q[2 * (i + k * n)], xi = q[2 * (i + k * n) + 1], yr = q[2 * (j + k * n)], yi = -q[2 * (j + k * n) + 1];
        tr += lam[k] * (xr * yr - xi * yi);
        ti += lam[k] * (xr * yi + xi * yr);
      }
      if (i == j) ti = 0;
      a0[2 * (i + j * n)] = tr, a0[2 * (i + j * n) + 1] = ti;
      a[2 * (i + j * n)] = i >= j ? tr : NAN, a[2 * (i + j * n) + 1] = i >= j ? ti : NAN;
    }
  double wq[2], rq;
  bi iq, lw = -1, lrw = -1, liw = -1, info = -1;
  zheevd_("V", "L", &n, a, &n, w, wq, &lw, &rq, &lrw, &iq, &liw, &info);
  int qinfo = info;
  lw = (bi)wq[0], lrw = (bi)rq, liw = iq;
  double *work = al(sizeof *work * 2 * lw), *rwork = al(sizeof *rwork * lrw);
  bi *iw = al(sizeof *iw * liw);
  info = -1;
  zheevd_("V", "L", &n, a, &n, w, work, &lw, rwork, &lrw, iw, &liw, &info);
  double scale = fabs(lam[0]) > fabs(lam[n - 1]) ? fabs(lam[0]) : fabs(lam[n - 1]), ew = 0, er = 0, eo = 0, tol = 1e-12;
  for (int k = 0; k < n; k++) worse(&ew, fabs(w[k] - lam[k]) / scale);
  for (int k = 0; k < n; k++)
    for (int i = 0; i < n; i++) {
      double tr = -w[k] * a[2 * (i + k * n)], ti = -w[k] * a[2 * (i + k * n) + 1];
      for (int j = 0; j < n; j++) {
        double xr = a0[2 * (i + j * n)], xi = a0[2 * (i + j * n) + 1], yr = a[2 * (j + k * n)], yi = a[2 * (j + k * n) + 1];
        tr += xr * yr - xi * yi;
        ti += xr * yi + xi * yr;
      }
      worse(&er, hypot(tr, ti) / scale);
    }
  for (int p = 0; p < n; p++)
    for (int r = 0; r < n; r++) {
      double sr = 0, si = 0;
      for (int i = 0; i < n; i++) {
        double xr = a[2 * (i + p * n)], xi = -a[2 * (i + p * n) + 1], yr = a[2 * (i + r * n)], yi = a[2 * (i + r * n) + 1];
        sr += xr * yr - xi * yi;
        si += xr * yi + xi * yr;
      }
      worse(&eo, hypot(sr - (p == r), si));
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "zheevd_ V L n=%d", n);
  snprintf(d, sizeof d, "info=%d query=%d lwork=%d lrwork=%d liwork=%d w=%.3g Av-wv=%.3g V'V-I=%.3g", info, qinfo, lw, lrw, liw, ew, er, eo);
  row(name, info == 0 && qinfo == 0 && ew < tol && er < tol && eo < tol, d);
  free(q), free(lam), free(a0), free(a), free(w), free(work), free(rwork), free(iw);
}

static void getrf_getri(int n) {
  int lda = n + 1;
  double *a0 = al(sizeof *a0 * n * n), *a = al(sizeof *a * lda * n), *pa = al(sizeof *pa * n * n);
  bi *ipiv = al(sizeof *ipiv * n), info = -1, lw = -1, qinfo;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < lda; i++) a[i + j * lda] = i < n ? (a0[i + j * n] = ur()) : NAN;
  dgetrf_(&n, &n, a, &lda, ipiv, &info);
  int finfo = info, piv = 1;
  memcpy(pa, a0, sizeof *pa * n * n);
  for (int k = 0; k < n; k++) {
    if (ipiv[k] < k + 1 || ipiv[k] > n) {
      piv = 0;
      continue;
    }
    for (int j = 0; j < n; j++) {
      double t = pa[k + j * n];
      pa[k + j * n] = pa[ipiv[k] - 1 + j * n];
      pa[ipiv[k] - 1 + j * n] = t;
    }
  }
  double el = 0, ei = 0, amax = 0, tol = 1e-12;
  for (int i = 0; i < n * n; i++) worse(&amax, fabs(a0[i]));
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double t = 0;
      int kk = i < j ? i : j;
      for (int k = 0; k <= kk; k++) t += (k == i ? 1 : a[i + k * lda]) * a[k + j * lda];
      worse(&el, fabs(t - pa[i + j * n]) / amax);
    }
  char d[256];
  snprintf(d, sizeof d, "info=%d ipiv=%s PA-LU=%.3g", finfo, piv ? "valid" : "invalid", el);
  char name[64];
  snprintf(name, sizeof name, "dgetrf_ n=%d", n);
  row(name, finfo == 0 && piv && el < tol, d);
  double q;
  dgetri_(&n, a, &lda, ipiv, &q, &lw, &info);
  qinfo = info;
  lw = (bi)q;
  double *work = al(sizeof *work * lw), xmax = 0;
  info = -1;
  dgetri_(&n, a, &lda, ipiv, work, &lw, &info);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) worse(&xmax, fabs(a[i + j * lda]));
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double t = -(i == j);
      for (int k = 0; k < n; k++) t += a0[i + k * n] * a[k + j * lda];
      worse(&ei, fabs(t));
    }
  double rel = ei / (n * amax * xmax * 0x1p-52);
  snprintf(name, sizeof name, "dgetri_ n=%d", n);
  snprintf(d, sizeof d, "info=%d query=%d lwork=%d AX-I=%.3g normalized=%.3g", info, qinfo, lw, ei, rel);
  row(name, info == 0 && qinfo == 0 && rel < 10, d);
  free(a0), free(a), free(pa), free(ipiv), free(work);
}

static void getri_known(int n) {
  double *a = al(sizeof *a * n * n), e = 0, q;
  bi *ipiv = al(sizeof *ipiv * n), info = -1, finfo, lw = -1;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) a[i + j * n] = i == j ? 2 : (i - j == 1 || j - i == 1) ? -1 : 0;
  dgetrf_(&n, &n, a, &n, ipiv, &info);
  finfo = info;
  dgetri_(&n, a, &n, ipiv, &q, &lw, &info);
  lw = (bi)q;
  double *work = al(sizeof *work * lw);
  info = -1;
  dgetri_(&n, a, &n, ipiv, work, &lw, &info);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      int lo = i < j ? i : j, hi = i < j ? j : i;
      worse(&e, fabs(a[i + j * n] - (double)(lo + 1) * (n - hi) / (n + 1)));
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "dgetri_ tridiag(-1,2,-1) n=%d", n);
  snprintf(d, sizeof d, "getrf=%d getri=%d inv-exact=%.3g", finfo, info, e);
  row(name, finfo == 0 && info == 0 && e < 1e-11, d);
  free(a), free(ipiv), free(work);
}

static void getrf_singular(int n, int zc) {
  double *a = al(sizeof *a * n * n);
  bi *ipiv = al(sizeof *ipiv * n), info = -1;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) a[i + j * n] = j == zc ? 0 : ur();
  dgetrf_(&n, &n, a, &n, ipiv, &info);
  char name[64], d[256];
  snprintf(name, sizeof name, "dgetrf_ singular n=%d", n);
  snprintf(d, sizeof d, "zero column %d: info=%d", zc + 1, info);
  row(name, info == zc + 1, d);
  free(a), free(ipiv);
}

static void gesv(int n, int nrhs) {
  double *a = al(sizeof *a * n * n), *a0 = al(sizeof *a0 * n * n), *x = al(sizeof *x * n * nrhs), *b = al(sizeof *b * n * nrhs), e = 0;
  bi *ipiv = al(sizeof *ipiv * n), info = -1;
  for (int i = 0; i < n * n; i++) a0[i] = a[i] = ur();
  for (int i = 0; i < n * nrhs; i++) x[i] = ir();
  for (int j = 0; j < nrhs; j++)
    for (int i = 0; i < n; i++) {
      double t = 0;
      for (int k = 0; k < n; k++) t += a0[i + k * n] * x[k + j * n];
      b[i + j * n] = t;
    }
  dgesv_(&n, &nrhs, a, &n, ipiv, b, &n, &info);
  for (int i = 0; i < n * nrhs; i++) worse(&e, fabs(b[i] - x[i]) / 4);
  char name[64], d[256];
  snprintf(name, sizeof name, "dgesv_ n=%d nrhs=%d", n, nrhs);
  snprintf(d, sizeof d, "info=%d x=%.3g", info, e);
  row(name, info == 0 && e < 1e-10, d);
  free(a), free(a0), free(x), free(b), free(ipiv);
}

static void potrf_known(char uplo, int n) {
  double *a = al(sizeof *a * n * n), e = 0;
  int other = 1;
  bi info = -1;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      int mine = uplo == 'L' ? i >= j : i <= j;
      a[i + j * n] = !mine ? NAN : i == j ? 2 : (i - j == 1 || j - i == 1) ? -1 : 0;
    }
  char ul[2] = {uplo, 0};
  dpotrf_(ul, &n, a, &n, &info);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      int r = uplo == 'L' ? i : j, c = uplo == 'L' ? j : i;
      if (r < c) {
        other &= isnan(a[i + j * n]);
        continue;
      }
      double want = r == c ? sqrt((r + 2.0) / (r + 1.0)) : r == c + 1 ? -sqrt((c + 1.0) / (c + 2.0)) : 0;
      worse(&e, fabs(a[i + j * n] - want));
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "dpotrf_ %c tridiag(-1,2,-1) n=%d", uplo, n);
  snprintf(d, sizeof d, "info=%d factor-exact=%.3g other-triangle=%s", info, e, other ? "untouched" : "written");
  row(name, info == 0 && e < 1e-13 && other, d);
  free(a);
}

static void potrf_dense(char uplo, int n) {
  double *b = al(sizeof *b * n * n), *a0 = al(sizeof *a0 * n * n), *a = al(sizeof *a * n * n), e = 0, amax = 0;
  bi info = -1;
  for (int i = 0; i < n * n; i++) b[i] = ur();
  for (int j = 0; j < n; j++)
    for (int i = 0; i <= j; i++) {
      double t = i == j;
      for (int k = 0; k < n; k++) t += b[i + k * n] * b[j + k * n] / n;
      a0[i + j * n] = a0[j + i * n] = t;
    }
  for (int i = 0; i < n * n; i++) a[i] = a0[i], worse(&amax, fabs(a0[i]));
  char ul[2] = {uplo, 0};
  dpotrf_(ul, &n, a, &n, &info);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double t = 0;
      for (int k = 0; k < n; k++) {
        double x = uplo == 'L' ? (k <= i ? a[i + k * n] : 0) : (k <= i ? a[k + i * n] : 0);
        double y = uplo == 'L' ? (k <= j ? a[j + k * n] : 0) : (k <= j ? a[k + j * n] : 0);
        t += x * y;
      }
      worse(&e, fabs(t - a0[i + j * n]) / amax);
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "dpotrf_ %c dense SPD n=%d", uplo, n);
  snprintf(d, sizeof d, "info=%d LL'-A=%.3g", info, e);
  row(name, info == 0 && e < 1e-13, d);
  free(b), free(a0), free(a);
}

static void potrf_notpd(char uplo, int n, int at) {
  double *b = al(sizeof *b * n * n), *a = al(sizeof *a * n * n);
  bi info = -1;
  for (int i = 0; i < n * n; i++) b[i] = ur();
  for (int j = 0; j < n; j++)
    for (int i = 0; i <= j; i++) {
      double t = i == j;
      for (int k = 0; k < n; k++) t += b[i + k * n] * b[j + k * n] / n;
      a[i + j * n] = a[j + i * n] = t;
    }
  a[at + at * n] = -1;
  char ul[2] = {uplo, 0};
  dpotrf_(ul, &n, a, &n, &info);
  char name[64], d[256];
  snprintf(name, sizeof name, "dpotrf_ %c not positive definite n=%d", uplo, n);
  snprintf(d, sizeof d, "a[%d][%d]=-1: info=%d", at + 1, at + 1, info);
  row(name, info == at + 1, d);
  free(b), free(a);
}

static void zhpd(double *a, int n) {
  double *b = al(sizeof *b * 2 * n * n);
  for (int i = 0; i < 2 * n * n; i++) b[i] = ur();
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double tr = i == j, ti = 0;
      for (int k = 0; k < n; k++) {
        double xr = b[2 * (i + k * n)], xi = b[2 * (i + k * n) + 1], yr = b[2 * (j + k * n)], yi = -b[2 * (j + k * n) + 1];
        tr += (xr * yr - xi * yi) / n;
        ti += (xr * yi + xi * yr) / n;
      }
      a[2 * (i + j * n)] = tr, a[2 * (i + j * n) + 1] = i == j ? 0 : ti;
    }
  for (int j = 0; j < n; j++)
    for (int i = j + 1; i < n; i++) a[2 * (i + j * n)] = a[2 * (j + i * n)], a[2 * (i + j * n) + 1] = -a[2 * (j + i * n) + 1];
  free(b);
}

static void zpotrf(char uplo, int n) {
  double *a0 = al(sizeof *a0 * 2 * n * n), *a = al(sizeof *a * 2 * n * n), e = 0, amax = 0;
  bi info = -1;
  zhpd(a0, n);
  for (int i = 0; i < 2 * n * n; i++) a[i] = a0[i], worse(&amax, fabs(a0[i]));
  char ul[2] = {uplo, 0};
  zpotrf_(ul, &n, a, &n, &info);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      double tr = 0, ti = 0;
      for (int k = 0; k <= (i < j ? i : j); k++) {
        double xr, xi, yr, yi;
        if (uplo == 'L') {
          xr = a[2 * (i + k * n)], xi = a[2 * (i + k * n) + 1], yr = a[2 * (j + k * n)], yi = -a[2 * (j + k * n) + 1];
        } else {
          xr = a[2 * (k + i * n)], xi = -a[2 * (k + i * n) + 1], yr = a[2 * (k + j * n)], yi = a[2 * (k + j * n) + 1];
        }
        tr += xr * yr - xi * yi;
        ti += xr * yi + xi * yr;
      }
      worse(&e, hypot(tr - a0[2 * (i + j * n)], ti - a0[2 * (i + j * n) + 1]) / amax);
    }
  char name[64], d[256];
  snprintf(name, sizeof name, "zpotrf_ %c n=%d", uplo, n);
  snprintf(d, sizeof d, "info=%d LL^H-A=%.3g", info, e);
  row(name, info == 0 && e < 1e-13, d);
  zhpd(a, n);
  a[2 * (70 + 70 * n)] = -1;
  info = -1;
  zpotrf_(ul, &n, a, &n, &info);
  snprintf(name, sizeof name, "zpotrf_ %c not positive definite n=%d", uplo, n);
  snprintf(d, sizeof d, "a[71][71]=-1: info=%d", info);
  row(name, info == 71, d);
  free(a0), free(a);
}

static void zgesv(int n, int nrhs) {
  double *a = al(sizeof *a * 2 * n * n), *a0 = al(sizeof *a0 * 2 * n * n), *x = al(sizeof *x * 2 * n * nrhs), *b = al(sizeof *b * 2 * n * nrhs), e = 0;
  bi *ipiv = al(sizeof *ipiv * n), info = -1;
  for (int i = 0; i < 2 * n * n; i++) a0[i] = a[i] = ur();
  for (int i = 0; i < 2 * n * nrhs; i++) x[i] = ir();
  for (int j = 0; j < nrhs; j++)
    for (int i = 0; i < n; i++) {
      double tr = 0, ti = 0;
      for (int k = 0; k < n; k++) {
        double ar = a0[2 * (i + k * n)], ai = a0[2 * (i + k * n) + 1], xr = x[2 * (k + j * n)], xi = x[2 * (k + j * n) + 1];
        tr += ar * xr - ai * xi;
        ti += ar * xi + ai * xr;
      }
      b[2 * (i + j * n)] = tr, b[2 * (i + j * n) + 1] = ti;
    }
  zgesv_(&n, &nrhs, a, &n, ipiv, b, &n, &info);
  for (int i = 0; i < n * nrhs; i++) worse(&e, hypot(b[2 * i] - x[2 * i], b[2 * i + 1] - x[2 * i + 1]) / 4);
  char name[64], d[256];
  snprintf(name, sizeof name, "zgesv_ n=%d nrhs=%d", n, nrhs);
  snprintf(d, sizeof d, "info=%d x=%.3g", info, e);
  row(name, info == 0 && e < 1e-10, d);
  free(a), free(a0), free(x), free(b), free(ipiv);
}

int main(void) {
  gemm_d('N', 'N', 97, 97, 97, 1, 0);
  gemm_d('N', 'N', 301, 97, 257, 2, -3);
  gemm_d('N', 'T', 301, 97, 257, 2, -3);
  gemm_d('T', 'N', 301, 97, 257, 2, -3);
  gemm_d('T', 'T', 301, 97, 257, 2, -3);
  gemm_d('N', 'N', 301, 1, 257, 2, -3);
  gemm_d('T', 'N', 1, 97, 257, 2, -3);
  gemm_d('N', 'T', 5, 8195, 3, 2, -3);
  gemm_cblas_row(301, 97, 257);
  gemm_s('N', 'N', 301, 97, 257);
  gemm_s('T', 'T', 301, 97, 257);
  gemm_z('N', 'N', 131, 67, 257);
  gemm_z('N', 'T', 131, 67, 257);
  gemm_z('N', 'C', 131, 67, 257);
  gemm_z('T', 'N', 131, 67, 257);
  gemm_z('C', 'N', 131, 67, 257);
  gemm_z('C', 'C', 131, 67, 257);
  zdotc(1001, 1, 1);
  zdotc(37, 2, 3);
  svd(1, 'S', 301, 97);
  svd(1, 'A', 97, 131);
  svd(1, 'N', 131, 97);
  svd(0, 'S', 131, 97);
  svd(0, 'A', 97, 131);
  syevd('V', 'L', 150);
  syevd('N', 'U', 150);
  ssyevd(64);
  heevd(80);
  getrf_getri(301);
  getri_known(97);
  getrf_singular(301, 200);
  gesv(301, 7);
  potrf_known('L', 509);
  potrf_known('U', 509);
  potrf_dense('L', 301);
  potrf_dense('U', 301);
  potrf_notpd('L', 301, 200);
  potrf_notpd('U', 301, 200);
  zpotrf('L', 131);
  zpotrf('U', 131);
  zgesv(131, 3);
  printf("obblock %s %d rows, %d bad\n", bad ? "FAIL" : "ok", rows, bad);
  return bad != 0;
}
