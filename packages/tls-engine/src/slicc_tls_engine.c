/*
 * slicc_tls_engine.c — the server side of TLS for SLICC's wasm-realm HTTP
 * proxy (#3571): Mbed TLS over memory buffers, one session per CONNECT
 * tunnel, the certificate chain supplied from outside.
 *
 * The engine never holds a CA key. A leaf's key pair is generated here and
 * only its public key leaves (tls_leaf_spki); the caller builds and signs the
 * leaf certificate (with a CA key the engine never sees) and hands back the
 * DER chain (tls_leaf_add_cert: the leaf, then its issuer). A session then
 * serves that chain to a client whose SNI (if any) names the session's host.
 *
 * I/O is pull-shaped: the caller feeds ciphertext it read from the client
 * (tls_feed), asks for plaintext (tls_read: > 0 bytes, 0 = needs more
 * ciphertext, TLS_EOF = the client closed), writes plaintext (tls_write), and
 * after every call drains the ciphertext to send (tls_out_size / tls_out_take).
 * The handshake runs inside tls_read / tls_write as needed.
 *
 * Entropy comes from crypto.getRandomValues: tls_engine_crypto_config.h swaps
 * the built-in OS sources for this file's mbedtls_platform_get_entropy
 * (MBEDTLS_PSA_DRIVER_GET_ENTROPY), which seeds PSA's DRBG. Since Mbed TLS 4
 * (TF-PSA-Crypto) every random draw, the leaves' keys and the handshakes
 * included, comes from that one generator; there is no DRBG of our own.
 */
#include <ctype.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include "mbedtls/asn1.h"
#include "mbedtls/error.h"
#include "mbedtls/oid.h"
#include "mbedtls/pk.h"
#include "mbedtls/platform.h"
#include "mbedtls/platform_util.h"
#include "mbedtls/ssl.h"
#include "mbedtls/x509_crt.h"
#include "psa/crypto.h"

#define IN_CAP (40 * 1024)
#define OUT_CAP (64 * 1024)
#define TLS_EOF (-1)
#define TLS_NOMEM (-2)
#define TLS_BADARG (-3)
#define TLS_SELECT_PENDING (-4)
#define TLS_RSA_TOO_LARGE (-0x10000)
#define TLS_VERSION_RANGE (-0x10001)
#define TLS_CLIENT_INSECURE_SKIP_VERIFY 1
#define TLS_CLIENT_NO_SNI 2
#define TLS_CLIENT_VERIFY_CHAIN_ONLY 4
#define TLS_CLIENT_FLAGS (TLS_CLIENT_INSECURE_SKIP_VERIFY | TLS_CLIENT_NO_SNI | TLS_CLIENT_VERIFY_CHAIN_ONLY)
#define TLS_SERVER_REQUEST_CERT 1
#define TLS_SERVER_REQUIRE_CERT 2
#define TLS_SERVER_SELECT 4
#define TLS_SELECT 2
#define TLS_KEYLOG 8
#define TLS_MAX_1_2 16
#define TLS_MIN_1_3 32
#define TLS_VERSION_FLAGS (TLS_MAX_1_2 | TLS_MIN_1_3)
#define KEYLOG_CAP 4096
#define SELECT_WAIT 1
#define SELECT_PAUSED 2
#define SELECT_DONE 3
#define SELECT_REFUSED 4
#define HELLO_MAX (32 * 1024)
#define ALPN_MAX 8

static const char *const alpn_protocols[] = {"http/1.1", NULL};
static int last_error;
static int ready;

/* A throw must not unwind through C: psa_crypto_init would be left half
 * done (#551). A failure is an error code, and the next call tries again. */
EM_JS(int, slicc_random, (unsigned char *out, size_t len), {
  try {
    for (let at = 0; at < len; at += 65536) {
      const n = Math.min(65536, len - at);
      globalThis.crypto.getRandomValues(HEAPU8.subarray(out + at, out + at + n));
    }
    return 0;
  } catch (err) {
    return -1;
  }
});

/* PSA's entropy source (MBEDTLS_PSA_DRIVER_GET_ENTROPY): full entropy, every byte. */
int mbedtls_platform_get_entropy(psa_driver_get_entropy_flags_t flags, size_t *estimate_bits,
                                 unsigned char *out, size_t len) {
  if (flags != 0) return PSA_ERROR_NOT_SUPPORTED;
  if (slicc_random(out, len) != 0) return PSA_ERROR_INSUFFICIENT_ENTROPY;
  *estimate_bits = 8 * len;
  return 0;
}

static int init(void) {
  if (ready) return 0;
  int ret = psa_crypto_init();
  if (ret != PSA_SUCCESS) return last_error = ret;
  ready = 1;
  return 0;
}

/* ---- leaves: a key pair and the chain the caller signed for it ---------- */

typedef struct {
  mbedtls_pk_context key;
  mbedtls_x509_crt chain;
  int certs;
  int refs;
} leaf;

static void leaf_release(leaf *l) {
  if (--l->refs > 0) return;
  mbedtls_pk_free(&l->key);
  mbedtls_x509_crt_free(&l->chain);
  free(l);
}

EMSCRIPTEN_KEEPALIVE int tls_last_error(void) { return last_error; }

/* Mbed TLS 4's mbedtls_strerror names TLS and X.509 errors only: TF-PSA-Crypto
 * has no English text, so PSA's, PK's and ASN.1's codes come back as
 * "UNKNOWN ERROR CODE (…)". Name those a leaf can hit (PK's and ASN.1's in
 * 3.6's words). */
static const char *crypto_strerror(int code) {
  switch (code) {
    /* The engine's own codes first: -1 to -3 are also Mbed TLS's low-level
     * HMAC_DRBG codes (homescoop#1091), which the engine never returns. */
    case TLS_EOF: return "tls-engine - the peer closed the connection (TLS_EOF)";
    case TLS_NOMEM: return "tls-engine - out of memory (TLS_NOMEM)";
    case TLS_BADARG: return "tls-engine - bad argument (TLS_BADARG)";
    case TLS_SELECT_PENDING: return "tls-engine - the server session waits for tls_server_select (TLS_SELECT_PENDING)";
    case TLS_RSA_TOO_LARGE: return "tls-engine - RSA key larger than 8192 bits (TLS_RSA_TOO_LARGE)";
    case TLS_VERSION_RANGE: return "tls-engine - no TLS version is both at most 1.2 and at least 1.3 (TLS_VERSION_RANGE)";
    case PSA_ERROR_GENERIC_ERROR: return "PSA - Generic error";
    case PSA_ERROR_NOT_PERMITTED: return "PSA - Not permitted";
    case PSA_ERROR_NOT_SUPPORTED: return "PSA - Not supported";
    case PSA_ERROR_INVALID_ARGUMENT: return "PSA - Invalid argument";
    case PSA_ERROR_INVALID_HANDLE: return "PSA - Invalid handle";
    case PSA_ERROR_BAD_STATE: return "PSA - Bad state";
    case PSA_ERROR_BUFFER_TOO_SMALL: return "PSA - Buffer too small";
    case PSA_ERROR_ALREADY_EXISTS: return "PSA - Already exists";
    case PSA_ERROR_DOES_NOT_EXIST: return "PSA - Does not exist";
    case PSA_ERROR_INSUFFICIENT_MEMORY: return "PSA - Insufficient memory";
    case PSA_ERROR_INSUFFICIENT_STORAGE: return "PSA - Insufficient storage";
    case PSA_ERROR_INSUFFICIENT_DATA: return "PSA - Insufficient data";
    case PSA_ERROR_SERVICE_FAILURE: return "PSA - Service failure";
    case PSA_ERROR_COMMUNICATION_FAILURE: return "PSA - Communication failure";
    case PSA_ERROR_STORAGE_FAILURE: return "PSA - Storage failure";
    case PSA_ERROR_HARDWARE_FAILURE: return "PSA - Hardware failure";
    case PSA_ERROR_INSUFFICIENT_ENTROPY: return "PSA - Insufficient entropy";
    case PSA_ERROR_INVALID_SIGNATURE: return "PSA - Invalid signature";
    case PSA_ERROR_INVALID_PADDING: return "PSA - Invalid padding";
    case PSA_ERROR_CORRUPTION_DETECTED: return "PSA - Corruption detected";
    case PSA_ERROR_DATA_CORRUPT: return "PSA - Data corrupt";
    case PSA_ERROR_DATA_INVALID: return "PSA - Data invalid";
    case PSA_OPERATION_INCOMPLETE: return "PSA - Operation incomplete";
    case MBEDTLS_ERR_PK_TYPE_MISMATCH: return "PK - Type mismatch, eg attempt to encrypt with an ECDSA key";
    case MBEDTLS_ERR_PK_FILE_IO_ERROR: return "PK - Read/write of file failed";
    case MBEDTLS_ERR_PK_KEY_INVALID_VERSION: return "PK - Unsupported key version";
    case MBEDTLS_ERR_PK_KEY_INVALID_FORMAT: return "PK - Invalid key tag or value";
    case MBEDTLS_ERR_PK_UNKNOWN_PK_ALG: return "PK - Key algorithm is unsupported (only RSA and EC are supported)";
    case MBEDTLS_ERR_PK_PASSWORD_REQUIRED: return "PK - Private key password can't be empty";
    case MBEDTLS_ERR_PK_PASSWORD_MISMATCH: return "PK - Given private key password does not allow for correct decryption";
    case MBEDTLS_ERR_PK_INVALID_PUBKEY: return "PK - The pubkey tag or value is invalid (only RSA and EC are supported)";
    case MBEDTLS_ERR_PK_INVALID_ALG: return "PK - The algorithm tag or value is invalid";
    case MBEDTLS_ERR_PK_UNKNOWN_NAMED_CURVE: return "PK - Elliptic curve is unsupported (only NIST curves are supported)";
    case MBEDTLS_ERR_PK_FEATURE_UNAVAILABLE: return "PK - Unavailable feature, e.g. RSA disabled for RSA key";
    case MBEDTLS_ERR_ASN1_OUT_OF_DATA: return "ASN1 - Out of data when parsing an ASN1 data structure";
    case MBEDTLS_ERR_ASN1_UNEXPECTED_TAG: return "ASN1 - ASN1 tag was of an unexpected value";
    case MBEDTLS_ERR_ASN1_INVALID_LENGTH: return "ASN1 - Error when trying to determine the length or invalid length";
    case MBEDTLS_ERR_ASN1_LENGTH_MISMATCH: return "ASN1 - Actual length differs from expected length";
    case MBEDTLS_ERR_ASN1_INVALID_DATA: return "ASN1 - Data is invalid";
  }
  return NULL;
}

EMSCRIPTEN_KEEPALIVE void tls_strerror(int code, char *out, size_t max) {
  if (max == 0) return;
  const char *text = crypto_strerror(code);
  if (text) {
    snprintf(out, max, "%s", text);
    return;
  }
  /* An X.509 error with an ASN.1 cause (high + low level). */
  int magnitude = code < 0 ? -code : code;
  int high = magnitude & 0xFF80, low = magnitude & 0x7F;
  const char *cause = high && low ? crypto_strerror(-low) : NULL;
  mbedtls_strerror(cause ? -high : code, out, max);
  if (cause) {
    size_t n = strlen(out);
    if (n + 3 < max) snprintf(out + n, max - n, " : %s", cause);
  }
}

/* A new P-256 key pair; 0 on failure (tls_last_error). PSA generates it; the
 * leaf's PK context takes a copy (as if it had parsed the key), with PK's own
 * signing policy, and the generated key is destroyed. */
EMSCRIPTEN_KEEPALIVE leaf *tls_leaf_new(void) {
  if (init() != 0) return NULL;
  leaf *l = calloc(1, sizeof *l);
  if (!l) {
    last_error = TLS_NOMEM;
    return NULL;
  }
  l->refs = 1;
  mbedtls_pk_init(&l->key);
  mbedtls_x509_crt_init(&l->chain);
  psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
  psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
  psa_set_key_bits(&attr, 256);
  psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_EXPORT);
  mbedtls_svc_key_id_t generated = MBEDTLS_SVC_KEY_ID_INIT;
  int ret = psa_generate_key(&attr, &generated);
  if (ret == PSA_SUCCESS) ret = mbedtls_pk_copy_from_psa(generated, &l->key);
  psa_destroy_key(generated);
  psa_reset_key_attributes(&attr);
  if (ret != 0) {
    last_error = ret;
    leaf_release(l);
    return NULL;
  }
  return l;
}

/* The public key as DER SubjectPublicKeyInfo at the start of `out`; its length, or < 0. */
EMSCRIPTEN_KEEPALIVE int tls_leaf_spki(leaf *l, unsigned char *out, size_t max) {
  int n = mbedtls_pk_write_pubkey_der(&l->key, out, max);
  if (n < 0) return last_error = n;
  memmove(out, out + max - n, n);
  return n;
}

/* Append a DER certificate to the chain: the leaf first (it must match the key), then its issuers. */
EMSCRIPTEN_KEEPALIVE int tls_leaf_add_cert(leaf *l, const unsigned char *der, size_t len) {
  int ret = mbedtls_x509_crt_parse_der(&l->chain, der, len);
  if (ret != 0) return last_error = ret;
  if (l->certs == 0) {
    ret = mbedtls_pk_check_pair(&l->chain.pk, &l->key);
    if (ret != 0) return last_error = ret;
  }
  l->certs++;
  return 0;
}

EMSCRIPTEN_KEEPALIVE void tls_leaf_free(leaf *l) { leaf_release(l); }

/* ---- sessions ------------------------------------------------------------ */

/* ---- trust stores: the roots a client session verifies against --------- */

typedef struct {
  mbedtls_x509_crt roots;
  int certs;
  int refs;
} ca;

static void ca_release(ca *c) {
  if (--c->refs > 0) return;
  mbedtls_x509_crt_free(&c->roots);
  free(c);
}

/* An empty trust store; 0 on failure (PSA must start: parsing keys needs it). */
EMSCRIPTEN_KEEPALIVE ca *tls_ca_new(void) {
  if (init() != 0) return NULL;
  ca *c = calloc(1, sizeof *c);
  if (!c) {
    last_error = TLS_NOMEM;
    return NULL;
  }
  c->refs = 1;
  mbedtls_x509_crt_init(&c->roots);
  return c;
}

/* Add one DER certificate as a trusted root: 0, or < 0. */
EMSCRIPTEN_KEEPALIVE int tls_ca_add_der(ca *c, const unsigned char *der, size_t len) {
  int ret = mbedtls_x509_crt_parse_der(&c->roots, der, len);
  if (ret != 0) return last_error = ret;
  c->certs++;
  return 0;
}

/* Add concatenated DER certificates (roots.der): how many were added, or < 0
 * for a malformed bundle. A certificate Mbed TLS cannot use is skipped. */
EMSCRIPTEN_KEEPALIVE int tls_ca_add_bundle(ca *c, const unsigned char *bytes, size_t len) {
  int added = 0;
  size_t at = 0;
  while (at < len) {
    unsigned char *p = (unsigned char *)bytes + at;
    unsigned char *start = p;
    size_t body;
    int ret = mbedtls_asn1_get_tag(&p, (unsigned char *)bytes + len, &body,
                                   MBEDTLS_ASN1_CONSTRUCTED | MBEDTLS_ASN1_SEQUENCE);
    if (ret != 0) return last_error = ret;
    size_t whole = (size_t)(p - start) + body;
    if (mbedtls_x509_crt_parse_der(&c->roots, start, whole) == 0) {
      c->certs++;
      added++;
    }
    at += whole;
  }
  return added;
}

EMSCRIPTEN_KEEPALIVE int tls_ca_count(ca *c) { return c->certs; }

EMSCRIPTEN_KEEPALIVE void tls_ca_free(ca *c) { ca_release(c); }

typedef struct {
  mbedtls_ssl_context ssl;
  mbedtls_ssl_config config;
  leaf *leaf;
  ca *trust;
  unsigned char ip[16];
  size_t ip_len;
  char alpn_buf[256];
  const char *alpn[ALPN_MAX + 1];
  char host[256];
  char sni[256];
  size_t sni_len;
  int flags;
  int started;
  int name_mismatch;
  int name_check_error;
  int own_set;
  mbedtls_x509_crt own_chain;
  mbedtls_pk_context own_key;
  int server;
  int select;
  int refused;
  int hs_set;
  int hs_authmode;
  ca *hs_trust;
  unsigned char *client_alpn;
  size_t client_alpn_len;
  size_t keylog_len;
  size_t keylog_cap;
  char keylog[KEYLOG_CAP];
  unsigned char in[IN_CAP], out[OUT_CAP];
  size_t in_len, out_len;
  int in_eof;
} session;

static int bio_recv(void *ctx, unsigned char *buf, size_t len) {
  session *s = ctx;
  if (s->in_len == 0) return s->in_eof ? MBEDTLS_ERR_SSL_CONN_EOF : MBEDTLS_ERR_SSL_WANT_READ;
  size_t n = len < s->in_len ? len : s->in_len;
  memcpy(buf, s->in, n);
  memmove(s->in, s->in + n, s->in_len - n);
  s->in_len -= n;
  return (int)n;
}

static int bio_send(void *ctx, const unsigned char *buf, size_t len) {
  session *s = ctx;
  size_t room = OUT_CAP - s->out_len;
  if (room == 0) return MBEDTLS_ERR_SSL_WANT_WRITE;
  size_t n = len < room ? len : room;
  memcpy(s->out + s->out_len, buf, n);
  s->out_len += n;
  return (int)n;
}

/* The client's SNI, when it sends one, must name the host of the tunnel. */
static int on_sni(void *ctx, mbedtls_ssl_context *ssl, const unsigned char *name, size_t len) {
  (void)ssl;
  session *s = ctx;
  if (strlen(s->host) != len) return -1;
  for (size_t i = 0; i < len; i++)
    if (tolower(name[i]) != tolower((unsigned char)s->host[i])) return -1;
  memcpy(s->sni, name, len);
  s->sni_len = len;
  return 0;
}

static int on_any_sni(void *ctx, mbedtls_ssl_context *ssl, const unsigned char *name, size_t len) {
  (void)ssl;
  session *s = ctx;
  if (len >= sizeof s->sni) return -1;
  memcpy(s->sni, name, len);
  s->sni_len = len;
  return 0;
}

static void session_free(session *s) {
  mbedtls_ssl_free(&s->ssl);
  mbedtls_ssl_config_free(&s->config);
  if (s->own_set) {
    mbedtls_x509_crt_free(&s->own_chain);
    mbedtls_pk_free(&s->own_key);
  }
  if (s->leaf) leaf_release(s->leaf);
  if (s->trust) ca_release(s->trust);
  if (s->hs_trust) ca_release(s->hs_trust);
  free(s->client_alpn);
  mbedtls_platform_zeroize(s->keylog, sizeof s->keylog);
  free(s);
}

static const char *keylog_label(mbedtls_ssl_key_export_type type) {
  switch (type) {
    case MBEDTLS_SSL_KEY_EXPORT_TLS12_MASTER_SECRET: return "CLIENT_RANDOM";
    case MBEDTLS_SSL_KEY_EXPORT_TLS1_3_CLIENT_HANDSHAKE_TRAFFIC_SECRET: return "CLIENT_HANDSHAKE_TRAFFIC_SECRET";
    case MBEDTLS_SSL_KEY_EXPORT_TLS1_3_SERVER_HANDSHAKE_TRAFFIC_SECRET: return "SERVER_HANDSHAKE_TRAFFIC_SECRET";
    case MBEDTLS_SSL_KEY_EXPORT_TLS1_3_CLIENT_APPLICATION_TRAFFIC_SECRET: return "CLIENT_TRAFFIC_SECRET_0";
    case MBEDTLS_SSL_KEY_EXPORT_TLS1_3_SERVER_APPLICATION_TRAFFIC_SECRET: return "SERVER_TRAFFIC_SECRET_0";
    default: return NULL;
  }
}

static char *keylog_hex(char *p, const unsigned char *bytes, size_t len) {
  static const char digits[] = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    *p++ = digits[bytes[i] >> 4];
    *p++ = digits[bytes[i] & 15];
  }
  return p;
}

static void keylog_line(session *s, const char *label, const unsigned char client_random[32],
                        const unsigned char *secret, size_t secret_len) {
  if (!label || !secret || secret_len == 0 || secret_len > 64) return;
  size_t label_len = strlen(label);
  size_t need = label_len + 1 + 64 + 1 + 2 * secret_len + 1;
  if (s->keylog_len > s->keylog_cap || s->keylog_cap - s->keylog_len < need) return;
  char *p = s->keylog + s->keylog_len;
  memcpy(p, label, label_len);
  p += label_len;
  *p++ = ' ';
  p = keylog_hex(p, client_random, 32);
  *p++ = ' ';
  p = keylog_hex(p, secret, secret_len);
  *p = '\n';
  s->keylog_len += need;
}

static void on_export_keys(void *ctx, mbedtls_ssl_key_export_type type, const unsigned char *secret,
                           size_t secret_len, const unsigned char client_random[32],
                           const unsigned char server_random[32], mbedtls_tls_prf_types prf) {
  (void)server_random;
  (void)prf;
  session *s = ctx;
  keylog_line(s, keylog_label(type), client_random, secret, secret_len);
  if (type != MBEDTLS_SSL_KEY_EXPORT_TLS1_3_SERVER_APPLICATION_TRAFFIC_SECRET) return;
  const mbedtls_ssl_session *negotiated = s->ssl.MBEDTLS_PRIVATE(session_negotiate);
  if (!negotiated || secret_len > sizeof negotiated->MBEDTLS_PRIVATE(app_secrets).exporter_master_secret) return;
  keylog_line(s, "EXPORTER_SECRET", client_random,
              negotiated->MBEDTLS_PRIVATE(app_secrets).exporter_master_secret, secret_len);
}

static void keylog_arm(session *s, int flags) {
  if (!(flags & TLS_KEYLOG)) return;
  s->keylog_cap = KEYLOG_CAP;
  mbedtls_ssl_set_export_keys_cb(&s->ssl, on_export_keys, s);
}

EMSCRIPTEN_KEEPALIVE int tls_keylog(session *s, char *out, size_t max) {
  if (s->keylog_len == 0) return 0;
  size_t n = 0;
  for (size_t at = 0; at < s->keylog_len && at < max; at++)
    if (s->keylog[at] == '\n') n = at + 1;
  if (n == 0) return TLS_BADARG;
  memcpy(out, s->keylog, n);
  memmove(s->keylog, s->keylog + n, s->keylog_len - n);
  mbedtls_platform_zeroize(s->keylog + s->keylog_len - n, n);
  s->keylog_len -= n;
  return (int)n;
}

EMSCRIPTEN_KEEPALIVE int tls_test_keylog_armed(session *s) {
  return s->ssl.MBEDTLS_PRIVATE(f_export_keys) != NULL;
}

EMSCRIPTEN_KEEPALIVE int tls_test_keylog_residue(session *s) {
  int n = 0;
  for (size_t i = 0; i < sizeof s->keylog; i++) n += s->keylog[i] != 0;
  return n + (int)s->keylog_len;
}

EMSCRIPTEN_KEEPALIVE int tls_test_keylog_cap(session *s, size_t cap) {
  if (s->started || s->keylog_cap == 0 || cap > KEYLOG_CAP) return TLS_BADARG;
  s->keylog_cap = cap;
  return 0;
}

EMSCRIPTEN_KEEPALIVE int tls_version_flags(void) { return TLS_VERSION_FLAGS; }

static int version_range_empty(int flags) { return (flags & TLS_VERSION_FLAGS) == TLS_VERSION_FLAGS; }

static void conf_version_range(session *s, int flags) {
  if (flags & TLS_MAX_1_2) mbedtls_ssl_conf_max_tls_version(&s->config, MBEDTLS_SSL_VERSION_TLS1_2);
  if (flags & TLS_MIN_1_3) mbedtls_ssl_conf_min_tls_version(&s->config, MBEDTLS_SSL_VERSION_TLS1_3);
}

/* A server session for `host` presenting `l`'s chain; 0 on failure. */
EMSCRIPTEN_KEEPALIVE session *tls_session_new(leaf *l, const char *host) {
  if (init() != 0) return NULL;
  if (!l || l->certs == 0 || !host || strlen(host) >= sizeof(((session *)0)->host)) {
    last_error = TLS_BADARG;
    return NULL;
  }
  session *s = calloc(1, sizeof *s);
  if (!s) {
    last_error = TLS_NOMEM;
    return NULL;
  }
  strcpy(s->host, host);
  s->server = 1;
  mbedtls_ssl_init(&s->ssl);
  mbedtls_ssl_config_init(&s->config);
  s->leaf = l;
  l->refs++;
  int ret = mbedtls_ssl_config_defaults(&s->config, MBEDTLS_SSL_IS_SERVER,
                                        MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT);
  if (ret == 0) {
    mbedtls_ssl_conf_sni(&s->config, on_sni, s);
    ret = mbedtls_ssl_conf_own_cert(&s->config, &l->chain, &l->key);
  }
  if (ret == 0) ret = mbedtls_ssl_conf_alpn_protocols(&s->config, alpn_protocols);
  if (ret == 0) ret = mbedtls_ssl_setup(&s->ssl, &s->config);
  if (ret != 0) {
    last_error = ret;
    session_free(s);
    return NULL;
  }
  mbedtls_ssl_set_bio(&s->ssl, s, bio_send, bio_recv, NULL);
  return s;
}

static int want(int ret);

/* A server name as the client checks it, shared by sessions and
 * tls_chain_verify: one trailing dot is stripped in place, and the name's
 * address when it is an IP literal goes to `ip` (its length returned, 0 for
 * a DNS name). */
static size_t name_parse(char *host, unsigned char ip[16]) {
  size_t len = strlen(host);
  if (len > 1 && host[len - 1] == '.') host[len - 1] = 0;
  return host[0] ? mbedtls_x509_crt_parse_cn_inet_pton(host, ip) : 0;
}

/* An IP-literal server name is checked against the leaf's iPAddress SANs
 * only (RFC 6125): never its CN or a dNSName spelling the address. */
static int ip_san_matches(const mbedtls_x509_crt *crt, const unsigned char *ip, size_t len) {
  for (const mbedtls_x509_sequence *cur = &crt->subject_alt_names; cur && cur->buf.p; cur = cur->next) {
    unsigned char type = (unsigned char)cur->buf.tag & MBEDTLS_ASN1_TAG_VALUE_MASK;
    if (type == MBEDTLS_X509_SAN_IP_ADDRESS && cur->buf.len == len && memcmp(cur->buf.p, ip, len) == 0)
      return 1;
  }
  return 0;
}

/* The leaf's name check for an IP literal, shared by sessions and
 * tls_chain_verify: a leaf without a matching iPAddress SAN is CN_MISMATCH. */
static void ip_name_flags(const unsigned char *ip, size_t ip_len, const mbedtls_x509_crt *crt,
                          uint32_t *flags) {
  if (ip_len > 0 && !ip_san_matches(crt, ip, ip_len)) *flags |= MBEDTLS_X509_BADCERT_CN_MISMATCH;
}

/* The name check when no hostname was set (TLS_CLIENT_NO_SNI): Mbed TLS's
 * own, by verifying the received chain again with the name and keeping only
 * the CN_MISMATCH bit. */
static int dns_name_mismatch(session *s, mbedtls_x509_crt *crt) {
  uint32_t found = 0;
  int ret = s->name_check_error
                ? MBEDTLS_ERR_X509_ALLOC_FAILED
                : mbedtls_x509_crt_verify(crt, s->trust ? &s->trust->roots : NULL, NULL, s->host,
                                          &found, NULL, NULL);
  /* A check that could not run (an allocation failure, a fatal X.509 error)
   * is a mismatch: fail closed. */
  if (ret != 0 && ret != MBEDTLS_ERR_X509_CERT_VERIFY_FAILED) return 1;
  return (found & MBEDTLS_X509_BADCERT_CN_MISMATCH) != 0;
}

/* Test hook: make the TLS_CLIENT_NO_SNI name check fail as an allocation
 * failure inside it would. It takes no code, so it can only make a session
 * stricter: every leaf is then refused. */
EMSCRIPTEN_KEEPALIVE int tls_test_name_check_error(session *s) {
  if (s->started) return TLS_BADARG;
  s->name_check_error = 1;
  return 0;
}

static int on_verify(void *ctx, mbedtls_x509_crt *crt, int depth, uint32_t *flags) {
  session *s = ctx;
  if (depth != 0) return 0;
  if (s->ip_len > 0) ip_name_flags(s->ip, s->ip_len, crt, flags);
  else if (s->ip_len == 0 && (s->flags & TLS_CLIENT_NO_SNI) && dns_name_mismatch(s, crt))
    *flags |= MBEDTLS_X509_BADCERT_CN_MISMATCH;
  s->name_mismatch = (*flags & MBEDTLS_X509_BADCERT_CN_MISMATCH) != 0;
  if (s->flags & TLS_CLIENT_VERIFY_CHAIN_ONLY) *flags &= ~MBEDTLS_X509_BADCERT_CN_MISMATCH;
  return 0;
}

static int parse_alpn(session *s, const unsigned char *wire, size_t len) {
  if (len == 0) return 0;
  if (len >= sizeof s->alpn_buf) return TLS_BADARG;
  size_t at = 0, out = 0;
  int n = 0;
  while (at < len) {
    size_t item = wire[at++];
    if (item == 0 || at + item > len || n == ALPN_MAX) return TLS_BADARG;
    memcpy(s->alpn_buf + out, wire + at, item);
    s->alpn_buf[out + item] = 0;
    s->alpn[n++] = s->alpn_buf + out;
    out += item + 1;
    at += item;
  }
  s->alpn[n] = NULL;
  return 1;
}

/* A client session to `servername` (a C string; one trailing dot, an absolute
 * name, is dropped for SNI and the check, homescoop#1033), verifying the server's chain
 * against `trust`; 0 on failure. `alpn` is an ALPN list in wire format (or
 * 0, 0). Verification is required unless flags has
 * TLS_CLIENT_INSECURE_SKIP_VERIFY, which still records the result
 * (tls_verify_result). TLS 1.2 or 1.3, no renegotiation, no resumption. */
EMSCRIPTEN_KEEPALIVE session *tls_client_new_name(ca *trust, const unsigned char *servername,
                                                  size_t servername_len, const unsigned char *alpn,
                                                  size_t alpn_len, int flags) {
  if (init() != 0) return NULL;
  int insecure = (flags & TLS_CLIENT_INSECURE_SKIP_VERIFY) != 0;
  int chain_only = (flags & TLS_CLIENT_VERIFY_CHAIN_ONLY) != 0;
  /* The name is servername_len bytes, not a C string: a NUL inside it is
   * refused, never cut at (homescoop#1042). */
  if ((flags & ~(TLS_CLIENT_FLAGS | TLS_KEYLOG | TLS_VERSION_FLAGS)) != 0 || (insecure && chain_only) ||
      (servername_len > 0 && !servername) || servername_len >= sizeof(((session *)0)->host) ||
      (servername_len > 0 && memchr(servername, 0, servername_len) != NULL) ||
      (!insecure && (!trust || servername_len == 0))) {
    last_error = TLS_BADARG;
    return NULL;
  }
  if (version_range_empty(flags)) {
    last_error = TLS_VERSION_RANGE;
    return NULL;
  }
  session *s = calloc(1, sizeof *s);
  if (!s) {
    last_error = TLS_NOMEM;
    return NULL;
  }
  if (servername_len > 0) memcpy(s->host, servername, servername_len);
  s->host[servername_len] = 0;
  s->flags = flags;
  s->ip_len = name_parse(s->host, s->ip);
  mbedtls_ssl_init(&s->ssl);
  mbedtls_ssl_config_init(&s->config);
  if (trust) {
    s->trust = trust;
    trust->refs++;
  }
  int ret = parse_alpn(s, alpn, alpn_len);
  if (ret >= 0)
    ret = mbedtls_ssl_config_defaults(&s->config, MBEDTLS_SSL_IS_CLIENT,
                                      MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT);
  if (ret == 0) {
    mbedtls_ssl_conf_authmode(&s->config, insecure ? MBEDTLS_SSL_VERIFY_OPTIONAL : MBEDTLS_SSL_VERIFY_REQUIRED);
    if (trust) mbedtls_ssl_conf_ca_chain(&s->config, &trust->roots, NULL);
    mbedtls_ssl_conf_min_tls_version(&s->config, MBEDTLS_SSL_VERSION_TLS1_2);
    mbedtls_ssl_conf_max_tls_version(&s->config, MBEDTLS_SSL_VERSION_TLS1_3);
    conf_version_range(s, flags);
    mbedtls_ssl_conf_renegotiation(&s->config, MBEDTLS_SSL_RENEGOTIATION_DISABLED);
    mbedtls_ssl_conf_session_tickets(&s->config, MBEDTLS_SSL_SESSION_TICKETS_DISABLED);
    mbedtls_ssl_conf_verify(&s->config, on_verify, s);
    if (alpn_len > 0) ret = mbedtls_ssl_conf_alpn_protocols(&s->config, s->alpn);
  }
  if (ret == 0) ret = mbedtls_ssl_setup(&s->ssl, &s->config);
  int no_name = s->ip_len || !s->host[0] || (flags & TLS_CLIENT_NO_SNI);
  if (ret == 0) ret = mbedtls_ssl_set_hostname(&s->ssl, no_name ? NULL : s->host);
  if (ret != 0) {
    last_error = ret;
    session_free(s);
    return NULL;
  }
  mbedtls_ssl_set_bio(&s->ssl, s, bio_send, bio_recv, NULL);
  keylog_arm(s, flags);
  return s;
}

/* The C-string form: the name ends at its first NUL. Callers whose name may
 * hold one (from JS) use tls_client_new_name. */
EMSCRIPTEN_KEEPALIVE session *tls_client_new(ca *trust, const char *servername,
                                             const unsigned char *alpn, size_t alpn_len, int flags) {
  if (!servername) {
    if (init() != 0) return NULL;
    last_error = TLS_BADARG;
    return NULL;
  }
  return tls_client_new_name(trust, (const unsigned char *)servername, strlen(servername), alpn,
                             alpn_len, flags);
}

/* The client's own chain (concatenated DER, its leaf first) and private key
 * (PEM or DER; `pass` decrypts an encrypted one), before the first
 * handshake: 0, or < 0. The key must match the leaf. The caller's buffers
 * hold key material: the engine wipes the key and passphrase bytes it was
 * given once parsed, and frees (zeroizes) its copy with the session. */
/* Whether the private key carries the certificate's public key, compared as
 * DER SubjectPublicKeyInfo. mbedtls_pk_check_pair refuses an RSA key parsed
 * from PKCS#8 under Mbed TLS 4's PSA-backed pk though it matches
 * (homescoop#1121); a key for another certificate still differs here. */
static int same_public_key(mbedtls_pk_context *cert, mbedtls_pk_context *key) {
  static unsigned char a[2048], b[2048];
  int na = mbedtls_pk_write_pubkey_der(cert, a, sizeof a);
  int nb = mbedtls_pk_write_pubkey_der(key, b, sizeof b);
  int same = na > 0 && na == nb && memcmp(a + sizeof a - na, b + sizeof b - nb, (size_t)na) == 0;
  mbedtls_platform_zeroize(b, sizeof b);
  return same;
}

_Static_assert(PSA_VENDOR_RSA_MAX_KEY_BITS == 8192u, "rsa-max-key-bits-8192.patch");

static size_t cert_rsa_bits(const unsigned char *der, size_t len) {
  unsigned char *p = (unsigned char *)der, *end = p + len;
  const int seq = MBEDTLS_ASN1_CONSTRUCTED | MBEDTLS_ASN1_SEQUENCE;
  size_t n;
  mbedtls_asn1_buf oid, params;
  if (mbedtls_asn1_get_tag(&p, end, &n, seq) != 0) return 0;
  end = p + n;
  if (mbedtls_asn1_get_tag(&p, end, &n, seq) != 0) return 0;
  end = p + n;
  if (mbedtls_asn1_get_tag(&p, end, &n, MBEDTLS_ASN1_CONTEXT_SPECIFIC | MBEDTLS_ASN1_CONSTRUCTED) == 0)
    p += n;
  if (mbedtls_asn1_get_tag(&p, end, &n, MBEDTLS_ASN1_INTEGER) != 0) return 0;
  p += n;
  for (int i = 0; i < 4; i++) {
    if (mbedtls_asn1_get_tag(&p, end, &n, seq) != 0) return 0;
    p += n;
  }
  if (mbedtls_asn1_get_tag(&p, end, &n, seq) != 0) return 0;
  end = p + n;
  if (mbedtls_asn1_get_alg(&p, end, &oid, &params) != 0) return 0;
  if (MBEDTLS_OID_CMP(MBEDTLS_OID_PKCS1 "\x01", &oid) != 0) return 0;
  if (mbedtls_asn1_get_bitstring_null(&p, end, &n) != 0) return 0;
  end = p + n;
  if (mbedtls_asn1_get_tag(&p, end, &n, seq) != 0) return 0;
  if (mbedtls_asn1_get_tag(&p, end, &n, MBEDTLS_ASN1_INTEGER) != 0) return 0;
  while (n > 0 && *p == 0) {
    p++;
    n--;
  }
  if (n == 0) return 0;
  size_t bits = (n - 1) * 8;
  for (unsigned top = *p; top; top >>= 1) bits++;
  return bits;
}

static int load_own(mbedtls_x509_crt *own_chain, mbedtls_pk_context *own_key, int *count,
                    const unsigned char *chain, size_t chain_len, unsigned char *key,
                    size_t key_len, unsigned char *pass, size_t pass_len) {
  if (!chain || !key || chain_len == 0 || key_len == 0) return TLS_BADARG;
  int ret;
  for (size_t at = 0; at < chain_len;) {
    unsigned char *p = (unsigned char *)chain + at;
    unsigned char *start = p;
    size_t body;
    ret = mbedtls_asn1_get_tag(&p, (unsigned char *)chain + chain_len, &body,
                               MBEDTLS_ASN1_CONSTRUCTED | MBEDTLS_ASN1_SEQUENCE);
    if (ret != 0) return ret;
    size_t whole = (size_t)(p - start) + body;
    ret = mbedtls_x509_crt_parse_der(own_chain, start, whole);
    if (ret != 0 && cert_rsa_bits(start, whole) > PSA_VENDOR_RSA_MAX_KEY_BITS) ret = TLS_RSA_TOO_LARGE;
    if (ret != 0) return ret;
    if (count) (*count)++;
    at += whole;
  }
  ret = mbedtls_pk_parse_key(own_key, key, key_len, pass_len ? pass : NULL, pass_len);
  if (ret == 0 && mbedtls_pk_check_pair(&own_chain->pk, own_key) != 0 &&
      !same_public_key(&own_chain->pk, own_key))
    ret = TLS_BADARG;
  return ret;
}

EMSCRIPTEN_KEEPALIVE int tls_client_cert(session *s, const unsigned char *chain, size_t chain_len,
                                         unsigned char *key, size_t key_len, unsigned char *pass,
                                         size_t pass_len) {
  int ret = TLS_BADARG;
  int mine = 0;
  if (s->own_set || s->server || s->started || chain_len == 0 || key_len == 0) goto done;
  mbedtls_x509_crt_init(&s->own_chain);
  mbedtls_pk_init(&s->own_key);
  s->own_set = mine = 1;
  ret = load_own(&s->own_chain, &s->own_key, NULL, chain, chain_len, key, key_len, pass, pass_len);
  if (ret == 0) ret = mbedtls_ssl_conf_own_cert(&s->config, &s->own_chain, &s->own_key);
done:
  if (key) mbedtls_platform_zeroize(key, key_len);
  if (pass) mbedtls_platform_zeroize(pass, pass_len);
  if (ret != 0) {
    if (mine) {
      mbedtls_x509_crt_free(&s->own_chain);
      mbedtls_pk_free(&s->own_key);
      s->own_set = 0;
    }
    return last_error = ret;
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE leaf *tls_leaf_import(const unsigned char *chain, size_t chain_len,
                                           unsigned char *key, size_t key_len, unsigned char *pass,
                                           size_t pass_len) {
  leaf *l = NULL;
  int ret = init();
  if (ret != 0) goto done;
  l = calloc(1, sizeof *l);
  if (!l) {
    ret = TLS_NOMEM;
    goto done;
  }
  l->refs = 1;
  mbedtls_pk_init(&l->key);
  mbedtls_x509_crt_init(&l->chain);
  ret = load_own(&l->chain, &l->key, &l->certs, chain, chain_len, key, key_len, pass, pass_len);
done:
  if (key) mbedtls_platform_zeroize(key, key_len);
  if (pass) mbedtls_platform_zeroize(pass, pass_len);
  if (ret != 0) {
    if (l) leaf_release(l);
    last_error = ret;
    return NULL;
  }
  return l;
}

static int on_selected(mbedtls_ssl_context *ssl) {
  session *s = mbedtls_ssl_get_user_data_p(ssl);
  size_t n = 0;
  const unsigned char *name = mbedtls_ssl_get_hs_sni(ssl, &n);
  const char *agreed = mbedtls_ssl_get_alpn_protocol(ssl);
  const char *chosen = s->alpn[0];
  int same_name = n == s->sni_len && (n == 0 || (name && memcmp(name, s->sni, n) == 0));
  int same_alpn = chosen ? agreed && strcmp(agreed, chosen) == 0 : agreed == NULL;
  if (s->select == SELECT_DONE && same_name && same_alpn) {
    if (s->hs_set) {
      mbedtls_ssl_set_hs_authmode(ssl, s->hs_authmode);
      if (s->hs_trust) mbedtls_ssl_set_hs_ca_chain(ssl, &s->hs_trust->roots, NULL);
    }
    return 0;
  }
  mbedtls_ssl_send_alert_message(ssl, MBEDTLS_SSL_ALERT_LEVEL_FATAL,
                                 MBEDTLS_SSL_ALERT_MSG_HANDSHAKE_FAILURE);
  return MBEDTLS_ERR_SSL_HANDSHAKE_FAILURE;
}

EMSCRIPTEN_KEEPALIVE session *tls_server_new(leaf *l, const unsigned char *alpn, size_t alpn_len,
                                             ca *client_ca, int flags) {
  if (init() != 0) return NULL;
  int select = (flags & TLS_SERVER_SELECT) != 0;
  int auth = flags & (TLS_SERVER_REQUEST_CERT | TLS_SERVER_REQUIRE_CERT);
  if ((!l && !select) || (l && l->certs == 0) || (alpn_len > 0 && (!alpn || select)) ||
      (flags & ~(TLS_SERVER_REQUEST_CERT | TLS_SERVER_REQUIRE_CERT | TLS_SERVER_SELECT | TLS_KEYLOG |
                 TLS_VERSION_FLAGS)) != 0 ||
      auth == (TLS_SERVER_REQUEST_CERT | TLS_SERVER_REQUIRE_CERT) || (auth != 0 && !client_ca)) {
    last_error = TLS_BADARG;
    return NULL;
  }
  if (version_range_empty(flags)) {
    last_error = TLS_VERSION_RANGE;
    return NULL;
  }
  session *s = calloc(1, sizeof *s);
  if (!s) {
    last_error = TLS_NOMEM;
    return NULL;
  }
  s->server = 1;
  s->select = select ? SELECT_WAIT : 0;
  mbedtls_ssl_init(&s->ssl);
  mbedtls_ssl_config_init(&s->config);
  if (l) {
    s->leaf = l;
    l->refs++;
  }
  if (auth != 0) {
    s->trust = client_ca;
    client_ca->refs++;
  }
  int ret = parse_alpn(s, alpn, alpn_len);
  if (ret >= 0)
    ret = mbedtls_ssl_config_defaults(&s->config, MBEDTLS_SSL_IS_SERVER,
                                      MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT);
  if (ret == 0) {
    conf_version_range(s, flags);
    if (select) mbedtls_ssl_conf_cert_cb(&s->config, on_selected);
    else mbedtls_ssl_conf_sni(&s->config, on_any_sni, s);
    if (auth != 0) {
      mbedtls_ssl_conf_authmode(&s->config, auth == TLS_SERVER_REQUIRE_CERT
                                                ? MBEDTLS_SSL_VERIFY_REQUIRED
                                                : MBEDTLS_SSL_VERIFY_OPTIONAL);
      mbedtls_ssl_conf_ca_chain(&s->config, &client_ca->roots, NULL);
    } else {
      mbedtls_ssl_conf_authmode(&s->config, MBEDTLS_SSL_VERIFY_NONE);
    }
    if (!select) ret = mbedtls_ssl_conf_own_cert(&s->config, &l->chain, &l->key);
  }
  if (ret == 0 && alpn_len > 0) ret = mbedtls_ssl_conf_alpn_protocols(&s->config, s->alpn);
  if (ret == 0) ret = mbedtls_ssl_setup(&s->ssl, &s->config);
  if (ret != 0) {
    last_error = ret;
    session_free(s);
    return NULL;
  }
  mbedtls_ssl_set_user_data_p(&s->ssl, s);
  mbedtls_ssl_set_bio(&s->ssl, s, bio_send, bio_recv, NULL);
  keylog_arm(s, flags);
  return s;
}

static unsigned char hello[HELLO_MAX];

static size_t be16(const unsigned char *p) { return ((size_t)p[0] << 8) | p[1]; }

static int hello_assemble(session *s, size_t *len) {
  size_t at = 0, have = 0;
  for (;;) {
    if (have >= 4) {
      if (hello[0] != MBEDTLS_SSL_HS_CLIENT_HELLO) return -MBEDTLS_SSL_ALERT_MSG_UNEXPECTED_MESSAGE;
      size_t need = 4 + (((size_t)hello[1] << 16) | ((size_t)hello[2] << 8) | hello[3]);
      if (need > HELLO_MAX) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
      if (have >= need) {
        *len = need;
        return 1;
      }
    }
    if (s->in_len - at < 5) break;
    const unsigned char *rec = s->in + at;
    if (rec[0] != MBEDTLS_SSL_MSG_HANDSHAKE) return -MBEDTLS_SSL_ALERT_MSG_UNEXPECTED_MESSAGE;
    if (rec[1] != 3) return -MBEDTLS_SSL_ALERT_MSG_PROTOCOL_VERSION;
    size_t body = be16(rec + 3);
    if (body == 0) return -MBEDTLS_SSL_ALERT_MSG_UNEXPECTED_MESSAGE;
    if (body > 16384) return -MBEDTLS_SSL_ALERT_MSG_RECORD_OVERFLOW;
    if (s->in_len - at - 5 < body) break;
    if (have + body > HELLO_MAX) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
    memcpy(hello + have, rec + 5, body);
    have += body;
    at += 5 + body;
  }
  if (s->in_len == IN_CAP) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
  return 0;
}

static int hello_sni(session *s, const unsigned char *p, size_t len) {
  if (len < 2 || be16(p) != len - 2) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
  for (size_t at = 2; at < len;) {
    if (len - at < 3) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
    size_t n = be16(p + at + 1);
    if (len - at - 3 < n) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
    if (p[at] == MBEDTLS_TLS_EXT_SERVERNAME_HOSTNAME) {
      if (n == 0) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
      if (n >= sizeof s->sni) return -MBEDTLS_SSL_ALERT_MSG_UNRECOGNIZED_NAME;
      memcpy(s->sni, p + at + 3, n);
      s->sni_len = n;
      return 0;
    }
    at += 3 + n;
  }
  return 0;
}

static int hello_alpn(session *s, const unsigned char *p, size_t len) {
  if (len < 4 || be16(p) != len - 2) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
  for (size_t at = 2; at < len; at += 1 + p[at])
    if (p[at] == 0 || len - at - 1 < p[at]) return -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
  s->client_alpn = malloc(len - 2);
  if (!s->client_alpn) return -MBEDTLS_SSL_ALERT_MSG_INTERNAL_ERROR;
  memcpy(s->client_alpn, p + 2, len - 2);
  s->client_alpn_len = len - 2;
  return 0;
}

static int hello_parse(session *s, const unsigned char *p, size_t len) {
  const int bad = -MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR;
  size_t at = 2 + 32;
  if (len < at + 1 || p[at] > 32) return bad;
  at += 1 + p[at];
  if (len < at + 2) return bad;
  size_t suites = be16(p + at);
  if (suites < 2 || (suites & 1) || len - at - 2 < suites) return bad;
  at += 2 + suites;
  if (len < at + 1 || p[at] == 0 || len - at - 1 < p[at]) return bad;
  at += 1 + p[at];
  if (at == len) return 0;
  if (len - at < 2 || be16(p + at) != len - at - 2) return bad;
  int seen_sni = 0, seen_alpn = 0;
  for (at += 2; at < len;) {
    if (len - at < 4) return bad;
    size_t type = be16(p + at), n = be16(p + at + 2);
    if (len - at - 4 < n) return bad;
    const unsigned char *ext = p + at + 4;
    int ret = 0;
    if (type == MBEDTLS_TLS_EXT_SERVERNAME) {
      if (seen_sni++) return -MBEDTLS_SSL_ALERT_MSG_ILLEGAL_PARAMETER;
      ret = hello_sni(s, ext, n);
    } else if (type == MBEDTLS_TLS_EXT_ALPN) {
      if (seen_alpn++) return -MBEDTLS_SSL_ALERT_MSG_ILLEGAL_PARAMETER;
      ret = hello_alpn(s, ext, n);
    }
    if (ret != 0) return ret;
    at += 4 + n;
  }
  return 0;
}

static int alert_error(int alert) {
  switch (alert) {
    case MBEDTLS_SSL_ALERT_MSG_UNRECOGNIZED_NAME: return MBEDTLS_ERR_SSL_UNRECOGNIZED_NAME;
    case MBEDTLS_SSL_ALERT_MSG_NO_APPLICATION_PROTOCOL: return MBEDTLS_ERR_SSL_NO_APPLICATION_PROTOCOL;
    case MBEDTLS_SSL_ALERT_MSG_DECODE_ERROR: return MBEDTLS_ERR_SSL_DECODE_ERROR;
    case MBEDTLS_SSL_ALERT_MSG_ILLEGAL_PARAMETER: return MBEDTLS_ERR_SSL_ILLEGAL_PARAMETER;
    case MBEDTLS_SSL_ALERT_MSG_UNEXPECTED_MESSAGE: return MBEDTLS_ERR_SSL_UNEXPECTED_MESSAGE;
    case MBEDTLS_SSL_ALERT_MSG_PROTOCOL_VERSION: return MBEDTLS_ERR_SSL_BAD_PROTOCOL_VERSION;
    case MBEDTLS_SSL_ALERT_MSG_INTERNAL_ERROR: return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
  }
  return MBEDTLS_ERR_SSL_HANDSHAKE_FAILURE;
}

static int refuse(session *s, int alert) {
  if (OUT_CAP - s->out_len >= 7) {
    const unsigned char record[7] = {MBEDTLS_SSL_MSG_ALERT, 3, 3, 0, 2, MBEDTLS_SSL_ALERT_LEVEL_FATAL,
                                     (unsigned char)alert};
    memcpy(s->out + s->out_len, record, sizeof record);
    s->out_len += sizeof record;
  }
  s->select = SELECT_REFUSED;
  s->refused = alert_error(alert);
  return last_error = s->refused;
}

static int select_gate(session *s) {
  if (s->select == 0 || s->select == SELECT_DONE) return 1;
  if (s->select == SELECT_REFUSED) return last_error = s->refused;
  if (s->select == SELECT_WAIT) {
    size_t len = 0;
    int ret = hello_assemble(s, &len);
    if (ret == 0) return s->in_eof ? (last_error = MBEDTLS_ERR_SSL_CONN_EOF) : 0;
    if (ret > 0) {
      s->sni_len = 0;
      ret = hello_parse(s, hello + 4, len - 4);
      mbedtls_platform_zeroize(hello, len);
    }
    if (ret < 0) {
      free(s->client_alpn);
      s->client_alpn = NULL;
      s->client_alpn_len = 0;
      s->sni_len = 0;
      return refuse(s, -ret);
    }
    s->select = SELECT_PAUSED;
  }
  return TLS_SELECT;
}

static int alpn_offered(session *s, const unsigned char *name, size_t len) {
  for (size_t at = 0; at < s->client_alpn_len; at += 1 + s->client_alpn[at])
    if (s->client_alpn[at] == len && memcmp(s->client_alpn + at + 1, name, len) == 0) return 1;
  return 0;
}

EMSCRIPTEN_KEEPALIVE int tls_server_select(session *s, leaf *l, const unsigned char *alpn,
                                           size_t alpn_len) {
  leaf *chosen = l ? l : s->leaf;
  if (s->select != SELECT_PAUSED || !chosen || chosen->certs == 0 ||
      (alpn_len > 0 && (!alpn || alpn_len >= sizeof s->alpn_buf || memchr(alpn, 0, alpn_len) ||
                        !alpn_offered(s, alpn, alpn_len))))
    return last_error = TLS_BADARG;
  if (chosen != s->leaf) {
    chosen->refs++;
    if (s->leaf) leaf_release(s->leaf);
    s->leaf = chosen;
  }
  int ret = mbedtls_ssl_conf_own_cert(&s->config, &chosen->chain, &chosen->key);
  if (ret == 0 && alpn_len > 0) {
    memcpy(s->alpn_buf, alpn, alpn_len);
    s->alpn_buf[alpn_len] = 0;
    s->alpn[0] = s->alpn_buf;
    s->alpn[1] = NULL;
    ret = mbedtls_ssl_conf_alpn_protocols(&s->config, s->alpn);
  }
  if (ret != 0) return refuse(s, MBEDTLS_SSL_ALERT_MSG_INTERNAL_ERROR);
  s->select = SELECT_DONE;
  return 0;
}

EMSCRIPTEN_KEEPALIVE int tls_server_select2(session *s, leaf *l, const unsigned char *alpn,
                                            size_t alpn_len, ca *client_ca, int flags) {
  int auth = flags & (TLS_SERVER_REQUEST_CERT | TLS_SERVER_REQUIRE_CERT);
  if (flags != auth || auth == (TLS_SERVER_REQUEST_CERT | TLS_SERVER_REQUIRE_CERT) ||
      (auth != 0 && !client_ca))
    return last_error = TLS_BADARG;
  int ret = tls_server_select(s, l, alpn, alpn_len);
  if (ret != 0) return ret;
  if (auth != 0) {
    s->hs_trust = client_ca;
    client_ca->refs++;
  }
  s->hs_authmode = auth == TLS_SERVER_REQUIRE_CERT   ? MBEDTLS_SSL_VERIFY_REQUIRED
                   : auth == TLS_SERVER_REQUEST_CERT ? MBEDTLS_SSL_VERIFY_OPTIONAL
                                                     : MBEDTLS_SSL_VERIFY_NONE;
  s->hs_set = 1;
  return 0;
}

EMSCRIPTEN_KEEPALIVE int tls_server_refuse(session *s, int alert) {
  if (s->select != SELECT_PAUSED) return last_error = TLS_BADARG;
  switch (alert) {
    case MBEDTLS_SSL_ALERT_MSG_HANDSHAKE_FAILURE:
    case MBEDTLS_SSL_ALERT_MSG_ACCESS_DENIED:
    case MBEDTLS_SSL_ALERT_MSG_INTERNAL_ERROR:
    case MBEDTLS_SSL_ALERT_MSG_UNRECOGNIZED_NAME:
    case MBEDTLS_SSL_ALERT_MSG_NO_APPLICATION_PROTOCOL: {
      int before = last_error;
      refuse(s, alert);
      last_error = before;
      return 0;
    }
  }
  return last_error = TLS_BADARG;
}

EMSCRIPTEN_KEEPALIVE int tls_client_alpn(session *s, unsigned char *out, size_t max) {
  if (s->client_alpn_len > max) return TLS_BADARG;
  if (s->client_alpn_len > 0) memcpy(out, s->client_alpn, s->client_alpn_len);
  return (int)s->client_alpn_len;
}

EMSCRIPTEN_KEEPALIVE int tls_sni(session *s, char *out, size_t max) {
  if (s->sni_len > max) return TLS_BADARG;
  if (s->sni_len > 0) memcpy(out, s->sni, s->sni_len);
  return (int)s->sni_len;
}

/* 1 when the leaf did not match the server name. Under TLS_CLIENT_VERIFY_CHAIN_ONLY
 * this is the check the verification result left out: the caller MUST check the
 * server's identity itself (e.g. Node's checkServerIdentity). */
EMSCRIPTEN_KEEPALIVE int tls_name_mismatch(session *s) { return s->name_mismatch; }

/* The negotiated ciphersuite's IANA number, 0 before the handshake. */
EMSCRIPTEN_KEEPALIVE int tls_ciphersuite(session *s) {
  if (!mbedtls_ssl_is_handshake_over(&s->ssl)) return 0;
  return mbedtls_ssl_get_ciphersuite_id_from_ssl(&s->ssl);
}

/* The description number of the fatal alert the server sent (116
 * certificate_required, 40 handshake_failure, ...), -1 when none was received
 * and for a server session. Mbed TLS's public mbedtls_ssl_get_fatal_alert(). */
EMSCRIPTEN_KEEPALIVE int tls_last_alert(session *s) {
  if (s->server) return -1;
  int alert = mbedtls_ssl_get_fatal_alert(&s->ssl);
  return alert < 0 ? -1 : alert;
}

/* Drive the handshake: 1 when it is done, 0 when it needs more ciphertext
 * (drain tls_out first), or an error (a refused certificate is
 * MBEDTLS_ERR_X509_CERT_VERIFY_FAILED; tls_verify_result says why). */
EMSCRIPTEN_KEEPALIVE int tls_handshake(session *s) {
  s->started = 1;
  int gate = select_gate(s);
  if (gate != 1) return gate;
  for (;;) {
    if (mbedtls_ssl_is_handshake_over(&s->ssl)) return 1;
    int ret = mbedtls_ssl_handshake(&s->ssl);
    if (ret == 0) return 1;
    if (ret == MBEDTLS_ERR_SSL_RECEIVED_NEW_SESSION_TICKET) continue;
    if (want(ret)) return 0;
    return last_error = ret;
  }
}

/* Mbed TLS's verification flags (MBEDTLS_X509_BADCERT_*): 0 when the chain
 * verified, -1 before the server's certificate arrived. */
EMSCRIPTEN_KEEPALIVE int tls_verify_result(session *s) {
  return (int)mbedtls_ssl_get_verify_result(&s->ssl);
}

/* The verification flags in words, one reason per line. */
EMSCRIPTEN_KEEPALIVE int tls_verify_info(int flags, char *out, size_t max) {
  return mbedtls_x509_crt_verify_info(out, max, "", (uint32_t)flags);
}

/* The protocol ALPN agreed on, at the start of `out`: its length, or 0 for none. */
EMSCRIPTEN_KEEPALIVE int tls_alpn(session *s, char *out, size_t max) {
  const char *p = mbedtls_ssl_get_alpn_protocol(&s->ssl);
  if (!p) return 0;
  size_t n = strlen(p);
  if (n > max) return TLS_BADARG;
  memcpy(out, p, n);
  return (int)n;
}

static const mbedtls_x509_crt *peer_chain(session *s) { return mbedtls_ssl_get_peer_cert(&s->ssl); }

/* How many certificates the server sent. */
EMSCRIPTEN_KEEPALIVE int tls_peer_count(session *s) {
  int n = 0;
  for (const mbedtls_x509_crt *c = peer_chain(s); c && c->raw.p; c = c->next) n++;
  return n;
}

/* The server's certificate at `index` (0 = its leaf) as DER: its length, or < 0. */
EMSCRIPTEN_KEEPALIVE int tls_peer_der(session *s, int index, unsigned char *out, size_t max) {
  const mbedtls_x509_crt *c = peer_chain(s);
  for (int i = 0; c && c->raw.p && i < index; i++) c = c->next;
  if (index < 0 || !c || !c->raw.p) return TLS_BADARG;
  if (c->raw.len > max) return TLS_NOMEM;
  memcpy(out, c->raw.p, c->raw.len);
  return (int)c->raw.len;
}

/* Take up to `len` bytes of ciphertext from the client; how many were taken. */
EMSCRIPTEN_KEEPALIVE int tls_feed(session *s, const unsigned char *bytes, size_t len) {
  size_t room = IN_CAP - s->in_len;
  size_t n = len < room ? len : room;
  memcpy(s->in + s->in_len, bytes, n);
  s->in_len += n;
  return (int)n;
}

/* The client closed its side: no more ciphertext will come. */
EMSCRIPTEN_KEEPALIVE void tls_feed_eof(session *s) { s->in_eof = 1; }

/* Room left for tls_feed. */
EMSCRIPTEN_KEEPALIVE int tls_in_room(session *s) { return (int)(IN_CAP - s->in_len); }

static int want(int ret) {
  return ret == MBEDTLS_ERR_SSL_WANT_READ || ret == MBEDTLS_ERR_SSL_WANT_WRITE ||
         ret == MBEDTLS_ERR_SSL_RECEIVED_NEW_SESSION_TICKET ||
         ret == MBEDTLS_ERR_SSL_ASYNC_IN_PROGRESS;
}

/* Plaintext from the peer: > 0 bytes, 0 when more ciphertext is needed, TLS_EOF, or an error. */
EMSCRIPTEN_KEEPALIVE int tls_read(session *s, unsigned char *out, size_t max) {
  s->started = 1;
  int gate = select_gate(s);
  if (gate == TLS_SELECT) return TLS_SELECT_PENDING;
  if (gate == MBEDTLS_ERR_SSL_CONN_EOF) return TLS_EOF;
  if (gate != 1) return gate;
  for (int spins = 0;; spins++) {
    int ret;
    if (!mbedtls_ssl_is_handshake_over(&s->ssl)) {
      ret = mbedtls_ssl_handshake(&s->ssl);
      if (ret == 0) continue; /* done: on to the first read */
    } else {
      ret = mbedtls_ssl_read(&s->ssl, out, max);
      if (ret > 0) return ret;
      if (ret == 0) return TLS_EOF;
    }
    if (ret == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY || ret == MBEDTLS_ERR_SSL_CONN_EOF) return TLS_EOF;
    if (ret == MBEDTLS_ERR_SSL_RECEIVED_NEW_SESSION_TICKET) continue;
    /* A client's TLS 1.3 NewSessionTickets (two may share a record) each end a
     * read with WANT_READ while the data behind them is already buffered: go
     * on while ciphertext or a record is waiting (homescoop#1032). */
    if (want(ret) && spins < 64 && (s->in_len > 0 || mbedtls_ssl_check_pending(&s->ssl))) continue;
    if (want(ret)) return 0;
    return last_error = ret;
  }
}

/* Encrypt up to `len` bytes of plaintext: how many were taken (0: drain tls_out and retry), or an error. */
EMSCRIPTEN_KEEPALIVE int tls_write(session *s, const unsigned char *bytes, size_t len) {
  s->started = 1;
  int gate = select_gate(s);
  if (gate == TLS_SELECT) return TLS_SELECT_PENDING;
  if (gate != 1) return gate;
  int ret = mbedtls_ssl_write(&s->ssl, bytes, len);
  if (ret >= 0) return ret;
  if (want(ret)) return 0;
  return last_error = ret;
}

/* Whether the handshake is done (a write before it would drive it, which the proxy never needs). */
EMSCRIPTEN_KEEPALIVE int tls_handshake_done(session *s) {
  return mbedtls_ssl_is_handshake_over(&s->ssl);
}

EMSCRIPTEN_KEEPALIVE int tls_out_size(session *s) { return (int)s->out_len; }

/* Take up to `max` bytes of ciphertext to send to the client. */
EMSCRIPTEN_KEEPALIVE int tls_out_take(session *s, unsigned char *out, size_t max) {
  size_t n = max < s->out_len ? max : s->out_len;
  memcpy(out, s->out, n);
  memmove(s->out, s->out + n, s->out_len - n);
  s->out_len -= n;
  return (int)n;
}

/* Queue close_notify (then drain tls_out). */
EMSCRIPTEN_KEEPALIVE int tls_close(session *s) {
  int ret = mbedtls_ssl_close_notify(&s->ssl);
  return want(ret) ? 0 : ret;
}

/* 0x0303 (TLS 1.2) or 0x0304 (TLS 1.3) once negotiated. */
EMSCRIPTEN_KEEPALIVE int tls_version(session *s) {
  return (int)mbedtls_ssl_get_version_number(&s->ssl);
}

/* 1 when the client agreed on http/1.1 by ALPN. */
EMSCRIPTEN_KEEPALIVE int tls_alpn_http11(session *s) {
  return mbedtls_ssl_get_alpn_protocol(&s->ssl) != NULL;
}

EMSCRIPTEN_KEEPALIVE void tls_session_free(session *s) { session_free(s); }

/* ---- offline chain verification (slicc-kernel#1090) --------------------- */

/* Every error path of tls_chain_verify sets this: a caller that reads only
 * the flags never sees 0 (verified) for a chain that was not verified. */
#define TLS_CHAIN_UNVERIFIED 0xffffffffu

static int chain_alloc_error;

/* Test hook: the next tls_chain_verify fails as an allocation failure. It
 * takes no code, so it can only make a verification fail. */
EMSCRIPTEN_KEEPALIVE void tls_test_chain_verify_alloc_error(void) { chain_alloc_error = 1; }

typedef struct {
  unsigned char ip[16];
  size_t ip_len;
} chain_name;

static int on_chain_verify(void *ctx, mbedtls_x509_crt *crt, int depth, uint32_t *flags) {
  const chain_name *n = ctx;
  if (depth == 0) ip_name_flags(n->ip, n->ip_len, crt, flags);
  return 0;
}

static int parse_chain(mbedtls_x509_crt *out, const unsigned char *chain, size_t chain_len) {
  if (!chain || chain_len == 0) return TLS_BADARG;
  for (size_t at = 0; at < chain_len;) {
    unsigned char *p = (unsigned char *)chain + at;
    unsigned char *start = p;
    size_t body;
    int ret = mbedtls_asn1_get_tag(&p, (unsigned char *)chain + chain_len, &body,
                                   MBEDTLS_ASN1_CONSTRUCTED | MBEDTLS_ASN1_SEQUENCE);
    if (ret != 0) return ret;
    size_t whole = (size_t)(p - start) + body;
    ret = mbedtls_x509_crt_parse_der(out, start, whole);
    if (ret != 0) return ret;
    at += whole;
  }
  return 0;
}

/* A server's leaf must allow what a client session requires of it: a
 * digitalSignature key usage and, when it lists extended key usages,
 * serverAuth. */
static void usage_flags(const mbedtls_x509_crt *leaf, uint32_t *flags) {
  if (mbedtls_x509_crt_check_key_usage(leaf, MBEDTLS_X509_KU_DIGITAL_SIGNATURE) != 0)
    *flags |= MBEDTLS_X509_BADCERT_KEY_USAGE;
  if (mbedtls_x509_crt_check_extended_key_usage(leaf, MBEDTLS_OID_SERVER_AUTH,
                                                MBEDTLS_OID_SIZE(MBEDTLS_OID_SERVER_AUTH)) != 0)
    *flags |= MBEDTLS_X509_BADCERT_EXT_KEY_USAGE;
}

/* Verify `chain` (concatenated DER, the leaf first) against `store` outside
 * any handshake, with the checks a client session makes: the default
 * profile, the store's roots, validity by the real clock, the leaf's usage,
 * and the session's name check (an IP literal only against an iPAddress SAN,
 * a DNS name by Mbed TLS, one trailing dot stripped). 0 only when verified
 * (*flags_out 0); 1 when it verified and failed (*flags_out the reasons);
 * < 0 for an error, with *flags_out = TLS_CHAIN_UNVERIFIED. A NULL
 * `hostname` skips the name check: the caller must establish the server's
 * identity another way (an SPKI pin). Nothing is kept. */
EMSCRIPTEN_KEEPALIVE int tls_chain_verify(ca *store, const unsigned char *chain, size_t chain_len,
                                          const char *hostname, uint32_t *flags_out) {
  if (!flags_out) return TLS_BADARG;
  *flags_out = TLS_CHAIN_UNVERIFIED;
  if (init() != 0) return last_error;
  if (chain_alloc_error) {
    chain_alloc_error = 0;
    return last_error = MBEDTLS_ERR_X509_ALLOC_FAILED;
  }
  if (!store || (hostname && strlen(hostname) >= 256)) return last_error = TLS_BADARG;
  char host[256] = {0};
  chain_name name = {0};
  if (hostname) {
    strcpy(host, hostname);
    name.ip_len = name_parse(host, name.ip);
  }
  mbedtls_x509_crt crt;
  mbedtls_x509_crt_init(&crt);
  int ret = parse_chain(&crt, chain, chain_len);
  uint32_t flags = 0;
  if (ret == 0) {
    const char *cn = hostname && name.ip_len == 0 && host[0] ? host : NULL;
    ret = mbedtls_x509_crt_verify_with_profile(&crt, &store->roots, NULL,
                                               &mbedtls_x509_crt_profile_default, cn, &flags,
                                               on_chain_verify, &name);
    if (ret == MBEDTLS_ERR_X509_CERT_VERIFY_FAILED) ret = 0;
    if (ret == 0 && hostname && !host[0]) flags |= MBEDTLS_X509_BADCERT_CN_MISMATCH;
  }
  if (ret == 0) usage_flags(&crt, &flags);
  mbedtls_x509_crt_free(&crt);
  if (ret != 0) return last_error = ret;
  *flags_out = flags;
  return flags == 0 ? 0 : 1;
}

