#define _GNU_SOURCE
#include <time.h>

time_t _timegm_js(struct tm *tm);
int _gmtime_js(time_t t, struct tm *tm);

time_t timegm(struct tm *tm) {
  time_t t = _timegm_js(tm);
  if (t != -1) _gmtime_js(t, tm);
  tm->tm_isdst = 0;
  tm->__tm_gmtoff = 0;
  tm->__tm_zone = "UTC";
  return t;
}
