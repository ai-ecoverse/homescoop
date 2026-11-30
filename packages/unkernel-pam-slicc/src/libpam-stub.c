/* Link-time stand-in for libpam.so.0: gives pam_slicc.so its DT_NEEDED. */
int pam_get_item(const void *pamh, int type, const void **item) {
  (void)pamh;
  (void)type;
  (void)item;
  return 1;
}
