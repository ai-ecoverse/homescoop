#include <errno.h>
#include <stdint.h>

#define TRIES 10

struct option_timestamp {
  uint8_t some;
  uint64_t ns;
};

__attribute__((import_module("wasix_32v1"), import_name("futex_wait")))
int32_t kernel_futex_wait(volatile void *addr, int32_t expected, const struct option_timestamp *timeout, uint8_t *woken);

int __wasilibc_futex_wait_atomic_wait(volatile void *addr, int val, int64_t max_wait_ns);

int __wasilibc_futex_wait_maybe_busy(volatile void *addr, int val, int64_t max_wait_ns) {
  if (__c11_atomic_load((volatile _Atomic int *)addr, __ATOMIC_SEQ_CST) != val)
    return -EWOULDBLOCK;
  if (max_wait_ns == 0)
    return -ETIMEDOUT;
  struct option_timestamp timeout = { max_wait_ns > 0, max_wait_ns > 0 ? (uint64_t)max_wait_ns : 0 };
  for (int tries = 0; tries < TRIES; tries++) {
    uint8_t woken = 0;
    if (kernel_futex_wait(addr, val, &timeout, &woken) == 0)
      return woken ? 0 : -ETIMEDOUT;
    __builtin_wasm_memory_grow(0, 0);
  }
  return __wasilibc_futex_wait_atomic_wait(addr, val, max_wait_ns);
}
