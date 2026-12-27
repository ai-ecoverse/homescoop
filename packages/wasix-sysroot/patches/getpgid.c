#include <errno.h>
#include <fcntl.h>
#include <stddef.h>
#include <string.h>
#include <termios.h>
#include <unistd.h>

int __wasilibc_pgrp = 0;
static pid_t terminal_group;

enum { STATE, PARENT, GROUP, SESSION, TERMINAL, FOREGROUND };

static int from_stat(pid_t pid, int field, pid_t *value)
{
	char path[32] = "/proc/self/stat";
	char text[512];
	if (pid) {
		char digits[12];
		size_t n = 0, at = sizeof "/proc/" - 1;
		for (unsigned v = (unsigned)pid; v; v /= 10) digits[n++] = '0' + v % 10;
		while (n) path[at++] = digits[--n];
		memcpy(path + at, "/stat", sizeof "/stat");
	}
	int fd = open(path, O_RDONLY | O_CLOEXEC);
	if (fd < 0) return -1;
	size_t len = 0;
	ssize_t got;
	while (len < sizeof text - 1 && ((got = read(fd, text + len, sizeof text - 1 - len)) > 0 || (got < 0 && errno == EINTR)))
		if (got > 0) len += (size_t)got;
	close(fd);
	text[len] = '\0';
	char *p = strrchr(text, ')');
	for (int i = STATE; p && i <= field; i++) p = strchr(p + 1, ' ');
	if (!p) return -1;
	int negative = *++p == '-';
	if (negative) p++;
	if (*p < '0' || *p > '9') return -1;
	pid_t v = 0;
	while (*p >= '0' && *p <= '9') v = v * 10 + (*p++ - '0');
	*value = negative ? -v : v;
	return 0;
}

pid_t getpgrp(void)
{
	int saved = errno;
	pid_t group = __wasilibc_pgrp;
	if (!group && from_stat(0, GROUP, &group)) group = 0;
	errno = saved;
	return group;
}

pid_t getpgid(pid_t pid)
{
	pid_t group;
	if (pid == 0 || pid == getpid()) return getpgrp();
	int saved = errno;
	if (pid < 0 || from_stat(pid, GROUP, &group)) {
		errno = ESRCH;
		return -1;
	}
	errno = saved;
	return group;
}

pid_t tcgetpgrp(int fd)
{
	pid_t group, own;
	if (!isatty(fd)) return -1;
	if (terminal_group) return terminal_group;
	int saved = errno;
	if (from_stat(0, FOREGROUND, &group) || group <= 0 || (!from_stat(0, GROUP, &own) && group == own)) group = getpgrp();
	errno = saved;
	return group;
}

int tcsetpgrp(int fd, pid_t group)
{
	if (!isatty(fd)) return -1;
	terminal_group = group;
	return 0;
}
