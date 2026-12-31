#define MOZ_IMPLICIT __attribute__((annotate("moz_implicit")))

struct Bad {
  operator bool(); // expected-error {{bad implicit conversion operator for 'Bad'}} expected-note {{consider adding the explicit keyword to 'operator bool'}}
};
struct Good {
  explicit operator bool();
};
struct Okay {
  MOZ_IMPLICIT operator bool();
};

// The flag 1 enters an included file, as in preprocessed source.
# 1 "/gecko-clang-plugin-missing-source/graphite2/includer.cpp"
# 1 "relative-line-marker.h" 1
struct RelativeIgnoredPath {
  operator bool();
};
