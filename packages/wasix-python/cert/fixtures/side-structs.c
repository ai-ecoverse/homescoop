#include <string.h>

#define BY_VALUE(S) \
  int take_##S(int x, S s, int y, unsigned char *out) { memcpy(out, &s, sizeof s); return x * 1000 + y; } \
  S give_##S(int seed) { S s; for (unsigned i = 0; i < sizeof s; i++) ((unsigned char *)&s)[i] = seed + i; return s; } \
  S echo_##S(S s) { return s; } \
  int callback_##S(int (*cb)(int, S, int), S *p) { return cb(7, *p, 9); }

#define ONLY(T, N) typedef struct { T a[N]; } T##N; BY_VALUE(T##N)
#define MORE(T, N) ONLY(T, N) \
  typedef struct { T##N s; } in_##T##N; BY_VALUE(in_##T##N) \
  typedef struct { T a[N]; T b; } two_##T##N; BY_VALUE(two_##T##N)

ONLY(char, 1) MORE(char, 4) MORE(char, 8) ONLY(char, 12) ONLY(char, 15) MORE(char, 16)
MORE(char, 17) ONLY(char, 20) MORE(char, 24) MORE(char, 64)
MORE(int, 1) MORE(int, 2) ONLY(int, 3) MORE(int, 4) ONLY(int, 5) MORE(int, 6) MORE(int, 16)
MORE(double, 1) MORE(double, 2) MORE(double, 3) MORE(double, 8)

typedef struct { int a; } one_int; BY_VALUE(one_int)
typedef struct { int a, b; } pair; BY_VALUE(pair)
typedef struct { int a[4], b[4]; } two_arrays; BY_VALUE(two_arrays)
typedef struct { _Alignas(16) int a; } aligned_int; BY_VALUE(aligned_int)
typedef struct { _Alignas(16) double a; } aligned_double; BY_VALUE(aligned_double)
typedef union { int a; } union_int; BY_VALUE(union_int)
typedef union { double a; } union_double; BY_VALUE(union_double)
typedef union { char a[17]; } union_char17; BY_VALUE(union_char17)
typedef union { int a; char b[4]; } union_two; BY_VALUE(union_two)
typedef union { int a; char b[20]; } union_big; BY_VALUE(union_big)
typedef struct { union_int s; } in_union_int; BY_VALUE(in_union_int)
