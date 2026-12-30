#include <sys/socket.h>

int old_names(int fd, int which) { return shutdown(fd, which == 0 ? SHUT_RD : which == 1 ? SHUT_WR : SHUT_RDWR); }
int old_number(int fd, int how) { return shutdown(fd, how); }
