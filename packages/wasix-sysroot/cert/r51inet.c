#include <arpa/inet.h>
#include <stdio.h>

int main(void) {
  printf("%08x %08x\n", (unsigned)ntohl(inet_addr("192.0.2.7")), (unsigned)inet_addr("nowhere"));
  return 0;
}
