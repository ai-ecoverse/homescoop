#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

static void answer(const char *name, int result, int error) {
  printf("%s: %d %s\n", name, result, result ? strerror(error) : "-");
}

static void signal_child(const char *name, pid_t pid, int sig) {
  int result = kill(pid, sig);
  answer(name, result, errno);
}

static void *from_thread(void *pid) {
  signal_child("ended child, TERM in a thread", *(pid_t *)pid, SIGTERM);
  return NULL;
}

static int ended(pid_t pid) {
  char path[64], line[512];
  snprintf(path, sizeof path, "/proc/%d/stat", (int)pid);
  for (int i = 0; i < 1200; i++) {
    FILE *f = fopen(path, "r");
    size_t n = f ? fread(line, 1, sizeof line - 1, f) : 0;
    if (f) fclose(f);
    line[n] = 0;
    char *state = strrchr(line, ')');
    if (state && state[1] == ' ' && state[2] == 'Z') return 1;
    usleep(50000);
  }
  return 0;
}

int main(void) {
  char *argv[] = {"bash", "-c", "exit 7", NULL};
  pid_t pid;
  int status = 0;
  pthread_t thread;
  if (posix_spawnp(&pid, "bash", NULL, NULL, argv, environ) || !ended(pid)) {
    puts("the child did not start or end");
    return 1;
  }
  signal_child("ended child, 0", pid, 0);
  signal_child("ended child, TERM", pid, SIGTERM);
  signal_child("ended child, KILL", pid, SIGKILL);
  pthread_create(&thread, NULL, from_thread, &pid);
  pthread_join(thread, NULL);
  int got = waitpid(pid, &status, 0) == pid;
  printf("waitpid: %s %d\n", got ? "the child" : "?", WEXITSTATUS(status));
  signal_child("waited for, 0", pid, 0);
  return 0;
}
