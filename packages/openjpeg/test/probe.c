#include <math.h>
#include <openjpeg.h>
#include <opj_config.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define W 64
#define H 48
#define NC 3
#define CHECK(c, m) do { if (!(c)) { printf("FAIL %s\n", m); return 1; } } while (0)

typedef struct {
  OPJ_UINT32 tw, th, tdx, tdy, nbcomps, numlayers, mct, numresolutions, qmfbid;
} info_t;

static int px(int x, int y, int c) {
  switch (c) {
    case 0: return x * 4;
    case 1: return y * 5;
    default: return (x ^ y) * 3;
  }
}

static void on_error(const char *msg, void *client) {
  (void)client;
  printf("opj error: %s", msg);
}

static opj_image_t *source(void) {
  opj_image_cmptparm_t cm[NC];
  memset(cm, 0, sizeof cm);
  for (int c = 0; c < NC; c++) {
    cm[c].dx = cm[c].dy = 1;
    cm[c].w = W;
    cm[c].h = H;
    cm[c].prec = 8;
    cm[c].sgnd = 0;
  }
  opj_image_t *img = opj_image_create(NC, cm, OPJ_CLRSPC_SRGB);
  if (!img) return NULL;
  img->x0 = 0;
  img->y0 = 0;
  img->x1 = W;
  img->y1 = H;
  for (int c = 0; c < NC; c++)
    for (int y = 0; y < H; y++)
      for (int x = 0; x < W; x++) img->comps[c].data[y * W + x] = px(x, y, c);
  return img;
}

static int encode(OPJ_CODEC_FORMAT fmt, opj_cparameters_t *cp, opj_image_t *img, const char *path) {
  opj_codec_t *codec = opj_create_compress(fmt);
  if (!codec) return 0;
  opj_set_error_handler(codec, on_error, NULL);
  int ok = opj_setup_encoder(codec, cp, img);
  opj_stream_t *s = ok ? opj_stream_create_default_file_stream(path, OPJ_FALSE) : NULL;
  ok = s && opj_start_compress(codec, img, s) && opj_encode(codec, s) && opj_end_compress(codec, s);
  if (s) opj_stream_destroy(s);
  opj_destroy_codec(codec);
  return ok;
}

static opj_image_t *decode(OPJ_CODEC_FORMAT fmt, const char *path, OPJ_UINT32 layers, const OPJ_INT32 *area, int tile, info_t *info) {
  opj_dparameters_t dp;
  opj_set_default_decoder_parameters(&dp);
  dp.cp_layer = layers;
  opj_codec_t *codec = opj_create_decompress(fmt);
  opj_stream_t *s = opj_stream_create_default_file_stream(path, OPJ_TRUE);
  opj_image_t *img = NULL;
  int ok = codec && s;
  if (ok) opj_set_error_handler(codec, on_error, NULL);
  ok = ok && opj_setup_decoder(codec, &dp) && opj_read_header(s, codec, &img);
  if (ok && info) {
    opj_codestream_info_v2_t *ci = opj_get_cstr_info(codec);
    ok = ci != NULL;
    if (ok) {
      info->tw = ci->tw;
      info->th = ci->th;
      info->tdx = ci->tdx;
      info->tdy = ci->tdy;
      info->nbcomps = ci->nbcomps;
      info->numlayers = ci->m_default_tile_info.numlayers;
      info->mct = ci->m_default_tile_info.mct;
      info->numresolutions = ci->m_default_tile_info.tccp_info[0].numresolutions;
      info->qmfbid = ci->m_default_tile_info.tccp_info[0].qmfbid;
      opj_destroy_cstr_info(&ci);
    }
  }
  if (ok && tile >= 0) {
    ok = opj_get_decoded_tile(codec, s, img, (OPJ_UINT32)tile);
  } else {
    if (ok && area) ok = opj_set_decode_area(codec, img, area[0], area[1], area[2], area[3]);
    ok = ok && opj_decode(codec, s, img) && opj_end_decompress(codec, s);
  }
  if (s) opj_stream_destroy(s);
  if (codec) opj_destroy_codec(codec);
  if (!ok && img) {
    opj_image_destroy(img);
    img = NULL;
  }
  return img;
}

static int same(const opj_image_t *img, OPJ_UINT32 x0, OPJ_UINT32 y0, OPJ_UINT32 w, OPJ_UINT32 h) {
  if (img->numcomps != NC || img->x0 != x0 || img->y0 != y0 || img->x1 != x0 + w || img->y1 != y0 + h) return 0;
  for (int c = 0; c < NC; c++) {
    const opj_image_comp_t *k = &img->comps[c];
    if (k->w != w || k->h != h || k->x0 != x0 || k->y0 != y0 || k->prec != 8 || k->sgnd || !k->data) return 0;
    for (OPJ_UINT32 y = 0; y < h; y++)
      for (OPJ_UINT32 x = 0; x < w; x++)
        if (k->data[y * w + x] != px((int)(x0 + x), (int)(y0 + y), c)) return 0;
  }
  return 1;
}

static double psnr(const opj_image_t *img) {
  double se = 0;
  for (int c = 0; c < NC; c++)
    for (int i = 0; i < W * H; i++) {
      double d = img->comps[c].data[i] - px(i % W, i / W, c);
      se += d * d;
    }
  return se ? 10 * log10(255.0 * 255.0 * W * H * NC / se) : INFINITY;
}

static long size_of(const char *path) {
  FILE *f = fopen(path, "rb");
  if (!f) return -1;
  fseek(f, 0, SEEK_END);
  long n = ftell(f);
  fclose(f);
  return n;
}

int main(int argc, char **argv) {
  const char *dir = argc > 1 ? argv[1] : ".";
  char j2k[512], jp2[512];
  snprintf(j2k, sizeof j2k, "%s/probe.j2k", dir);
  snprintf(jp2, sizeof jp2, "%s/probe.jp2", dir);
  printf("openjpeg %s\n", opj_version());
  printf("header %d.%d.%d\n", OPJ_VERSION_MAJOR, OPJ_VERSION_MINOR, OPJ_VERSION_BUILD);

  opj_image_t *src = source();
  CHECK(src, "opj_image_create");
  opj_cparameters_t cp;
  opj_set_default_encoder_parameters(&cp);
  cp.tcp_numlayers = 1;
  cp.tcp_rates[0] = 0;
  cp.cp_disto_alloc = 1;
  cp.numresolution = 4;
  cp.tile_size_on = OPJ_TRUE;
  cp.cp_tdx = 32;
  cp.cp_tdy = 32;
  cp.tcp_mct = 1;
  cp.cp_comment = (char *)"homescoop openjpeg probe";
  CHECK(encode(OPJ_CODEC_J2K, &cp, src, j2k), "encode lossless J2K");
  opj_image_destroy(src);
  long j2k_bytes = size_of(j2k);
  CHECK(j2k_bytes > 0 && j2k_bytes < W * H * NC, "the lossless J2K is smaller than the raw pixels");

  info_t info;
  memset(&info, 0, sizeof info);
  opj_image_t *img = decode(OPJ_CODEC_J2K, j2k, 0, NULL, -1, &info);
  CHECK(img, "decode J2K");
  CHECK(info.tw == 2 && info.th == 2 && info.tdx == 32 && info.tdy == 32 && info.nbcomps == NC, "J2K tiling");
  CHECK(info.numlayers == 1 && info.mct == 1 && info.numresolutions == 4 && info.qmfbid == 1, "J2K coding style");
  CHECK(same(img, 0, 0, W, H), "J2K lossless pixels round trip");
  opj_image_destroy(img);

  const OPJ_INT32 area[4] = {10, 7, 41, 30};
  img = decode(OPJ_CODEC_J2K, j2k, 0, area, -1, NULL);
  CHECK(img, "decode J2K area");
  CHECK(same(img, 10, 7, 31, 23), "J2K area pixels");
  opj_image_destroy(img);

  img = decode(OPJ_CODEC_J2K, j2k, 0, NULL, 3, NULL);
  CHECK(img, "decode J2K tile 3");
  CHECK(same(img, 32, 32, 32, 16), "J2K tile 3 pixels");
  opj_image_destroy(img);

  src = source();
  CHECK(src, "opj_image_create");
  opj_set_default_encoder_parameters(&cp);
  cp.tcp_numlayers = 2;
  cp.tcp_rates[0] = 40;
  cp.tcp_rates[1] = 8;
  cp.cp_disto_alloc = 1;
  cp.irreversible = 1;
  cp.numresolution = 4;
  cp.tcp_mct = 1;
  CHECK(encode(OPJ_CODEC_JP2, &cp, src, jp2), "encode lossy JP2");
  opj_image_destroy(src);
  long jp2_bytes = size_of(jp2);
  CHECK(jp2_bytes > 0 && jp2_bytes < j2k_bytes, "the lossy JP2 is smaller than the lossless J2K");

  memset(&info, 0, sizeof info);
  img = decode(OPJ_CODEC_JP2, jp2, 0, NULL, -1, &info);
  CHECK(img, "decode JP2");
  CHECK(info.tw == 1 && info.th == 1 && info.nbcomps == NC, "JP2 tiling");
  CHECK(info.numlayers == 2 && info.mct == 1 && info.numresolutions == 4 && info.qmfbid == 0, "JP2 coding style");
  CHECK(img->color_space == OPJ_CLRSPC_SRGB, "JP2 colour space sRGB");
  CHECK(img->numcomps == NC && img->x1 == W && img->y1 == H && img->comps[0].prec == 8, "JP2 header");
  double all = psnr(img);
  opj_image_destroy(img);
  img = decode(OPJ_CODEC_JP2, jp2, 1, NULL, -1, NULL);
  CHECK(img, "decode JP2 first layer");
  double first = psnr(img);
  opj_image_destroy(img);
  printf("j2k %ld bytes, jp2 %ld bytes, psnr %.2f dB (one layer %.2f dB)\n", j2k_bytes, jp2_bytes, all, first);
  CHECK(isfinite(all) && all >= 30, "lossy JP2 PSNR at least 30 dB");
  CHECK(first < all, "the first quality layer alone is worse than both");

  printf("probe ok\n");
  return 0;
}
