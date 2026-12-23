// |jit-test| --setpref=wasm_stack_switching_nursery; skip-if: !wasmStackSwitchingEnabled()

// Suspended continuations are resumed in a shuffled order, so they leave the
// nursery continuation list from its middle, and some are dropped while they
// still own a stack, across minor GCs.

const N = 64;
const { start, finish, drop } = wasmEvalText(`(module
  (type $ft (func (param i32) (result i32)))
  (type $ct (cont $ft))
  (tag $t (param i32) (result i32))
  (table $conts ${N} (ref null $ct))
  (func $body (param $x i32) (result i32)
    (i32.add (suspend $t (local.get $x)) (local.get $x)))
  (elem declare func $body)
  (func (export "start") (param $i i32)
    (block $h (result i32 (ref $ct))
      (resume $ct (on $t $h) (local.get $i) (cont.new $ct (ref.func $body)))
      unreachable)
    ;; The suspend payload is $i, which is the table index.
    table.set $conts)
  (func (export "finish") (param $i i32) (result i32)
    (resume $ct (i32.const 100) (table.get $conts (local.get $i))))
  (func (export "drop") (param $i i32)
    (table.set $conts (local.get $i) (ref.null $ct)))
)`).exports;

let seed = 1;
function random(n) {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
}

for (let semispace of [0, 1]) {
  gcparam("semispaceNurseryEnabled", semispace);
  for (let round = 0; round < 20; round++) {
    for (let i = 0; i < N; i++) {
      start(i);
    }
    let order = [...Array(N).keys()];
    for (let i = N - 1; i > 0; i--) {
      let j = random(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let k = 0; k < N; k++) {
      let i = order[k];
      if (k % 4 == 3) {
        drop(i);
      } else {
        assertEq(finish(i), 100 + i);
      }
      if (k % 7 == round % 7) {
        minorgc();
      }
    }
    if (round % 5 == 4) {
      gc();
    }
  }
}
