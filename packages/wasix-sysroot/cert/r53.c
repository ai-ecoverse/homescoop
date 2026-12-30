#include <errno.h>
#include <limits.h>
#include <pthread.h>
#include <semaphore.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __wasi__
#include <wasi/libc.h>
#else
#include <linux/futex.h>
#include <sys/syscall.h>
#endif

static sem_t sem;
static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER, other = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cond = PTHREAD_COND_INITIALIZER;
static pthread_rwlock_t rwlock = PTHREAD_RWLOCK_INITIALIZER;
static pthread_t waiting;
static volatile sig_atomic_t ran;
static volatile int let_go, seen, ready, holding;
static int sent;

static void handler(int sig) { (void)sig; ran++; }

static void ms(int n) {
  struct timespec t = {n / 1000, n % 1000 * 1000000L};
  while (nanosleep(&t, &t) && errno == EINTR);
}

static struct timespec in(int n) {
  struct timespec t;
  clock_gettime(CLOCK_REALTIME, &t);
  t.tv_nsec += n % 1000 * 1000000L;
  t.tv_sec += n / 1000 + t.tv_nsec / 1000000000L;
  t.tv_nsec %= 1000000000L;
  return t;
}

static void install(int sig, int flags) {
  struct sigaction sa = {.sa_handler = handler, .sa_flags = flags};
  sigaction(sig, &sa, NULL);
}

enum { POST = 1, UNLOCK, SIGNAL, END, WRITE };

static void *helper(void *arg) {
  int what = (int)(intptr_t)arg;
  if (what == UNLOCK) pthread_mutex_lock(&mutex);
  if (what == WRITE) pthread_rwlock_wrlock(&rwlock);
  holding = 1;
  while (!ready) ms(1);
  ms(400);
  pthread_kill(waiting, sent);
  ms(200);
  seen = ran;
  let_go = 1;
  if (what == POST) sem_post(&sem);
  if (what == UNLOCK) pthread_mutex_unlock(&mutex);
  if (what == WRITE) pthread_rwlock_unlock(&rwlock);
  if (what == SIGNAL) {
    pthread_mutex_lock(&other);
    pthread_cond_signal(&cond);
    pthread_mutex_unlock(&other);
  }
  return (void *)42;
}

static void report(const char *what, int r) {
  printf("%s: %s %s, handler ran %d\n", what, r ? strerror(r) : "0", let_go ? "after the other thread" : "before the other thread", (int)ran);
}

static pthread_t start(int what, int sig, int flags) {
  pthread_t t;
  install(sig, flags);
  sem_init(&sem, 0, 0);
  sent = sig;
  waiting = pthread_self();
  ran = let_go = seen = ready = holding = 0;
  if (pthread_create(&t, NULL, helper, (void *)(intptr_t)what)) exit(3);
  while (!holding) ms(1);
  ready = 1;
  return t;
}

static void waits(const char *who, int flags, const char *flag) {
  char what[96];
  for (int timed = 0; timed < 2; timed++) {
    pthread_t t = start(POST, SIGUSR1, flags);
    struct timespec at = in(20000);
    int r = (timed ? sem_timedwait(&sem, &at) : sem_wait(&sem)) ? errno : 0;
    snprintf(what, sizeof what, "%s%s%s", timed ? "sem_timedwait" : "sem_wait", flag, who);
    report(what, r);
    pthread_join(t, NULL);
  }
}

static void *in_thread(void *arg) {
  waits(arg, 0, "");
  waits(arg, SA_RESTART, ", SA_RESTART");
  return NULL;
}

static void semaphores(void) {
  in_thread("");
  pthread_t t;
  if (pthread_create(&t, NULL, in_thread, ", second thread")) exit(3);
  pthread_join(t, NULL);
  install(SIGUSR2, 0);
  waits("", SA_RESTART, ", SA_RESTART, another handler without it");
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, SIGUSR1);
  pthread_sigmask(SIG_BLOCK, &set, NULL);
  waits("", 0, ", blocked");
  pthread_sigmask(SIG_UNBLOCK, &set, NULL);
}

static void others(void) {
  pthread_t t = start(UNLOCK, SIGUSR1, 0);
  report("pthread_mutex_lock", pthread_mutex_lock(&mutex));
  pthread_mutex_unlock(&mutex);
  pthread_join(t, NULL);
  t = start(UNLOCK, SIGUSR1, 0);
  struct timespec at = in(20000);
  report("pthread_mutex_timedlock", pthread_mutex_timedlock(&mutex, &at));
  pthread_mutex_unlock(&mutex);
  pthread_join(t, NULL);
  t = start(WRITE, SIGUSR1, 0);
  report("pthread_rwlock_rdlock", pthread_rwlock_rdlock(&rwlock));
  pthread_rwlock_unlock(&rwlock);
  pthread_join(t, NULL);
  t = start(WRITE, SIGUSR1, 0);
  report("pthread_rwlock_wrlock", pthread_rwlock_wrlock(&rwlock));
  pthread_rwlock_unlock(&rwlock);
  pthread_join(t, NULL);
  pthread_mutex_lock(&other);
  t = start(SIGNAL, SIGUSR1, 0);
  int r = pthread_cond_wait(&cond, &other);
  pthread_mutex_unlock(&other);
  report("pthread_cond_wait", r);
  pthread_join(t, NULL);
  pthread_mutex_lock(&other);
  t = start(END, SIGUSR1, 0);
  at = in(1200);
  r = pthread_cond_timedwait(&cond, &other, &at);
  pthread_mutex_unlock(&other);
  report("pthread_cond_timedwait", r);
  pthread_join(t, NULL);
  t = start(END, SIGUSR1, 0);
  void *result = NULL;
  r = pthread_join(t, &result);
  report("pthread_join", r);
  printf("its result: %ld, handler ran before the end: %d\n", (long)(intptr_t)result, seen);
}

static int futex(int *at, int value, long ns) {
#ifdef __wasi__
  return -__wasilibc_futex_wait_wasix(at, 0, value, ns);
#else
  struct timespec t = {ns / 1000000000L, ns % 1000000000L};
  return syscall(SYS_futex, at, FUTEX_WAIT | FUTEX_PRIVATE_FLAG, value, &t, NULL, 0) ? errno : 0;
#endif
}

static void zero(void) {
  int value = 7;
  struct sigaction dfl = {.sa_handler = SIG_DFL};
  sigaction(SIGALRM, &dfl, NULL);
  alarm(10);
  printf("wait of 1 ns: %s\n", strerror(futex(&value, 7, 1)));
  printf("wait of 0 ns, other value: %s\n", strerror(futex(&value, 8, 0)));
  printf("wait of 0 ns: %s\n", strerror(futex(&value, 7, 0)));
  int right = 0;
  sem_init(&sem, 0, 0);
  for (int i = 0; i < 2000; i++) {
    struct timespec at = in(0);
    if (sem_timedwait(&sem, &at) && errno == ETIMEDOUT) right++;
  }
  printf("sem_timedwait until now: %d of 2000 time out\n", right);
  right = 0;
  pthread_mutex_lock(&other);
  for (int i = 0; i < 2000; i++) {
    struct timespec at = in(0);
    if (pthread_cond_timedwait(&cond, &other, &at) == ETIMEDOUT) right++;
  }
  pthread_mutex_unlock(&other);
  printf("pthread_cond_timedwait until now: %d of 2000 time out\n", right);
  alarm(0);
}

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  if (argc > 1 && !strcmp(argv[1], "sem")) semaphores();
  if (argc > 1 && !strcmp(argv[1], "others")) others();
  if (argc > 1 && !strcmp(argv[1], "zero")) zero();
  puts("r53 done");
  return 0;
}
