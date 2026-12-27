#define EM_JS(type, name, args, ...) type name args;
#define timezone slicc_timezone
#define daylight slicc_daylight
#define tzname slicc_tzname
static long slicc_timezone;
static int slicc_daylight;
static char *slicc_tzname[2];
