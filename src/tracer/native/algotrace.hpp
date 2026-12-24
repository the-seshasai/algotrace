// AlgoTrace C++ runtime: hooks called by the instrumented solution, a template serializer that
// writes the Trace contract (version 3), and helpers to build LeetCode inputs.
// The tracer ONLY records (see CLAUDE.md). Output: one JSON object per line on fd 3
// ("trace channel"); the host (native/engine.ts) assembles the Trace and attaches stdout.
// Same limits as harness.py.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <functional>
#include <iostream>
#include <list>
#include <map>
#include <optional>
#include <queue>
#include <set>
#include <stack>
#include <string>
#include <string_view>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>
#include <unistd.h>
#include "algotrace_kinds.h"

// LeetCode's helper types (C++ solutions use them without defining them).
struct ListNode {
  int val;
  ListNode* next;
  ListNode() : val(0), next(nullptr) {}
  ListNode(int x) : val(x), next(nullptr) {}
  ListNode(int x, ListNode* next) : val(x), next(next) {}
};
struct TreeNode {
  int val;
  TreeNode* left;
  TreeNode* right;
  TreeNode() : val(0), left(nullptr), right(nullptr) {}
  TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
  TreeNode(int x, TreeNode* left, TreeNode* right) : val(x), left(left), right(right) {}
};

extern "C" {
typedef void (*__at_expand_fn)(const void*);
struct __at_frame {
  void* impl;
};
}

namespace __at {

/** A variable registered by a C solution: read live through its address (algotrace_c.h). */
struct CVar {
  const char* name;
  int kind;
  int elem;
  const void* addr;
  const void* size;
  const void* cols;
  long count;
  long count2;
  __at_expand_fn expand;
  const char* tname;
};
struct CVal {
  const CVar* d;
};

constexpr size_t MAX_ITEMS = 200;      // containers larger than this are recorded as "truncated"
constexpr size_t MAX_HEAP_OBJS = 1000; // per-step cap on heap objects snapshotted
constexpr size_t MAX_STR = 1000;       // long strings are cut to this many characters
constexpr long LOOP_HOT_LINE = 1000;
constexpr long LOOP_REPEAT_MIN = 100;
constexpr size_t LOOP_MAX_STATES = 10000;
constexpr long LOOP_CONFIRMED = 1000;
constexpr size_t CALL_KEY_ARG_LEN = 60;
constexpr int TRACE_FD = 3;
constexpr int MAX_LINE = 100000;

// ---------------------------------------------------------------------------- output
void out(const std::string& s);

void json_str(std::string& o, std::string_view s, size_t cap = MAX_STR);

template <class T> std::string type_name() {
  // clang: "std::string __at::type_name() [T = ...]"
  std::string_view f = __PRETTY_FUNCTION__;
  auto a = f.find("T = ");
  if (a == std::string_view::npos) return "object";
  auto b = f.find_first_of(";]", a);
  std::string n(f.substr(a + 4, b - a - 4));
  for (auto pre : {"std::__1::", "std::"}) {
    for (size_t p; (p = n.find(pre)) != std::string::npos;) n.erase(p, std::strlen(pre));
  }
  return n;
}

// ---------------------------------------------------------------------------- traits
template <class T, class = void> struct is_iterable : std::false_type {};
template <class T> struct is_iterable<T, std::void_t<decltype(std::begin(std::declval<const T&>())), decltype(std::end(std::declval<const T&>()))>> : std::true_type {};
template <class T> struct is_pair : std::false_type {};
template <class A, class B> struct is_pair<std::pair<A, B>> : std::true_type {};
template <class T> struct is_tuple : std::false_type {};
template <class... A> struct is_tuple<std::tuple<A...>> : std::true_type {};
template <class T> struct is_optional : std::false_type {};
template <class A> struct is_optional<std::optional<A>> : std::true_type {};
template <class T, class = void> struct is_map : std::false_type {};
template <class T> struct is_map<T, std::void_t<typename T::key_type, typename T::mapped_type>> : std::true_type {};
template <class T, class = void> struct is_set : std::false_type {};
template <class T> struct is_set<T, std::void_t<typename T::key_type, typename T::key_compare>> : std::bool_constant<!is_map<T>::value> {};
template <class K, class H, class E, class A> struct is_set<std::unordered_set<K, H, E, A>, void> : std::true_type {};
template <class K, class H, class E, class A> struct is_set<std::unordered_multiset<K, H, E, A>, void> : std::true_type {};
template <class T> struct is_adaptor : std::false_type {};
template <class T, class C> struct is_adaptor<std::stack<T, C>> : std::true_type {};
template <class T, class C> struct is_adaptor<std::queue<T, C>> : std::true_type {};
template <class T, class C, class P> struct is_adaptor<std::priority_queue<T, C, P>> : std::true_type {};
template <class T> struct is_deque : std::false_type {};
template <class T, class A> struct is_deque<std::deque<T, A>> : std::true_type {};

struct Enc;
std::string Frame_short(const std::string& s);
// User structs get `void __at_expand(__at::Enc&, const S&)` generated by the instrumenter (found by ADL).
template <class T, class = void> struct has_expand : std::false_type {};
template <class T> struct has_expand<T, std::void_t<decltype(__at_expand(std::declval<Enc&>(), std::declval<const T&>()))>> : std::true_type {};

template <class T> constexpr bool is_char_v = std::is_same_v<T, char> || std::is_same_v<T, signed char> || std::is_same_v<T, unsigned char>;

// Things whose identity matters (drawn as heap objects).
template <class T> constexpr bool is_object_v =
    (is_iterable<T>::value && !std::is_convertible_v<const T&, std::string_view>) || is_adaptor<T>::value || is_pair<T>::value || is_tuple<T>::value ||
    std::is_same_v<T, ListNode> || std::is_same_v<T, TreeNode> || has_expand<T>::value;

// ---------------------------------------------------------------------------- encoder
// Encodes values into Values ({"t":..,"v":..} or {"ref":..}) and collects heap objects.
struct Enc {
  std::string& o;
  std::unordered_map<const void*, std::string> ids;  // address -> ref id
  std::vector<std::pair<std::string, std::function<void(Enc&)>>> pending;
  std::string heap;  // `"id":{...},` entries
  size_t objs = 0;
  bool state_mode = false;  // loop fingerprints: containers by address/len only
  bool key_mode = false;    // call keys: short containers by contents (like Python's repr)
  std::string prefix;       // keeps ids of separately encoded results (design ops) apart
  explicit Enc(std::string& out) : o(out) {}

  // ---- primitives
  void none();
  void prim_int(long long v);
  void prim_uint(unsigned long long v);
  void prim_float(double v);
  void prim_bool(bool v);
  void prim_str(std::string_view s);

  // ---- references
  template <class T> std::string ref_for(const T& x) {
    const void* a = static_cast<const void*>(std::addressof(x));
    auto it = ids.find(a);
    if (it != ids.end()) return it->second;
    char b[24];
    std::snprintf(b, sizeof b, "%lx", static_cast<unsigned long>(reinterpret_cast<uintptr_t>(a)));
    std::string id = prefix + std::string(b) + ":" + type_tag<T>();
    ids.emplace(a, id);
    pending.emplace_back(id, [&x](Enc& e) { e.expand(x); });
    return id;
  }
  template <class T> static std::string type_tag() {
    if constexpr (std::is_same_v<T, ListNode>) return "L";
    else if constexpr (std::is_same_v<T, TreeNode>) return "T";
    else return std::to_string(sizeof(T));
  }
  template <class T> void ref(const T& x) {
    if (key_mode) {
      if constexpr ((is_iterable<T>::value && !is_map<T>::value) || std::is_array_v<T>) {
        size_t n = static_cast<size_t>(std::distance(std::begin(x), std::end(x)));
        if (n <= 20) {
          std::string s = "[";
          bool first = true;
          for (auto& e : x) {
            if (!first) s += ", ";
            first = false;
            std::string one;
            Enc sub(one);
            sub.key_mode = sub.state_mode = true;
            sub.v(e);
            s += Frame_short(one);
          }
          s += "]";
          if (s.size() <= CALL_KEY_ARG_LEN) {
            o += s;
            return;
          }
        }
      }
    }
    if (state_mode) {
      // Cheap fingerprint for loop-state hashing.
      o += type_name<T>();
      char b[24];
      std::snprintf(b, sizeof b, "#%lx", static_cast<unsigned long>(reinterpret_cast<uintptr_t>(std::addressof(x))));
      o += b;
      if constexpr (is_iterable<T>::value || is_adaptor<T>::value) o += "/" + std::to_string(x.size());
      return;
    }
    o += R"({"ref":")" + ref_for(x) + "\"}";
  }

  // ---- any value
  void cval(const CVar& d);                           // a C variable
  void celem(int kind, const void* at, const CVar& d);  // one element of a C array
  void cref(const CVar& d);
  template <class T> void v(const T& x) {
    using U = std::remove_cv_t<std::remove_reference_t<T>>;
    if constexpr (std::is_same_v<U, CVal>) cval(*x.d);
    else if constexpr (std::is_same_v<U, bool>) prim_bool(x);
    else if constexpr (is_char_v<U>) prim_str(std::string(1, static_cast<char>(x)));
    else if constexpr (std::is_enum_v<U>) prim_int(static_cast<long long>(x));
    else if constexpr (std::is_integral_v<U> && std::is_signed_v<U>) prim_int(x);
    else if constexpr (std::is_integral_v<U>) prim_uint(x);
    else if constexpr (std::is_floating_point_v<U>) prim_float(static_cast<double>(x));
    else if constexpr (std::is_convertible_v<const U&, std::string_view> && !std::is_pointer_v<U>) prim_str(std::string_view(x));
    else if constexpr (std::is_same_v<U, std::nullptr_t>) none();
    else if constexpr (std::is_pointer_v<U>) {
      using P = std::remove_cv_t<std::remove_pointer_t<U>>;
      if (x == nullptr) none();
      else if constexpr (is_char_v<P>) prim_str(std::string_view(x));
      else if constexpr (std::is_same_v<P, ListNode> || std::is_same_v<P, TreeNode> || has_expand<P>::value || is_object_v<P>) ref(*x);
      else {
        char b[24];
        std::snprintf(b, sizeof b, "0x%lx", static_cast<unsigned long>(reinterpret_cast<uintptr_t>(x)));
        prim_str(b);
      }
    } else if constexpr (is_optional<U>::value) {
      if (x) v(*x);
      else none();
    } else if constexpr (std::is_array_v<U> || is_object_v<U>) ref(x);
    else prim_str("<" + type_name<U>() + ">");
  }

  // ---- heap objects
  template <class It> void items(It b, It e, size_t n) {
    o += R"("items":[)";
    bool first = true;
    for (; b != e; ++b) {
      if (!first) o += ',';
      first = false;
      v(*b);
    }
    o += ']';
    (void)n;
  }
  template <class T> void expand(const T& x) {
    using U = std::remove_cv_t<T>;
    if constexpr (std::is_array_v<U>) {
      constexpr size_t n = std::extent_v<U>;
      if (n > MAX_ITEMS) return trunc(n);
      o += R"({"t":"list",)";
      items(std::begin(x), std::end(x), n);
      o += '}';
    } else if constexpr (std::is_same_v<U, ListNode>) {
      o += R"({"t":"ListNode","fields":{"val":)";
      v(x.val);
      o += R"(,"next":)";
      v(x.next);
      o += "}}";
    } else if constexpr (std::is_same_v<U, TreeNode>) {
      o += R"({"t":"TreeNode","fields":{"val":)";
      v(x.val);
      o += R"(,"left":)";
      v(x.left);
      o += R"(,"right":)";
      v(x.right);
      o += "}}";
    } else if constexpr (has_expand<U>::value) {
      o += R"({"t":)";
      json_str(o, type_name<U>());
      o += R"(,"fields":{)";
      field_first = true;
      __at_expand(*this, x);
      o += "}}";
    } else if constexpr (is_pair<U>::value) {
      o += R"({"t":"tuple","items":[)";
      v(x.first);
      o += ',';
      v(x.second);
      o += "]}";
    } else if constexpr (is_tuple<U>::value) {
      o += R"({"t":"tuple","items":[)";
      bool first = true;
      std::apply([&](const auto&... e) { ((o += first ? "" : ",", first = false, v(e)), ...); }, x);
      o += "]}";
    } else if constexpr (is_adaptor<U>::value) {
      if (x.size() > MAX_ITEMS) return trunc(x.size());
      // Copy and drain: stack bottom->top, queue front->back, priority_queue in pop order.
      U c = x;
      std::vector<std::decay_t<decltype(adaptor_top(c))>> tmp;
      while (!c.empty()) {
        tmp.push_back(adaptor_top(c));
        c.pop();
      }
      if constexpr (is_stack<U>()) std::reverse(tmp.begin(), tmp.end());
      // Values are copies, so they can't be refs: encode inline as primitives where possible.
      o += is_queue<U>() ? R"({"t":"deque",)" : R"({"t":"list",)";
      o += R"("items":[)";
      bool first = true;
      for (auto& e : tmp) {
        if (!first) o += ',';
        first = false;
        inline_value(e);
      }
      o += "]}";
    } else if constexpr (is_map<U>::value) {
      if (x.size() > MAX_ITEMS) return trunc(x.size());
      o += R"({"t":"dict","entries":[)";
      bool first = true;
      for (auto& kv : x) {
        if (!first) o += ',';
        first = false;
        o += '[';
        v(kv.first);
        o += ',';
        v(kv.second);
        o += ']';
      }
      o += "]}";
    } else if constexpr (is_iterable<U>::value) {
      size_t n = static_cast<size_t>(std::distance(std::begin(x), std::end(x)));
      if (n > MAX_ITEMS) return trunc(n);
      o += is_set<U>::value ? R"({"t":"set",)" : is_deque<U>::value ? R"({"t":"deque",)" : R"({"t":"list",)";
      items(std::begin(x), std::end(x), n);
      o += '}';
    } else {
      o += R"({"t":)";
      json_str(o, type_name<U>());
      o += R"(,"fields":{}})";
    }
  }
  template <class C> static auto adaptor_top(C& c) -> decltype(auto) {
    if constexpr (is_queue<C>()) return c.front();
    else return c.top();
  }
  template <class C> static constexpr bool is_stack() { return is_stack_t<C>::value; }
  template <class C> static constexpr bool is_queue() { return is_queue_t<C>::value; }
  template <class C> struct is_stack_t : std::false_type {};
  template <class T, class Cn> struct is_stack_t<std::stack<T, Cn>> : std::true_type {};
  template <class C> struct is_queue_t : std::false_type {};
  template <class T, class Cn> struct is_queue_t<std::queue<T, Cn>> : std::true_type {};

  /** A copied value (no stable address): primitives as-is, anything else as a short description. */
  template <class T> void inline_value(const T& x) {
    if constexpr (is_object_v<T> && !std::is_pointer_v<T>) {
      if constexpr (is_pair<T>::value) {
        std::string s;
        Enc sub(s);
        sub.state_mode = true;
        prim_str("(" + inline_text(x.first) + ", " + inline_text(x.second) + ")");
      } else prim_str("<" + type_name<T>() + ">");
    } else v(x);
  }
  template <class T> std::string inline_text(const T& x) {
    std::string s;
    Enc sub(s);
    sub.state_mode = true;
    sub.v(x);
    return s;
  }

  bool field_first = true;
  template <class T> void f(const char* name, const T& x) {
    if constexpr (std::is_function_v<std::remove_pointer_t<T>> || std::is_member_function_pointer_v<T>) return;
    else {
      if (!field_first) o += ',';
      field_first = false;
      json_str(o, name);
      o += ':';
      v(x);
    }
  }

  void trunc(size_t n);

  /** Expand everything referenced so far into `heap`. */
  void finish();
};

// ---------------------------------------------------------------------------- frames & hooks
using Snap = std::function<void(Enc&)>;  // writes `"name":Value,...` via e.var()

struct State {
  long long rb = 50000, cb = 5000000;
  long long steps = 0, total = 0;
  std::vector<long long> line_counts = std::vector<long long>(MAX_LINE + 1, 0);
  std::map<std::string, long long> call_counts;
  std::unordered_map<int, std::unordered_map<std::string, long long>> loop_states;
  std::unordered_set<int> loop_full;
  int next_fid = 1;
  bool stopped = false;
};
State& st();

struct Frame;
std::vector<Frame*>& stack();

/** Collects one frame's locals as `"name":Value` pairs. */
struct Vars {
  Enc& e;
  bool first = true;
  bool state = false;  // loop-state fingerprint: `name=value;...` instead of JSON
  template <class T> void operator()(const char* name, const T& x);
};

void record(const char* event, Frame& f, const std::function<void(Enc&)>* ret = nullptr);
[[noreturn]] void stop_now();

struct Frame {
  const char* func;
  int line;
  int fid;
  std::function<void(Vars&)> snap;
  bool returned = false;
  bool hash = false;
  template <class S> Frame(const char* name, int ln, S&& params) : func(name), line(ln), fid(st().next_fid++), snap(std::forward<S>(params)) {
    stack().push_back(this);
    count_call();
    if (st().steps < st().rb) record("call", *this);
  }
  Frame(const Frame&) = delete;
  ~Frame();
  /** Call key "func(arg1, arg2)" from the parameter snapshot, like harness.py's call_counts. */
  void count_call();
  void collect_params(std::vector<std::string>& parts);
  static std::string short_repr(const std::string& s);
  template <class S> bool set(S&& s) {
    snap = std::forward<S>(s);
    if (hash) {
      hash = false;
      loop_state();
    }
    if (st().steps < st().rb) record("line", *this);
    return true;
  }
  void loop_state();
  template <class T> T ret(T value) {
    if (!st().stopped && st().steps < st().rb) {
      std::function<void(Enc&)> rv = [&value](Enc& e) { e.v(value); };
      record("return", *this, &rv);
    }
    returned = true;
    return value;
  }
  /** End of a function body: point at the closing line, read only parameters from now on. */
  template <class S> void at_end(int ln, S&& s) {
    line = ln;
    snap = std::forward<S>(s);
  }
  void ret_void();
  /** C solutions: record the current line (the C hooks already registered the variables). */
  void touch();
  void ret_cvar(const CVar& d);
};


template <class T> void Vars::operator()(const char* name, const T& x) {
  if (state) {
    std::string one;
    Enc sub(one);
    sub.state_mode = true;
    sub.v(x);
    if (!first) e.o += ';';
    first = false;
    e.o += name;
    e.o += '=';
    e.o += Frame::short_repr(one);
    return;
  }
  if (!first) e.o += ',';
  first = false;
  json_str(e.o, name);
  e.o += ':';
  e.v(x);
}




void write_end(const char* status, const std::string& error);

/** Before a statement / in a loop test. Returns whether the caller should pass a snapshot. */
bool L(Frame& f, int line);

// ---------------------------------------------------------------------------- run lifecycle


void begin(long long rb, long long cb);

/** The method's return value (or design op #index's), with its heap. Ids are prefixed per op. */
template <class T> void result(const char* kind, const T& value, int index = -1) {
  std::string o = std::string(R"({"k":")") + kind + R"(","value":)";
  std::string body;
  Enc e(body);
  e.prefix = index < 0 ? "r." : "o" + std::to_string(index) + "r.";
  e.v(value);
  e.finish();
  o += body + R"(,"heap":{)" + e.heap + "}}\n";
  out(o);
}
void result_void(const char* kind);
/** Calls f() and reports its value as `kind` (none for void). */
template <class F> void call_report(const char* kind, int index, F&& f) {
  if constexpr (std::is_void_v<decltype(f())>) {
    f();
    result_void(kind);
  } else {
    auto r = f();
    result(kind, r, index);
  }
}
/** Design op #index starts: its name and arguments (encoded now, before the call can change them). */
template <class... A> void op_begin(const char* name, int index, const A&... args) {
  std::string o = R"({"k":"op","name":)";
  json_str(o, name);
  std::string body;
  Enc e(body);
  e.prefix = "o" + std::to_string(index) + "a.";
  bool first = true;
  ((body += first ? "" : ",", first = false, e.v(args)), ...);
  e.finish();
  o += R"(,"firstStep":)" + std::to_string(st().steps) + R"(,"args":[)" + body + R"(],"heap":{)" + e.heap + "}}\n";
  out(o);
}
void op_end();

// ---------------------------------------------------------------------------- inputs
ListNode* make_list(const std::vector<int>& v, int cycle_pos = -1);
TreeNode* make_tree(const std::vector<std::optional<int>>& v);

}  // namespace __at

// ---------------------------------------------------------------------------- implementation
// Non-template code is compiled ONCE at build time (algotrace_rt.cpp defines ALGOTRACE_IMPL)
// and linked into every solution: compiling it inline into each solution tripled compile time.
#ifdef ALGOTRACE_IMPL
namespace __at {
void out(const std::string& s) {
  const char* p = s.data();
  size_t n = s.size();
  while (n) {
    ssize_t w = ::write(TRACE_FD, p, n);
    if (w <= 0) return;
    p += w;
    n -= static_cast<size_t>(w);
  }
}

void json_str(std::string& o, std::string_view s, size_t cap) {
  bool cut = s.size() > cap;
  if (cut) s = s.substr(0, cap);
  o += '"';
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (c < 0x20) {
          char b[8];
          std::snprintf(b, sizeof b, "\\u%04x", c);
          o += b;
        } else o += static_cast<char>(c);
    }
  }
  if (cut) o += "\xe2\x80\xa6";  // …
  o += '"';
}

void Enc::none() { o += R"({"t":"none","v":null})"; }

void Enc::prim_int(long long v) { o += R"({"t":"int","v":)" + std::to_string(v) + "}"; }

void Enc::prim_uint(unsigned long long v) { o += R"({"t":"int","v":)" + std::to_string(v) + "}"; }

void Enc::prim_float(double v) {
    if (std::isnan(v)) o += R"({"t":"float","v":"nan"})";
    else if (std::isinf(v)) o += v > 0 ? R"({"t":"float","v":"inf"})" : R"({"t":"float","v":"-inf"})";
    else {
      char b[40];
      std::snprintf(b, sizeof b, "%.17g", v);
      std::string s = b;
      if (s.find_first_of(".eE") == std::string::npos) s += ".0";
      o += R"({"t":"float","v":)" + s + "}";
    }
  }

void Enc::prim_bool(bool v) { o += v ? R"({"t":"bool","v":true})" : R"({"t":"bool","v":false})"; }

void Enc::prim_str(std::string_view s) {
    o += R"({"t":"str","v":)";
    json_str(o, s);
    o += '}';
  }

void Enc::trunc(size_t n) { o += R"({"t":"truncated","size":)" + std::to_string(n) + "}"; }

void Enc::finish() {
    std::string saved;
    saved.swap(o);
    while (!pending.empty()) {
      auto [id, fn] = std::move(pending.back());
      pending.pop_back();
      heap += '"' + id + "\":";
      if (++objs > MAX_HEAP_OBJS) o = R"({"t":"truncated","size":0})";
      else fn(*this);
      heap += o;
      heap += ',';
      o.clear();
    }
    o.swap(saved);
    if (!heap.empty() && heap.back() == ',') heap.pop_back();
  }

State& st() {
  static State s;
  return s;
}

std::vector<Frame*>& stack() {
  static std::vector<Frame*> s;
  return s;
}

Frame::~Frame() {
    if (!returned && !st().stopped && st().steps < st().rb) record("return", *this);
    if (!stack().empty() && stack().back() == this) stack().pop_back();
  }

void Frame::count_call() {
    std::vector<std::string> parts;
    collect_params(parts);
    std::string key = std::string(func) + '(';
    for (size_t i = 0; i < parts.size(); i++) key += (i ? ", " : "") + parts[i];
    key += ')';
    st().call_counts[key]++;
  }

std::string Frame::short_repr(const std::string& s) {
    // Primitive Values come back as {"t":..,"v":X}; show X.
    auto p = s.find(R"("v":)");
    std::string r = p != std::string::npos && s.rfind(R"({"t":)", 0) == 0 ? s.substr(p + 4, s.size() - p - 5) : s;
    return r.size() <= CALL_KEY_ARG_LEN ? r : r.substr(0, CALL_KEY_ARG_LEN) + "\xe2\x80\xa6";
  }

void Frame::ret_void() {
    if (!st().stopped && st().steps < st().rb) record("return", *this);
    returned = true;
  }

std::string Frame_short(const std::string& s) { return Frame::short_repr(s); }

void Frame::collect_params(std::vector<std::string>& parts) {
  std::string all;
  Enc enc(all);
  enc.state_mode = true;
  enc.key_mode = true;
  Vars v{enc};
  snap(v);
  // `all` is `"name":X,"name2":Y` in state mode; split on top-level commas.
  int depth = 0;
  bool in_str = false, esc = false;
  std::string cur;
  for (char c : all) {
    if (in_str) {
      cur += c;
      if (esc) esc = false;
      else if (c == '\\') esc = true;
      else if (c == '"') in_str = false;
      continue;
    }
    if (c == '"') in_str = true;
    if (c == '{' || c == '[' || c == '(') depth++;
    if (c == '}' || c == ']' || c == ')') depth--;
    if (c == ',' && depth == 0) {
      parts.push_back(cur);
      cur.clear();
      continue;
    }
    cur += c;
  }
  if (!cur.empty()) parts.push_back(cur);
  // Drop names and `this`.
  std::vector<std::string> vals;
  for (auto& p : parts) {
    auto colon = p.find("\":");
    std::string name = colon == std::string::npos ? "" : p.substr(1, colon - 1);
    if (name == "this") continue;
    vals.push_back(short_repr(colon == std::string::npos ? p : p.substr(colon + 2)));
  }
  parts.swap(vals);
}

void Frame::loop_state() {
  // `name=value;name=value` like harness.py's loop states (containers by identity/len).
  std::string s;
  Enc e(s);
  e.state_mode = true;
  Vars v{e};
  v.state = true;
  snap(v);
  auto& states = st().loop_states[line];
  auto it = states.find(s);
  if (it != states.end()) {
    if (++it->second >= LOOP_CONFIRMED) st().loop_full.insert(line);
  } else if (states.size() >= LOOP_MAX_STATES) st().loop_full.insert(line);
  else states.emplace(std::move(s), 1);
}

void record(const char* event, Frame& f, const std::function<void(Enc&)>* ret) {
  // Flush the program's own output first, so the host can attach it to this step.
  std::cout.flush();
  std::fflush(stdout);
  std::string o = R"({"k":"step","i":)" + std::to_string(st().steps) + R"(,"event":")" + event + R"(","line":)" + std::to_string(f.line) + R"(,"func":)";
  json_str(o, f.func);
  o += R"(,"depth":)" + std::to_string(stack().size()) + R"(,"stack":[)";
  std::string body;
  Enc e(body);
  bool first = true;
  for (Frame* fr : stack()) {
    if (!first) body += ',';
    first = false;
    body += R"({"func":)";
    json_str(body, fr->func);
    body += R"(,"line":)" + std::to_string(fr->line) + R"(,"frameId":)" + std::to_string(fr->fid) + R"(,"locals":{)";
    Vars vs{e};
    if (fr->snap) fr->snap(vs);
    body += "}}";
  }
  std::string rv;
  if (ret) {
    std::string saved;
    saved.swap(e.o);
    (*ret)(e);
    rv.swap(e.o);
    e.o.swap(saved);
  }
  e.finish();
  o += body + "]";
  if (ret) o += R"(,"returnValue":)" + rv;
  o += R"(,"heap":{)" + e.heap + "}}\n";
  out(o);
  st().steps++;
}

bool L(Frame& f, int line) {
  State& s = st();
  f.line = line;
  s.total++;
  long long c = line >= 0 && line <= MAX_LINE ? ++s.line_counts[line] : 0;
  if (s.total > s.cb) stop_now();
  f.hash = c >= LOOP_HOT_LINE && !s.loop_full.count(line);
  return f.hash || s.steps < s.rb;
}

void write_end(const char* status, const std::string& error) {
  std::cout.flush();
  std::fflush(stdout);
  State& s = st();
  std::string o = R"({"k":"end","status":")" + std::string(status) + R"(","totalLineEvents":)" + std::to_string(s.total) + R"(,"lineCounts":{)";
  bool first = true;
  for (int i = 0; i <= MAX_LINE; i++) {
    if (!s.line_counts[i]) continue;
    if (!first) o += ',';
    first = false;
    o += '"' + std::to_string(i) + "\":" + std::to_string(s.line_counts[i]);
  }
  o += R"(},"callCounts":{)";
  first = true;
  for (auto& [k, n] : s.call_counts) {
    if (!first) o += ',';
    first = false;
    json_str(o, k, 4000);
    o += ':' + std::to_string(n);
  }
  o += R"(},"loopStateRepeats":[)";
  std::vector<std::tuple<long long, int, std::string>> reps;
  for (auto& [ln, states] : s.loop_states)
    for (auto& [state, n] : states)
      if (n >= LOOP_REPEAT_MIN) reps.emplace_back(n, ln, state);
  // Most repeated first; ties (lines capped at LOOP_CONFIRMED) by line, so the loop header leads.
  std::sort(reps.begin(), reps.end(), [](auto& a, auto& b) { return std::get<0>(a) != std::get<0>(b) ? std::get<0>(a) > std::get<0>(b) : std::get<1>(a) < std::get<1>(b); });
  for (size_t i = 0; i < reps.size() && i < 20; i++) {
    if (i) o += ',';
    o += R"({"line":)" + std::to_string(std::get<1>(reps[i])) + R"(,"state":)";
    json_str(o, std::get<2>(reps[i]), 4000);
    o += R"(,"count":)" + std::to_string(std::get<0>(reps[i])) + "}";
  }
  o += R"(],"error":)";
  json_str(o, error, 4000);
  o += "}\n";
  out(o);
}

void stop_now() {
  st().stopped = true;
  write_end("step_limit", "Stopped after " + std::to_string(st().cb) + " line events (count budget).");
  std::_Exit(0);
}

void begin(long long rb, long long cb) {
  st().rb = rb;
  st().cb = cb;
}

void result_void(const char* kind) { out(std::string(R"({"k":")") + kind + R"(","value":{"t":"none","v":null},"heap":{}})" "\n"); }

void op_end() { out(R"({"k":"opend","lastStep":)" + std::to_string(st().steps - 1) + "}\n"); }

ListNode* make_list(const std::vector<int>& v, int cycle_pos) {
  if (v.empty()) return nullptr;
  std::vector<ListNode*> nodes;
  for (int x : v) nodes.push_back(new ListNode(x));
  for (size_t i = 0; i + 1 < nodes.size(); i++) nodes[i]->next = nodes[i + 1];
  if (cycle_pos >= 0 && cycle_pos < static_cast<int>(nodes.size())) nodes.back()->next = nodes[cycle_pos];
  return nodes[0];
}

TreeNode* make_tree(const std::vector<std::optional<int>>& v) {
  if (v.empty() || !v[0]) return nullptr;
  TreeNode* root = new TreeNode(*v[0]);
  std::deque<TreeNode*> q{root};
  size_t i = 1;
  while (!q.empty() && i < v.size()) {
    TreeNode* n = q.front();
    q.pop_front();
    if (i < v.size() && v[i]) q.push_back(n->left = new TreeNode(*v[i]));
    i++;
    if (i < v.size() && v[i]) q.push_back(n->right = new TreeNode(*v[i]));
    i++;
  }
  return root;
}

// ---- C solutions: extern "C" hooks over the same Frame/Enc machinery -----------------------
struct CFrame {
  const char* name;
  int line;
  Frame* f = nullptr;
  std::vector<CVar> vars;
};
static Enc* g_field_enc = nullptr;  // set while a C struct's expand function writes its fields

void Frame::touch() {
  if (hash) {
    hash = false;
    loop_state();
  }
  if (st().steps < st().rb) record("line", *this);
}
void Frame::ret_cvar(const CVar& d) {
  if (!st().stopped && st().steps < st().rb) {
    std::function<void(Enc&)> rv = [&d](Enc& e) { e.cval(d); };
    record("return", *this, &rv);
  }
  returned = true;
}

static size_t kind_size(int k) {
  switch (k) {
    case AT_BOOL: return sizeof(bool);
    case AT_CHAR: case AT_SCHAR: case AT_UCHAR: return 1;
    case AT_SHORT: case AT_USHORT: return sizeof(short);
    case AT_INT: case AT_UINT: return sizeof(int);
    case AT_LONG: case AT_ULONG: return sizeof(long);
    case AT_LLONG: case AT_ULLONG: return sizeof(long long);
    case AT_FLOAT: return sizeof(float);
    case AT_DOUBLE: return sizeof(double);
    case AT_LDOUBLE: return sizeof(long double);
    default: return sizeof(void*);
  }
}
/** A C string, read without running past the end of wasm memory. */
static std::string safe_cstr(const char* s) {
  uintptr_t end = static_cast<uintptr_t>(__builtin_wasm_memory_size(0)) * 65536u;
  std::string out;
  for (uintptr_t p = reinterpret_cast<uintptr_t>(s); p < end && out.size() <= MAX_STR; p++) {
    char c = *reinterpret_cast<const char*>(p);
    if (!c) break;
    out += c;
  }
  return out;
}
static std::string hex(const void* p) {
  char b[24];
  std::snprintf(b, sizeof b, "%lx", static_cast<unsigned long>(reinterpret_cast<uintptr_t>(p)));
  return b;
}

void Enc::celem(int k, const void* at, const CVar& d) {
  CVar e{nullptr, k, 0, at, nullptr, nullptr, 0, 0, d.expand, d.tname};
  if (k == AT_SPTR) e.kind = AT_SPTR;
  cval(e);
}

void Enc::cval(const CVar& d) {
  const void* a = d.addr;
  switch (d.kind) {
    case AT_BOOL: return prim_bool(*static_cast<const bool*>(a));
    case AT_CHAR: return prim_str(std::string(1, *static_cast<const char*>(a)));
    case AT_SCHAR: return prim_int(*static_cast<const signed char*>(a));
    case AT_UCHAR: return prim_uint(*static_cast<const unsigned char*>(a));
    case AT_SHORT: return prim_int(*static_cast<const short*>(a));
    case AT_USHORT: return prim_uint(*static_cast<const unsigned short*>(a));
    case AT_INT: return prim_int(*static_cast<const int*>(a));
    case AT_UINT: return prim_uint(*static_cast<const unsigned*>(a));
    case AT_LONG: return prim_int(*static_cast<const long*>(a));
    case AT_ULONG: return prim_uint(*static_cast<const unsigned long*>(a));
    case AT_LLONG: return prim_int(*static_cast<const long long*>(a));
    case AT_ULLONG: return prim_uint(*static_cast<const unsigned long long*>(a));
    case AT_FLOAT: return prim_float(*static_cast<const float*>(a));
    case AT_DOUBLE: return prim_float(*static_cast<const double*>(a));
    case AT_LDOUBLE: return prim_float(static_cast<double>(*static_cast<const long double*>(a)));
    case AT_STR: {
      const char* s = *static_cast<const char* const*>(a);
      return s ? prim_str(safe_cstr(s)) : none();
    }
    case AT_LIST: return v(*static_cast<ListNode* const*>(a));
    case AT_TREE: return v(*static_cast<TreeNode* const*>(a));
    case AT_PTR: {
      const void* p = *static_cast<const void* const*>(a);
      return p ? prim_str("0x" + hex(p)) : none();
    }
    case AT_ARR: case AT_ARR2: case AT_PARR: case AT_PARR2: case AT_SPTR: case AT_SVAL: return cref(d);
    default: return prim_str("<unknown>");
  }
}

/** Arrays and structs: a reference by address (identity), expanded later. */
void Enc::cref(const CVar& d) {
  const void* data = (d.kind == AT_ARR || d.kind == AT_ARR2 || d.kind == AT_SVAL) ? d.addr : *static_cast<const void* const*>(d.addr);
  if (!data) return none();
  long n = d.kind == AT_ARR || d.kind == AT_ARR2 ? d.count : d.size ? static_cast<long>(*static_cast<const int*>(d.size)) : -1;
  if ((d.kind == AT_PARR || d.kind == AT_PARR2) && n < 0) return prim_str("0x" + hex(data));
  const int* cols = d.kind == AT_PARR2 && d.cols ? *static_cast<const int* const*>(d.cols) : nullptr;
  std::string tag = d.kind == AT_SPTR || d.kind == AT_SVAL ? std::string("s") + (d.tname ? d.tname : "") : "a" + std::to_string(d.elem) + "k" + std::to_string(d.kind);
  if (key_mode && (d.kind == AT_ARR || d.kind == AT_PARR) && n >= 0 && n <= 20) {
    std::string s = "[";
    size_t es = kind_size(d.elem);
    for (long i = 0; i < n; i++) {
      std::string one;
      Enc sub(one);
      sub.key_mode = sub.state_mode = true;
      sub.celem(d.elem, static_cast<const char*>(data) + i * es, d);
      s += (i ? ", " : "") + Frame::short_repr(one);
    }
    s += "]";
    if (s.size() <= CALL_KEY_ARG_LEN) {
      o += s;
      return;
    }
  }
  if (state_mode) {
    o += tag + "#" + hex(data) + (n >= 0 ? "/" + std::to_string(n) : "");
    return;
  }
  std::string id = prefix + hex(data) + ":" + tag;
  if (!ids.count(data) || ids[data] != id) {
    ids[data] = id;
    CVar copy = d;
    long count2 = d.count2;
    pending.emplace_back(id, [copy, data, n, cols, count2](Enc& e) {
      size_t es = kind_size(copy.elem);
      if (copy.kind == AT_SPTR || copy.kind == AT_SVAL) {
        e.o += R"({"t":)";
        json_str(e.o, copy.tname ? copy.tname : "struct");
        e.o += R"(,"fields":{)";
        Enc* saved = g_field_enc;
        g_field_enc = &e;
        bool ff = e.field_first;
        e.field_first = true;
        if (copy.expand) copy.expand(data);
        e.field_first = ff;
        g_field_enc = saved;
        e.o += "}}";
        return;
      }
      if (n > static_cast<long>(MAX_ITEMS)) return e.trunc(static_cast<size_t>(n));
      e.o += R"({"t":"list","items":[)";
      for (long i = 0; i < n; i++) {
        if (i) e.o += ',';
        if (copy.kind == AT_ARR2) {
          // row i of a 2-D array: its own list object
          CVar row{nullptr, AT_ARR, copy.elem, static_cast<const char*>(data) + i * count2 * es, nullptr, nullptr, count2, 0, nullptr, nullptr};
          e.cref(row);
        } else if (copy.kind == AT_PARR2) {
          const void* rp = static_cast<const void* const*>(data)[i];
          int rn = cols ? cols[i] : -1;
          CVar row{nullptr, AT_PARR, copy.elem, &static_cast<const void* const*>(data)[i], nullptr, nullptr, 0, 0, nullptr, nullptr};
          if (!rp) e.none();
          else if (rn < 0) e.prim_str("0x" + hex(rp));
          else {
            // size comes from cols[i]; point `size` at it
            row.size = &cols[i];
            e.cref(row);
          }
        } else {
          e.celem(copy.elem, static_cast<const char*>(data) + i * es, copy);
        }
      }
      e.o += "]}";
    });
  }
  o += R"({"ref":")" + id + "\"}";
}

}  // namespace __at

extern "C" {
using namespace __at;
static CFrame* cf(__at_frame* f) { return static_cast<CFrame*>(f->impl); }
void __at_c_enter(__at_frame* f, const char* name, int line) { f->impl = new CFrame{name, line}; }
void __at_c_snap_begin(__at_frame* f) { cf(f)->vars.clear(); }
void __at_c_var(__at_frame* f, const char* name, int kind, int elem, const void* addr, const void* size, const void* cols, long count,
                long count2, __at_expand_fn expand, const char* tname) {
  if (kind == AT_UNKNOWN) return;
  cf(f)->vars.push_back(CVar{name, kind, elem, addr, size, cols, count, count2, expand, tname});
}
void __at_c_call(__at_frame* f) {
  CFrame* c = cf(f);
  c->f = new Frame(c->name, c->line, [c](Vars& v) {
    for (auto& d : c->vars) v(d.name, CVal{&d});
  });
}
int __at_c_L(__at_frame* f, int line) { return L(*cf(f)->f, line) ? 1 : 0; }
void __at_c_snap_end(__at_frame* f) { cf(f)->f->touch(); }
void __at_c_ret(__at_frame* f, int kind, int elem, const void* addr, const void* size, const void* cols, __at_expand_fn expand, const char* tname) {
  CVar d{"", kind, elem, addr, size, cols, 0, 0, expand, tname};
  cf(f)->f->ret_cvar(d);
}
void __at_c_leave(__at_frame* f) {
  CFrame* c = cf(f);
  delete c->f;  // records the return if none was recorded, and pops the frame
  delete c;
  f->impl = nullptr;
}
void __at_c_field(const char* name, int kind, int elem, const void* addr, const void* size, const void* cols, long count, long count2,
                  __at_expand_fn expand, const char* tname) {
  if (!g_field_enc || kind == AT_UNKNOWN) return;
  CVar d{name, kind, elem, addr, size, cols, count, count2, expand, tname};
  g_field_enc->f(name, CVal{&d});
}
}
namespace __at {
}  // namespace __at
#endif

// Hook macros used by the instrumented code (kept short: they all go on the user's lines).
#define __AT_FN(name, line, ...) ::__at::Frame __atf(name, line, [&](::__at::Vars& __v) { __VA_ARGS__ })
#define __AT_END(line, ...) __atf.at_end(line, [&](::__at::Vars& __v) { __VA_ARGS__ })
#define __AT_L(line, ...) (::__at::L(__atf, line) && __atf.set([&](::__at::Vars& __v) { __VA_ARGS__ }))
