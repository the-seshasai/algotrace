/* AlgoTrace C runtime interface: included (via -include) before a C solution is compiled.
 * The hooks are implemented in C++ (algotrace.hpp, ALGOTRACE_IMPL, linked as algotrace_rt.o)
 * so C and C++ share one serializer and the same Trace contract.
 * Variables are registered as (name, kind, address): the runtime reads them LIVE when it
 * records a step, like the C++ tracer's by-reference lambdas. */
#ifndef ALGOTRACE_C_H
#define ALGOTRACE_C_H
#include <ctype.h>
#include <limits.h>
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* LeetCode's C helper types. */
struct ListNode {
  int val;
  struct ListNode* next;
};
struct TreeNode {
  int val;
  struct TreeNode* left;
  struct TreeNode* right;
};

#include "algotrace_kinds.h"

struct __at_frame {
  void* impl;
};
typedef void (*__at_expand_fn)(const void*);

void __at_c_enter(struct __at_frame* f, const char* name, int line);
void __at_c_call(struct __at_frame* f);
int __at_c_L(struct __at_frame* f, int line);
void __at_c_snap_begin(struct __at_frame* f);
void __at_c_var(struct __at_frame* f, const char* name, int kind, int elem, const void* addr, const void* size, const void* cols,
                long count, long count2, __at_expand_fn expand, const char* tname);
void __at_c_snap_end(struct __at_frame* f);
void __at_c_ret(struct __at_frame* f, int kind, int elem, const void* addr, const void* size, const void* cols, __at_expand_fn expand, const char* tname);
void __at_c_leave(struct __at_frame* f);
void __at_c_field(const char* name, int kind, int elem, const void* addr, const void* size, const void* cols, long count, long count2,
                  __at_expand_fn expand, const char* tname);

/* Scalar kind of an expression's type, chosen at compile time. */
#define __AT_K(x) _Generic((x), \
  _Bool: AT_BOOL, char: AT_CHAR, signed char: AT_SCHAR, unsigned char: AT_UCHAR, short: AT_SHORT, unsigned short: AT_USHORT, \
  int: AT_INT, unsigned int: AT_UINT, long: AT_LONG, unsigned long: AT_ULONG, long long: AT_LLONG, unsigned long long: AT_ULLONG, \
  float: AT_FLOAT, double: AT_DOUBLE, long double: AT_LDOUBLE, char*: AT_STR, const char*: AT_STR, \
  struct ListNode*: AT_LIST, struct TreeNode*: AT_TREE, default: AT_UNKNOWN)

/* Hook building blocks (the instrumenter emits these; they never span lines). */
#define __AT_FN(name, line) struct __at_frame __atf; __at_c_enter(&__atf, name, line)
#define __AT_V(name, x) __at_c_var(&__atf, name, __AT_K(x), 0, &(x), 0, 0, 0, 0, 0, 0)
#define __AT_PTRV(name, x) __at_c_var(&__atf, name, AT_PTR, 0, &(x), 0, 0, 0, 0, 0, 0)
#define __AT_A(name, a) __at_c_var(&__atf, name, AT_ARR, __AT_K((a)[0]), (a), 0, 0, (long)(sizeof(a) / sizeof((a)[0])), 0, 0, 0)
#define __AT_A2(name, a) __at_c_var(&__atf, name, AT_ARR2, __AT_K((a)[0][0]), (a), 0, 0, (long)(sizeof(a) / sizeof((a)[0])), \
                                    (long)(sizeof((a)[0]) / sizeof((a)[0][0])), 0, 0)
#define __AT_P(name, p, sizeptr) __at_c_var(&__atf, name, AT_PARR, __AT_K((p)[0]), &(p), (sizeptr), 0, 0, 0, 0, 0)
#define __AT_P2(name, p, sizeptr, colsptr) __at_c_var(&__atf, name, AT_PARR2, __AT_K((p)[0][0]), &(p), (sizeptr), (colsptr), 0, 0, 0, 0)
#define __AT_SP(name, p, fn, tn) __at_c_var(&__atf, name, AT_SPTR, 0, &(p), 0, 0, 0, 0, fn, tn)
#define __AT_SV(name, s, fn, tn) __at_c_var(&__atf, name, AT_SVAL, 0, &(s), 0, 0, 0, 0, fn, tn)
#define __AT_SPP(name, p, sizeptr, fn, tn) __at_c_var(&__atf, name, AT_PARR, AT_SPTR, &(p), (sizeptr), 0, 0, 0, fn, tn)

#endif
