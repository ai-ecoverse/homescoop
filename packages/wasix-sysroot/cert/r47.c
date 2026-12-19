#define _GNU_SOURCE
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>

static const char *gai(int r) {
  switch (r) {
    case EAI_AGAIN: return "EAI_AGAIN";
    case EAI_NONAME: return "EAI_NONAME";
    case EAI_NODATA: return "EAI_NODATA";
    case EAI_FAIL: return "EAI_FAIL";
    case EAI_SYSTEM: return "EAI_SYSTEM";
    case EAI_MEMORY: return "EAI_MEMORY";
    default: return "EAI_OTHER";
  }
}

static const char *herr(int e) {
  switch (e) {
    case HOST_NOT_FOUND: return "HOST_NOT_FOUND";
    case TRY_AGAIN: return "TRY_AGAIN";
    case NO_RECOVERY: return "NO_RECOVERY";
    case NO_DATA: return "NO_DATA";
    default: return "OTHER";
  }
}

static void lookup(const char *host, int family) {
  struct addrinfo hints, *res = NULL;
  memset(&hints, 0, sizeof hints);
  hints.ai_family = family;
  hints.ai_socktype = SOCK_STREAM;
  int r = getaddrinfo(host, "80", &hints, &res);
  const char *tag = family == AF_INET ? "inet" : "unspec";
  if (r) {
    printf("getaddrinfo %s %s: %s %s\n", tag, host, gai(r), gai_strerror(r));
    return;
  }
  printf("getaddrinfo %s %s: ok", tag, host);
  for (struct addrinfo *a = res; a; a = a->ai_next) {
    char b[INET6_ADDRSTRLEN] = "";
    if (a->ai_family == AF_INET) inet_ntop(AF_INET, &((struct sockaddr_in *)a->ai_addr)->sin_addr, b, sizeof b);
    else inet_ntop(AF_INET6, &((struct sockaddr_in6 *)a->ai_addr)->sin6_addr, b, sizeof b);
    printf(" %s", b);
  }
  printf("\n");
  freeaddrinfo(res);
}

static void byname(const char *host) {
  h_errno = 0;
  struct hostent *h = gethostbyname(host);
  if (!h) {
    printf("gethostbyname %s: %s\n", host, herr(h_errno));
    return;
  }
  char b[INET_ADDRSTRLEN] = "";
  inet_ntop(AF_INET, h->h_addr_list[0], b, sizeof b);
  printf("gethostbyname %s: ok %s\n", host, b);
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IONBF, 0);
  for (int i = 1; i < argc; i++) {
    const char *a = argv[i];
    if (a[0] == '=') byname(a + 1);
    else if (a[0] == '*') lookup(a + 1, AF_UNSPEC);
    else lookup(a, AF_INET);
  }
  return 0;
}
