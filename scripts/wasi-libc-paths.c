#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sysexits.h>
#include <unistd.h>
#include <wasi/api.h>
#include <wasi/libc-find-relpath.h>
#include <wasi/libc-nocwd.h>
#include <wasi/libc.h>

#ifdef _REENTRANT
#include <pthread.h>
static pthread_mutex_t table_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t cwd_lock = PTHREAD_MUTEX_INITIALIZER;
#define LOCK(l) pthread_mutex_lock(&l)
#define UNLOCK(l) pthread_mutex_unlock(&l)
#else
#define LOCK(l) ((void)0)
#define UNLOCK(l) ((void)0)
#endif

typedef struct {
  char *prefix;
  size_t len;
  int fd;
  bool absolute;
} preopen;

static _Atomic _Bool populated;
static preopen *table;
static size_t count, capacity;

#ifdef WASI_LIBC_PATHS_FOR_PROGRAMS
static bool keep_slash;
#else
static const bool keep_slash = true;
#endif

static bool cwd_known;
static char *cwd;

static const char *skip_dots(const char *path) {
  for (;;) {
    if (path[0] == '.' && path[1] == '/') path += 2;
    else if (path[0] == '.' && path[1] == 0) path += 1;
    else if (path[0] == '/') path += 1;
    else return path;
  }
}

#ifdef WASI_LIBC_PATHS_FOR_PROGRAMS
static const char *skip_one_dot(const char *path) {
  if (path[0] != '.' || (path[1] && path[1] != '/')) return path;
  return path + (path[1] ? 2 : 1);
}
#else
#define skip_one_dot(path) (path)
#endif

static int add(int fd, const char *name) {
  if (count == capacity) {
    size_t more = capacity ? capacity * 2 : 16;
    preopen *grown = realloc(table, more * sizeof *grown);
    if (!grown) return -1;
    table = grown;
    capacity = more;
  }
  char *prefix = strdup(skip_dots(name));
  if (!prefix) return -1;
  size_t len = strlen(prefix);
  while (len && prefix[len - 1] == '/') prefix[--len] = 0;
  table[count++] = (preopen){prefix, len, fd, name[0] == '/'};
  return 0;
}

#ifdef WASI_LIBC_PATHS_FOR_PROGRAMS
static void choose_rules(void) {
  bool root = false;
  keep_slash = false;
  for (size_t i = 0; i < count; i++) {
    if (table[i].len) continue;
    root |= table[i].absolute;
    keep_slash = root && !table[i].absolute;
  }
}
#else
static void choose_rules(void) {}
#endif

void __wasilibc_populate_preopens(void) {
  if (populated) return;
  LOCK(table_lock);
  if (populated) {
    UNLOCK(table_lock);
    return;
  }
  for (__wasi_fd_t fd = 3; fd != 0; ++fd) {
    __wasi_prestat_t stat;
    __wasi_errno_t err = __wasi_fd_prestat_get(fd, &stat);
    if (err == __WASI_ERRNO_BADF) break;
    if (err) _Exit(EX_OSERR);
    if (stat.tag != __WASI_PREOPENTYPE_DIR) continue;
    size_t len = stat.u.dir.pr_name_len;
    char *name = malloc(len + 1);
    if (!name) _Exit(EX_SOFTWARE);
    if (__wasi_fd_prestat_dir_name(fd, (uint8_t *)name, len)) _Exit(EX_OSERR);
    name[len] = 0;
    if (add((int)fd, name)) _Exit(EX_SOFTWARE);
    free(name);
  }
  choose_rules();
  populated = true;
  UNLOCK(table_lock);
}

int __wasilibc_register_preopened_fd(int fd, const char *prefix) {
  __wasilibc_populate_preopens();
  LOCK(table_lock);
  int err = add(fd, prefix);
  UNLOCK(table_lock);
  return err;
}

void __wasilibc_reset_preopens(void) {
  LOCK(table_lock);
  for (size_t i = 0; i < count; i++) free(table[i].prefix);
  free(table);
  table = NULL;
  count = capacity = 0;
  populated = false;
  UNLOCK(table_lock);
}

static bool is_up(const char *name, size_t len) { return len == 2 && name[0] == '.' && name[1] == '.'; }

static bool climbs_out(const char *path) {
  size_t depth = 0;
  while (*path) {
    path += strspn(path, "/");
    size_t len = strcspn(path, "/");
    if (is_up(path, len)) {
      if (!depth--) return true;
    } else if (len && !(len == 1 && path[0] == '.')) {
      depth++;
    }
    path += len;
  }
  return false;
}

static const preopen *longest(const char *path, bool absolute) {
  const preopen *best = NULL;
  for (size_t i = count; i > 0; i--) {
    const preopen *p = &table[i - 1];
    if ((keep_slash && p->absolute != absolute) || (best && p->len <= best->len)) continue;
    if (p->len && (strncmp(path, p->prefix, p->len) || (path[p->len] && path[p->len] != '/'))) continue;
    if (keep_slash && p->len && climbs_out(path + p->len)) continue;
    best = p;
  }
  return best;
}

static bool cwd_unnamed(void) {
  bool found = false;
  __wasilibc_populate_preopens();
  if (!keep_slash) return false;
  LOCK(table_lock);
  for (size_t i = 0; i < count; i++) found |= !table[i].absolute;
  UNLOCK(table_lock);
  return found;
}

int __wasilibc_find_abspath(const char *path, const char **abs_prefix, const char **relative_path) {
  __wasilibc_populate_preopens();
  bool absolute = path[0] == '/';
  const char *name = keep_slash ? skip_dots(path) : path + strspn(path, "/");
  while (keep_slash && absolute && is_up(name, strcspn(name, "/"))) name = skip_dots(name + 2);
  LOCK(table_lock);
  const preopen *p = longest(name, absolute);
  if (!p) {
    UNLOCK(table_lock);
    errno = keep_slash ? ENOTCAPABLE : ENOENT;
    return -1;
  }
  int fd = p->fd;
  *abs_prefix = p->prefix;
  name += p->len;
  UNLOCK(table_lock);
  name += strspn(name, "/");
  *relative_path = *name ? name : ".";
  return fd;
}

static char *join(const char *dir, const char *name) {
  size_t dir_len = strlen(dir), name_len = strlen(name);
  bool slash = dir_len && dir[dir_len - 1] != '/' && name_len;
  char *out = malloc(dir_len + slash + name_len + 1);
  if (!out) return NULL;
  memcpy(out, dir, dir_len);
  if (slash) out[dir_len] = '/';
  memcpy(out + dir_len + slash, name, name_len + 1);
  return out;
}

static char *from_cwd(const char *path) {
  if (path[0] == '/') return strdup(path);
  bool unnamed = cwd_unnamed();
  LOCK(cwd_lock);
  if (!cwd_known) {
    cwd_known = true;
    if (!unnamed) cwd = strdup("/");
  }
  char *out = join(cwd ? cwd : "", keep_slash ? skip_dots(path) : skip_one_dot(path));
  UNLOCK(cwd_lock);
  return out;
}

int __wasilibc_find_relpath_alloc(const char *path, const char **abs_prefix, char **relative, size_t *relative_len,
                                  int can_realloc) {
  char *full = from_cwd(path);
  if (!full) {
    errno = ENOMEM;
    return -1;
  }
  const char *rel;
  int fd = __wasilibc_find_abspath(full, abs_prefix, &rel);
  if (fd == -1) {
    free(full);
    return -1;
  }
  size_t len = strlen(rel) + 1;
  if (len > *relative_len) {
    char *grown = can_realloc ? realloc(*relative, len) : NULL;
    if (!grown) {
      free(full);
      errno = can_realloc ? ENOMEM : ERANGE;
      return -1;
    }
    *relative = grown;
    *relative_len = len;
  }
  memcpy(*relative, rel, len);
  free(full);
  return fd;
}

int __wasilibc_find_relpath(const char *path, const char **abs_prefix, char **relative_path,
                            size_t relative_path_len) {
  return __wasilibc_find_relpath_alloc(path, abs_prefix, relative_path, &relative_path_len, 0);
}

static void tidy(char *path) {
  char *out = path, *in = path;
  if (*in == '/') out++;
  while (*in) {
    while (*in == '/') in++;
    size_t len = strcspn(in, "/");
    if (len && !(len == 1 && in[0] == '.')) {
      if (out > path && out[-1] != '/') *out++ = '/';
      memmove(out, in, len);
      out += len;
    }
    in += len;
  }
  *out = 0;
}

#ifdef WASI_LIBC_PATHS_FOR_PROGRAMS
static void settle_rules(void) { __wasilibc_populate_preopens(); }

static char *below_preopen(const char *prefix, const char *rel) {
  char *dir = join("/", prefix);
  char *out = dir ? join(dir, strcmp(rel, ".") ? rel : "") : NULL;
  free(dir);
  return out;
}
#else
#define below_preopen(prefix, rel) NULL
static void settle_rules(void) {}
#endif

int chdir(const char *path) {
  settle_rules();
  char *full = from_cwd(path);
  if (!full) {
    errno = ENOMEM;
    return -1;
  }
  if (keep_slash) tidy(full);
  struct stat st;
  const char *prefix, *rel;
  int fd = __wasilibc_find_abspath(full, &prefix, &rel);
  int err = fd == -1 ? -1 : __wasilibc_nocwd_fstatat(fd, rel, &st, 0);
  if (!err && !S_ISDIR(st.st_mode)) {
    errno = ENOTDIR;
    err = -1;
  }
  if (!err && !keep_slash) {
    char *kept = below_preopen(prefix, rel);
    free(full);
    full = kept;
    if (!full) {
      errno = ENOMEM;
      return -1;
    }
  }
  if (err) {
    free(full);
    return -1;
  }
  LOCK(cwd_lock);
  char *old = cwd;
  cwd = full;
  if (!keep_slash) cwd_known = true;
  UNLOCK(cwd_lock);
  free(old);
  return 0;
}

static bool same(const struct stat *a, const struct stat *b) { return a->st_dev == b->st_dev && a->st_ino == b->st_ino; }

static bool dotted(const char *path) {
  while (*path) {
    path += strspn(path, "/");
    size_t len = strcspn(path, "/");
    if ((len == 1 && path[0] == '.') || is_up(path, len)) return true;
    path += len;
  }
  return false;
}

static char *walk(void) {
  char *dir = strdup("."), *out = strdup("");
  struct stat here, up, st;
  if (!dir || !out || stat(dir, &here)) goto fail;
  for (int depth = 0; depth < 256; depth++) {
    char *parent = join(dir, "..");
    free(dir);
    dir = parent;
    if (!dir || stat(dir, &up)) goto fail;
    if (same(&here, &up)) {
      free(dir);
      if (*out) return out;
      free(out);
      return strdup("/");
    }
    DIR *list = opendir(dir);
    if (!list) goto fail;
    char *longer = NULL;
    struct dirent *entry;
    errno = 0;
    while (!longer && (entry = readdir(list))) {
      if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, "..")) continue;
      if (fstatat(dirfd(list), entry->d_name, &st, AT_SYMLINK_NOFOLLOW) || !same(&st, &here)) continue;
      char *tail = join("/", entry->d_name);
      if (tail) longer = malloc(strlen(tail) + strlen(out) + 1);
      if (longer) strcat(strcpy(longer, tail), out);
      free(tail);
      if (!longer) break;
    }
    int err = longer ? 0 : errno ? errno : ENOENT;
    closedir(list);
    errno = err;
    if (!longer) goto fail;
    free(out);
    out = longer;
    here = up;
  }
  errno = ELOOP;
fail:
  free(dir);
  free(out);
  return NULL;
}

static char *named(const char *path, const struct stat *here) {
  struct stat st;
  if (!path || path[0] != '/' || dotted(path) || stat(path, &st) || !same(&st, here)) return NULL;
  char *out = strdup(path);
  if (out) tidy(out);
  return out;
}

static char *start_directory(void) {
  struct stat here;
  const char *prefix, *rel;
  int fd = __wasilibc_find_abspath(".", &prefix, &rel);
  if (fd == -1 || __wasilibc_nocwd_fstatat(fd, rel, &here, 0)) return NULL;
  char *out = named(getenv("PWD"), &here);
  if (out) return out;
  char *link = malloc(PATH_MAX);
  if (!link) return NULL;
  ssize_t len = readlink("/proc/self/cwd", link, PATH_MAX - 1);
  link[len < 0 ? 0 : len] = 0;
  out = named(link, &here);
  free(link);
  return out;
}

char *getcwd(char *buf, size_t size) {
  char *at = from_cwd("");
  if (!at) {
    errno = ENOMEM;
    return NULL;
  }
  if (at[0] != '/') {
    char *start = dotted(at) ? NULL : start_directory();
    char *full = start ? join(start, at) : walk();
    free(start);
    free(at);
    if (!full) return NULL;
    at = full;
  }
  if (!buf) return at;
  size_t len = strlen(at) + 1;
  if (size < len) {
    free(at);
    errno = size || !keep_slash ? ERANGE : EINVAL;
    return NULL;
  }
  memcpy(buf, at, len);
  free(at);
  return buf;
}
