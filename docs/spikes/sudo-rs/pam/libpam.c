/* Single-service probe of the Linux-PAM application ABI. No module loader,
 * passwords, set-id callers, session credentials, reusable approvals or exec. */
#include <fcntl.h>
#include <pwd.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "pam-values.h" /* from sudo-rs's pinned Linux-PAM bindings */

typedef struct {
    char *user, *ruser, *tty;
    enum { NEW, AUTH, ACCOUNT, SESSION } state;
} pam_handle_t;
struct pam_conv;

static int replace(char **dst, const char *value) {
    if (!value || !*value || strlen(value) > 256) return PAM_BAD_ITEM;
    char *copy = strdup(value);
    if (!copy) return PAM_BUF_ERR;
    free(*dst);
    *dst = copy;
    return PAM_SUCCESS;
}

int pam_start(const char *service, const char *user, const struct pam_conv *conv,
              pam_handle_t **out) {
    if (!out) return PAM_SYSTEM_ERR;
    *out = NULL;
    if (!service || strcmp(service, "sudo") || !conv) return PAM_SERVICE_ERR;
    /* This artifact must not operate as root or across a set-id boundary. */
    if (getuid() == 0 || getuid() != geteuid() || getgid() != getegid()) return PAM_PERM_DENIED;
    struct passwd *pw = getpwuid(getuid());
    if (!user || !pw || strcmp(user, pw->pw_name)) return PAM_USER_UNKNOWN;
    pam_handle_t *h = calloc(1, sizeof *h);
    if (!h) return PAM_BUF_ERR;
    int rc = replace(&h->user, user);
    if (rc) { free(h); return rc; }
    *out = h;
    return PAM_SUCCESS;
}

int pam_end(pam_handle_t *h, int status) {
    (void)status;
    if (!h) return PAM_SYSTEM_ERR;
    free(h->user); free(h->ruser); free(h->tty); free(h);
    return PAM_SUCCESS;
}
int pam_set_item(pam_handle_t *h, int item, const void *value) {
    if (!h || !value) return PAM_BAD_ITEM;
    /* No changing a grant to a different principal in this provider. */
    if (item == PAM_USER) return !strcmp(value, h->user) ? PAM_SUCCESS : PAM_PERM_DENIED;
    if (h->state != NEW) return PAM_PERM_DENIED;
    if (item == PAM_RUSER && !strcmp(value, h->user)) return replace(&h->ruser, value);
    if (item == PAM_TTY) return replace(&h->tty, value);
    return PAM_BAD_ITEM;
}
int pam_get_item(const pam_handle_t *h, int item, const void **out) {
    if (!h || !out) return PAM_BAD_ITEM;
    switch (item) {
    case PAM_USER: *out = h->user; break;
    case PAM_RUSER: *out = h->ruser; break;
    case PAM_TTY: *out = h->tty; break;
    default: *out = NULL; return PAM_BAD_ITEM;
    }
    return PAM_SUCCESS;
}

/* One FD = one kernel-stamped request. Exact, bounded replies; no retry on
 * EINTR (withdrawal). No guest claims about pid/uid/command in the header. */
static int decision(void) {
    static const char header[] = "{\"kind\":\"pam.probe\"}\n";
    int fd = open("/dev/embedder", O_RDWR | O_CLOEXEC);
    if (fd < 0) return PAM_AUTHINFO_UNAVAIL;
    int rc = PAM_AUTHINFO_UNAVAIL;
    size_t written = 0, used = 0;
    char reply[8];
    while (written < sizeof header - 1) {
        ssize_t n = write(fd, header + written, sizeof header - 1 - written);
        if (n <= 0) goto done;
        written += n;
    }
    while (used < sizeof reply) {
        ssize_t n = read(fd, reply + used, sizeof reply - used);
        if (n < 0) goto done;
        if (n == 0) {
            if (used == 4 && !memcmp(reply, "once", 4)) rc = PAM_SUCCESS;
            if (used == 4 && !memcmp(reply, "deny", 4)) rc = PAM_PERM_DENIED;
            break;
        }
        used += n;
    }
 done:
    if (close(fd) != 0) return PAM_AUTHINFO_UNAVAIL;
    return rc;
}
int pam_authenticate(pam_handle_t *h, int flags) {
    if (!h || h->state != NEW || !h->ruser || (flags & ~(PAM_SILENT | PAM_DISALLOW_NULL_AUTHTOK))) return PAM_PERM_DENIED;
    int rc = decision();
    if (rc == PAM_SUCCESS) h->state = AUTH;
    return rc;
}
int pam_acct_mgmt(pam_handle_t *h, int flags) {
    if (!h || h->state != AUTH || (flags & ~(PAM_SILENT | PAM_DISALLOW_NULL_AUTHTOK))) return PAM_PERM_DENIED;
    h->state = ACCOUNT; return PAM_SUCCESS;
}
int pam_setcred(pam_handle_t *h, int flags) {
    return h && h->state == ACCOUNT && (flags & ~PAM_SILENT) == PAM_REINITIALIZE_CRED ? PAM_SUCCESS : PAM_CRED_ERR;
}
int pam_open_session(pam_handle_t *h, int flags) {
    if (!h || h->state != ACCOUNT || (flags & ~PAM_SILENT)) return PAM_SESSION_ERR;
    h->state = SESSION; return PAM_SUCCESS;
}
int pam_close_session(pam_handle_t *h, int flags) {
    if (!h || h->state != SESSION || (flags & ~PAM_SILENT)) return PAM_SESSION_ERR;
    h->state = ACCOUNT; return PAM_SUCCESS;
}
char **pam_getenvlist(pam_handle_t *h) {
    return h && h->state == SESSION ? calloc(1, sizeof(char *)) : NULL;
}
int pam_chauthtok(pam_handle_t *h, int flags) { (void)h; (void)flags; return PAM_AUTHTOK_ERR; }
const char *pam_strerror(const pam_handle_t *h, int code) {
    (void)h;
    switch (code) {
    case PAM_SUCCESS: return "success";
    case PAM_AUTHINFO_UNAVAIL: return "probe approval unavailable";
    case PAM_PERM_DENIED: return "probe permission denied";
    case PAM_USER_UNKNOWN: return "not the probe caller";
    default: return "unsupported or invalid probe operation";
    }
}
