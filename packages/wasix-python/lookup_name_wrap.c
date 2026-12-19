#include <errno.h>
#include <netdb.h>

int __real___lookup_name(void *buf, char *canon, const char *name, int family, int flags);

__attribute__((visibility("hidden")))
int __wrap___lookup_name(void *buf, char *canon, const char *name, int family, int flags)
{
	int saved = errno;
	errno = 0;
	int cnt = __real___lookup_name(buf, canon, name, family, flags);
	int got = errno;
	if (cnt == EAI_NONAME && (got == ETIMEDOUT || got == EAGAIN)) return EAI_AGAIN;
	if (!got) errno = saved;
	return cnt;
}
