// The prelude every C++ solution is compiled with. Shared (byte for byte) by the PCH build
// script and the engine: Clang rejects a precompiled header if they differ.
export const preH = () => '#include "bits_all.h"\n#include "algotrace.hpp"\nusing namespace std;\n';
export const bitsAll = (headers) => headers.map((h) => `#include <${h}>`).join('\n') + '\n';
