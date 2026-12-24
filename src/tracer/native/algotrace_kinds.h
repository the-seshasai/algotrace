/* Kind codes shared by the C hooks (algotrace_c.h) and the C++ runtime (algotrace.hpp). */
#ifndef ALGOTRACE_KINDS_H
#define ALGOTRACE_KINDS_H
enum {
  AT_UNKNOWN = 0, AT_BOOL, AT_CHAR, AT_SCHAR, AT_UCHAR, AT_SHORT, AT_USHORT, AT_INT, AT_UINT, AT_LONG, AT_ULONG,
  AT_LLONG, AT_ULLONG, AT_FLOAT, AT_DOUBLE, AT_LDOUBLE, AT_STR, AT_LIST, AT_TREE,
  AT_PTR = 40,   /* a pointer we can't size: shown as its address */
  AT_ARR,        /* array storage at addr, `count` elements of kind `elem` */
  AT_ARR2,       /* 2-D array storage: count rows of count2 elements */
  AT_PARR,       /* pointer variable at addr; length *size */
  AT_PARR2,      /* pointer-to-pointer variable; rows *size; row i has (*cols)[i] elements */
  AT_SPTR,       /* pointer to a user struct (expand writes its fields) */
  AT_SVAL        /* a user struct value */
};
#endif
