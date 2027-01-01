#include <stdio.h>
#include <sys/socket.h>
#include <unistd.h>

int main(void) {
  int pair[2];
  char byte;
  printf("SHUT_RD %d, SHUT_WR %d, SHUT_RDWR %d\n", SHUT_RD, SHUT_WR, SHUT_RDWR);
  if (SHUT_RD) return 0;
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, pair) || shutdown(pair[0], 1)) return 1;
  printf("after shutdown(1): peer reads %zd\n", read(pair[1], &byte, 1));
  printf("and can write %zd\n", write(pair[1], "x", 1));
  printf("which arrives %zd\n", read(pair[0], &byte, 1));
  return 0;
}
