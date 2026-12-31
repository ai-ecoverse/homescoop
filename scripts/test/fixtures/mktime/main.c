#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef SHIM
time_t slicc_mktime(struct tm *tm);
#define mktime slicc_mktime

int _gmtime_js(time_t t, struct tm *tm) { return !gmtime_r(&t, tm); }

int slicc_tz_intl(const char *name, double t, char *abbr, int abbrlen) {
  int answer;
  printf("intl %s %.0f\n", name, t);
  fflush(stdout);
  if (scanf("%d", &answer) != 1) exit(3);
  if (abbr) snprintf(abbr, abbrlen, "XXX");
  return answer;
}
#endif

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  FILE *f = fopen(argv[1], "r");
  char line[256];
  while (f && fgets(line, sizeof line, f)) {
    char *zone = strtok(line, "\t"), *wall = strtok(NULL, "\t"), *flag = strtok(NULL, "\n");
    struct tm tm = {0};
    if (!flag || sscanf(wall, "%d %d %d %d %d %d", &tm.tm_year, &tm.tm_mon, &tm.tm_mday, &tm.tm_hour, &tm.tm_min, &tm.tm_sec) != 6) return 4;
    tm.tm_year -= 1900;
    tm.tm_mon--;
    tm.tm_isdst = atoi(flag);
    setenv("TZ", zone, 1);
    printf("= %lld\n", (long long)mktime(&tm));
    fflush(stdout);
  }
  return 0;
}
