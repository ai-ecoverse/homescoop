#include <sys/socket.h>

int r56_quiet(void);
int r56_quiet(void) { return SHUT_RDWR; }
