#include <emscripten.h>
#include <signal.h>

EM_JS(int, slicc_sigaction_js, (int sig), {
  if (Module.sliccKernel && Module.sliccKernel.sigaction) return Module.sliccKernel.sigaction(sig);
  return -52;
});

int __real___sigaction(int sig, const struct sigaction *restrict sa, struct sigaction *restrict old);

int __wrap___sigaction(int sig, const struct sigaction *restrict sa, struct sigaction *restrict old) {
  int r = __real___sigaction(sig, sa, old);
  if (r == 0 && sa) slicc_sigaction_js(sig);
  return r;
}

int __wrap_sigaction(int sig, const struct sigaction *restrict sa, struct sigaction *restrict old) {
  return __wrap___sigaction(sig, sa, old);
}
