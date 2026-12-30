// |jit-test| -P wasm_custom_descriptors; -P wasm_lazy_tiering=false; skip-if: !wasmCustomDescriptorsEnabled() || !wasmCachingEnabled()

// testCached() from wasm-caching.js also compiles in a separate process, which
// doesn't get our prefs.
let proto = {};

let cache = streamCacheEntry(wasmTextToBinary(`(module
    (import "env" "proto" (global $p externref))
    (rec
      (type $S (descriptor $D) (struct (field i32)))
      (type $D (describes $S) (struct (field externref))))
    (global $d (ref (exact $D)) (struct.new $D (global.get $p)))
    (func (export "run") (result i32)
      (local $s anyref)
      (local.set $s (struct.new_desc $S (i32.const 7) (global.get $d)))
      (block $l (result (ref (exact $S)))
        (br_on_cast_desc_eq $l anyref (ref (exact $S))
          (local.get $s) (global.get $d))
        (unreachable))
      (struct.get $S 0))
    (func (export "desc") (result anyref)
      (ref.get_desc $S (struct.new_default_desc $S (global.get $d))))
    (func (export "new") (result anyref)
      (struct.new_default_desc $S (global.get $d)))
  )`));

function test(m) {
    let { exports } = new WebAssembly.Instance(m, { env: { proto } });
    assertEq(exports.run(), 7);
    assertEq(Object.getPrototypeOf(exports.new()), proto);
    assertEq(Object.getPrototypeOf(exports.desc()), null);
}

let done = false;
WebAssembly.compileStreaming(cache)
    .then(m => {
        test(m);
        while (!wasmHasTier2CompilationCompleted(m)) {
            sleep(1);
        }
        assertEq(cache.cached, true);
        return WebAssembly.compileStreaming(cache);
    })
    .then(m => {
        assertEq(wasmLoadedFromCache(m), true);
        test(m);
        done = true;
    })
    .catch(err => print(`${err}\n${err.stack}`));
drainJobQueue();
assertEq(done, true);
