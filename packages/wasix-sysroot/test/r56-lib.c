#include <sys/socket.h>

int side_shutdown(int fd, int how) { return shutdown(fd, how); }
