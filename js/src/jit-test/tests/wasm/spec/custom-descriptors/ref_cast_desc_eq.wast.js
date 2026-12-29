/* Copyright 2021 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:3
let $0 = instantiate(`(module
  (rec
    (type \$a (sub (descriptor \$b) (struct)))
    (type \$b (sub (describes \$a) (struct)))
    (type \$c (sub \$a (descriptor \$d) (struct)))
    (type \$d (sub \$b (describes \$c) (struct)))
  )

  ;; All nullness combinations
  (func (param (ref null any) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref null \$b)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref \$b)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null \$b)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref \$b)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )

  ;; All nullness combinations with subtype descriptors
  (func (param (ref null any) (ref null \$d)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref null \$d)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref \$d)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref \$d)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null \$d)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null \$d)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref \$d)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref \$d)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )

  ;; All nullness combinations with exact subtype descriptors
  (func (param (ref null any) (ref null (exact \$d))) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref null (exact \$d))) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref (exact \$d))) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref (exact \$d))) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null (exact \$d))) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null (exact \$d))) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref (exact \$d))) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref (exact \$d))) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
  )

  ;; All nullness combinations with exact casts
  (func (param (ref null any) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref null (exact \$b))) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref (exact \$b))) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref null (exact \$b))) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )
  (func (param (ref any) (ref (exact \$b))) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Unreachable descriptor
  (func (param (ref null any)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (unreachable))
  )
  (func (param (ref null any)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (unreachable))
  )
  (func (param (ref any)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (unreachable))
  )
  (func (param (ref any)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (unreachable))
  )
  (func (param (ref null any)) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (unreachable))
  )
  (func (param (ref null any)) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (unreachable))
  )
  (func (param (ref any)) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (unreachable))
  )
  (func (param (ref any)) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (unreachable))
  )

  ;; Null descriptor
  (func (param (ref null any)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (ref.null none))
  )
  (func (param (ref null any)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (ref.null none))
  )
  (func (param (ref any)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (ref.null none))
  )
  (func (param (ref any)) (result (ref \$a))
    (ref.cast_desc_eq (ref \$a) (local.get 0) (ref.null none))
  )
  (func (param (ref null any)) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (ref.null none))
  )
  (func (param (ref null any)) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (ref.null none))
  )
  (func (param (ref any)) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (ref.null none))
  )
  (func (param (ref any)) (result (ref (exact \$a)))
    (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (ref.null none))
  )
)`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:168
let $1 = instantiate(`(module
  (rec
    (type \$a (sub (descriptor \$b) (struct)))
    (type \$b (sub (describes \$a) (struct)))
    (type \$c (sub \$a (descriptor \$d) (struct)))
    (type \$d (sub \$b (describes \$c) (struct)))
    (type \$e (struct))
  )

  (rec
    (type \$s (sub (descriptor \$s') (struct)))
    (type \$s' (sub (describes \$s) (descriptor \$s'') (struct)))
    (type \$s'' (sub (describes \$s') (struct)))
  )

  ;; Cast to self
  (func (param (ref null \$a) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null \$a) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Cast to unrelated type
  (func (param (ref null i31) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null i31) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Cast from defined type to unrelated type
  (func (param (ref null \$e) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null \$e) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Cast from exact defined type to unrelated type
  (func (param (ref null (exact \$e)) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null (exact \$e)) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Cast to supertype
  (func (param (ref null \$c) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null \$c) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Cast from exact to supertype
  (func (param (ref null (exact \$c)) (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (local.get 0) (local.get 1))
  )
  (func (param (ref null (exact \$c)) (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (local.get 0) (local.get 1))
  )

  ;; Cast to subtype
  (func (param (ref null \$a) (ref null \$d)) (result (ref null \$c))
    (ref.cast_desc_eq (ref null \$c) (local.get 0) (local.get 1))
  )
  (func (param (ref null \$a) (ref null (exact \$d))) (result (ref null (exact \$c)))
    (ref.cast_desc_eq (ref null (exact \$c)) (local.get 0) (local.get 1))
  )

  ;; Cast from exact to subtype
  (func (param (ref null (exact \$a)) (ref null \$d)) (result (ref null \$c))
    (ref.cast_desc_eq (ref null \$c) (local.get 0) (local.get 1))
  )
  (func (param (ref null (exact \$a)) (ref null (exact \$d))) (result (ref null (exact \$c)))
    (ref.cast_desc_eq (ref null (exact \$c)) (local.get 0) (local.get 1))
  )

  ;; Cast from null
  (func (param (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (ref.null none) (local.get 0))
  )
  (func (param (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (ref.null none) (local.get 0))
  )

  ;; Cast from unreachable
  (func (param (ref null \$b)) (result (ref null \$a))
    (ref.cast_desc_eq (ref null \$a) (unreachable) (local.get 0))
  )
  (func (param (ref null (exact \$b))) (result (ref null (exact \$a)))
    (ref.cast_desc_eq (ref null (exact \$a)) (unreachable) (local.get 0))
  )

  ;; Cast to descriptor type
  (func (param (ref null any) (ref null \$s'')) (result (ref null \$s'))
    (ref.cast_desc_eq (ref null \$s') (local.get 0) (local.get 1))
  )
  (func (param (ref null any) (ref null (exact \$s''))) (result (ref null (exact \$s')))
    (ref.cast_desc_eq (ref null (exact \$s')) (local.get 0) (local.get 1))
  )
)`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:272
assert_invalid(
  () => instantiate(`(module
    ;; Type must exist.
    (func (result anyref)
      (ref.cast_desc_eq (ref 1) (unreachable))
    )
  )`),
  `unknown type`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:282
assert_invalid(
  () => instantiate(`(module
    ;; Type must have a descriptor.
    (func (result anyref)
      (ref.cast_desc_eq (ref any) (unreachable))
    )
  )`),
  `type any does not have a descriptor`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:292
assert_invalid(
  () => instantiate(`(module
    ;; Type must have a descriptor.
    (func (result nullref)
      (ref.cast_desc_eq (ref null none) (unreachable))
    )
  )`),
  `type none does not have a descriptor`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:302
assert_invalid(
  () => instantiate(`(module
    (type \$a (struct))
    ;; Type must have a descriptor.
    (func (result anyref)
      (ref.cast_desc_eq (ref \$a) (unreachable))
    )
  )`),
  `type 0 does not have a descriptor`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:313
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    ;; Cannot cast to descriptor without its own descriptor.
    (func (result anyref)
      (ref.cast_desc_eq (ref \$b) (unreachable))
    )
  )`),
  `type 1 does not have a descriptor`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:327
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor must have expected type.
    (func (param (ref null any) (ref null struct)) (result (ref null any))
      (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:341
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor must be exact when cast is exact.
    (func (param (ref null any) (ref \$b)) (result (ref null any))
      (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:355
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor must be exact when cast is exact, even if the descriptor is null.
    (func (param (ref null any)) (result (ref null any))
      (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (ref.null \$b))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:369
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct)))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; An exact reference to a subtype of the descriptor does not cut it.
    (func (param (ref null any) (ref (exact \$d))) (result (ref null any))
      (ref.cast_desc_eq (ref (exact \$a)) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:385
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    ;; Cannot cast across hierarchies.
    (func (param (ref null func) (ref \$b)) (result (ref null any))
      (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:399
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct)))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Ouput type is determined by immediate, not actual input.
    (func (param (ref \$c) (ref \$d)) (result (ref null \$c))
      (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:415
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct)))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Same, but with an exact reference to the descriptor subtype.
    (func (param (ref \$c) (ref (exact \$d))) (result (ref null \$c))
      (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:431
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct)))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Same, but with an exact reference to the expected descriptor type.
    (func (param (ref \$c) (ref (exact \$b))) (result (ref null \$c))
      (ref.cast_desc_eq (ref \$a) (local.get 0) (local.get 1))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:447
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct)))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Same, but now the cast value and descriptor are both null.
    (func (result (ref null \$c))
      (ref.cast_desc_eq (ref \$a) (ref.null none) (ref.null none))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:463
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct)))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Same, but now the cast value and descriptor are bottom.
    (func (result (ref null \$c))
      (ref.cast_desc_eq (ref \$a) (unreachable))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:479
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    ;; Invalid in constant expression.
    (global (ref \$a) (ref.cast_desc_eq (ref null \$a) (ref.null none) (ref.null none)))
  )`),
  `constant expression required`,
);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:493
let $2 = instantiate(`(module
  (rec
    (type \$a (sub (descriptor \$b) (struct)))
    (type \$b (sub (describes \$a) (struct)))
    (type \$c (sub \$a (descriptor \$d) (struct)))
    (type \$d (sub \$b (describes \$c) (struct)))
  )
  (type \$no-desc (struct))

  (global \$b1-exact (ref null (exact \$b)) (struct.new \$b))
  (global \$b2-exact (ref null (exact \$b)) (struct.new \$b))
  (global \$b1 (ref null \$b) (global.get \$b1-exact))
  (global \$b2 (ref null \$b) (global.get \$b2-exact))
  (global \$a1 (ref null \$a) (struct.new_desc \$a (global.get \$b1-exact)))

  (global \$d1-exact (ref null (exact \$d)) (struct.new \$d))
  (global \$d2-exact (ref null (exact \$d)) (struct.new \$d))
  (global \$d1 (ref null \$d) (global.get \$d1-exact))
  (global \$d2 (ref null \$d) (global.get \$d2-exact))
  (global \$c1 (ref null \$c) (struct.new_desc \$c (global.get \$d1-exact)))

  (global \$c1-as-a (ref null \$a) (global.get \$c1))

  (global \$a-null (ref null (exact \$a)) (ref.null none))
  (global \$b-null (ref null (exact \$b)) (ref.null none))
  (global \$c-null (ref null (exact \$c)) (ref.null none))
  (global \$d-null (ref null (exact \$d)) (ref.null none))

  (global \$no-desc (ref null (exact \$no-desc)) (struct.new \$no-desc))
  (global \$no-desc-null (ref null (exact \$no-desc)) (ref.null none))

  (global \$i31 (ref null any) (ref.i31 (i32.const 0)))
  (global \$i31-null (ref null any) (ref.null i31))

  (func (export "self-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$a-null) (global.get \$b-null))
  )
  (func (export "self-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$a1) (global.get \$b-null))
  )
  (func (export "self-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$a-null) (global.get \$b1))
  )
  (func (export "self-nullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$a1) (global.get \$b1))
  )
  (func (export "self-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$a1) (global.get \$b2))
  )

  (func (export "self-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$a-null) (global.get \$b-null))
  )
  (func (export "self-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$a1) (global.get \$b-null))
  )
  (func (export "self-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$a-null) (global.get \$b1))
  )
  (func (export "self-nonnullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$a1) (global.get \$b1))
  )
  (func (export "self-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$a1) (global.get \$b2))
  )

  (func (export "self-exact-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$a-null) (global.get \$b-null))
  )
  (func (export "self-exact-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$a1) (global.get \$b-null))
  )
  (func (export "self-exact-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$a-null) (global.get \$b1-exact))
  )
  (func (export "self-exact-nullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$a1) (global.get \$b1-exact))
  )
  (func (export "self-exact-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$a1) (global.get \$b2-exact))
  )

  (func (export "self-exact-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$a-null) (global.get \$b-null))
  )
  (func (export "self-exact-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$a1) (global.get \$b-null))
  )
  (func (export "self-exact-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$a-null) (global.get \$b1-exact))
  )
  (func (export "self-exact-nonnullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$a1) (global.get \$b1-exact))
  )
  (func (export "self-exact-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$a1) (global.get \$b2-exact))
  )

  (func (export "down-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null \$c) (global.get \$a-null) (global.get \$d-null))
  )
  (func (export "down-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null \$c) (global.get \$c1-as-a) (global.get \$d-null))
  )
  (func (export "down-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$c) (global.get \$a-null) (global.get \$d1))
  )
  (func (export "down-nullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$c) (global.get \$c1-as-a) (global.get \$d1))
  )
  (func (export "down-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null \$c) (global.get \$c1-as-a) (global.get \$d2))
  )

  (func (export "down-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref \$c) (global.get \$a-null) (global.get \$d-null))
  )
  (func (export "down-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref \$c) (global.get \$c1-as-a) (global.get \$d-null))
  )
  (func (export "down-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref \$c) (global.get \$a-null) (global.get \$d1))
  )
  (func (export "down-nonnullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref \$c) (global.get \$c1-as-a) (global.get \$d1))
  )
  (func (export "down-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref \$c) (global.get \$c1-as-a) (global.get \$d2))
  )

  (func (export "down-exact-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$c)) (global.get \$a-null) (global.get \$d-null))
  )
  (func (export "down-exact-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$c)) (global.get \$c1-as-a) (global.get \$d-null))
  )
  (func (export "down-exact-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$c)) (global.get \$a-null) (global.get \$d1-exact))
  )
  (func (export "down-exact-nullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$c)) (global.get \$c1-as-a) (global.get \$d1-exact))
  )
  (func (export "down-exact-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$c)) (global.get \$c1-as-a) (global.get \$d2-exact))
  )

  (func (export "down-exact-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$c)) (global.get \$a-null) (global.get \$d-null))
  )
  (func (export "down-exact-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$c)) (global.get \$c1-as-a) (global.get \$d-null))
  )
  (func (export "down-exact-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$c)) (global.get \$a-null) (global.get \$d1-exact))
  )
  (func (export "down-exact-nonnullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$c)) (global.get \$c1-as-a) (global.get \$d1-exact))
  )
  (func (export "down-exact-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref (exact \$c)) (global.get \$c1-as-a) (global.get \$d2-exact))
  )

  (func (export "up-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$c-null) (global.get \$d-null))
  )
  (func (export "up-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$c1) (global.get \$d-null))
  )
  (func (export "up-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$c-null) (global.get \$d1))
  )
  (func (export "up-nullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$c1) (global.get \$d1))
  )
  (func (export "up-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$c1) (global.get \$d2))
  )

  (func (export "up-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$c-null) (global.get \$d-null))
  )
  (func (export "up-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$c1) (global.get \$d-null))
  )
  (func (export "up-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$c-null) (global.get \$d1))
  )
  (func (export "up-nonnullable-val-desc") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$c1) (global.get \$d1))
  )
  (func (export "up-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$c1) (global.get \$d2))
  )

  (func (export "up-exact-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$c-null) (global.get \$b-null))
  )
  (func (export "up-exact-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$c1) (global.get \$b-null))
  )
  (func (export "up-exact-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$c-null) (global.get \$b1-exact))
  )
  (func (export "up-exact-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$c1) (global.get \$b1-exact))
  )

  (func (export "up-exact-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$c-null) (global.get \$b-null))
  )
  (func (export "up-exact-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$c1) (global.get \$b-null))
  )
  (func (export "up-exact-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$c-null) (global.get \$b1-exact))
  )
  (func (export "up-exact-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$c1) (global.get \$b1-exact))
  )

  (func (export "nodesc-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$no-desc-null) (global.get \$b-null))
  )
  (func (export "nodesc-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$no-desc) (global.get \$b-null))
  )
  (func (export "nodesc-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$no-desc-null) (global.get \$b1))
  )
  (func (export "nodesc-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$no-desc) (global.get \$b1))
  )

  (func (export "nodesc-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$no-desc-null) (global.get \$b-null))
  )
  (func (export "nodesc-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$no-desc) (global.get \$b-null))
  )
  (func (export "nodesc-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$no-desc-null) (global.get \$b1))
  )
  (func (export "nodesc-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$no-desc) (global.get \$b1))
  )

  (func (export "nodesc-exact-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$no-desc-null) (global.get \$b-null))
  )
  (func (export "nodesc-exact-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$no-desc) (global.get \$b-null))
  )
  (func (export "nodesc-exact-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$no-desc-null) (global.get \$b1-exact))
  )
  (func (export "nodesc-exact-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$no-desc) (global.get \$b1-exact))
  )

  (func (export "nodesc-exact-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$no-desc-null) (global.get \$b-null))
  )
  (func (export "nodesc-exact-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$no-desc) (global.get \$b-null))
  )
  (func (export "nodesc-exact-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$no-desc-null) (global.get \$b1-exact))
  )
  (func (export "nodesc-exact-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$no-desc) (global.get \$b1-exact))
  )

  (func (export "i31-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$i31-null) (global.get \$b-null))
  )
  (func (export "i31-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$i31) (global.get \$b-null))
  )
  (func (export "i31-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$i31-null) (global.get \$b1))
  )
  (func (export "i31-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null \$a) (global.get \$i31) (global.get \$b1))
  )

  (func (export "i31-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$i31-null) (global.get \$b-null))
  )
  (func (export "i31-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$i31) (global.get \$b-null))
  )
  (func (export "i31-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$i31-null) (global.get \$b1))
  )
  (func (export "i31-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref \$a) (global.get \$i31) (global.get \$b1))
  )

  (func (export "i31-exact-nullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$i31-null) (global.get \$b-null))
  )
  (func (export "i31-exact-nullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$i31) (global.get \$b-null))
  )
  (func (export "i31-exact-nullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$i31-null) (global.get \$b1-exact))
  )
  (func (export "i31-exact-nullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref null (exact \$a)) (global.get \$i31) (global.get \$b1-exact))
  )

  (func (export "i31-exact-nonnullable-null-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$i31-null) (global.get \$b-null))
  )
  (func (export "i31-exact-nonnullable-val-null") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$i31) (global.get \$b-null))
  )
  (func (export "i31-exact-nonnullable-null-desc") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$i31-null) (global.get \$b1-exact))
  )
  (func (export "i31-exact-nonnullable-val-other") (result anyref)
    (ref.cast_desc_eq (ref (exact \$a)) (global.get \$i31) (global.get \$b1-exact))
  )
)`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:818
assert_trap(() => invoke($2, `self-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:819
assert_trap(() => invoke($2, `self-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:820
assert_return(() => invoke($2, `self-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:821
assert_return(() => invoke($2, `self-nullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:822
assert_trap(() => invoke($2, `self-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:824
assert_trap(() => invoke($2, `self-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:825
assert_trap(() => invoke($2, `self-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:826
assert_trap(() => invoke($2, `self-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:827
assert_return(() => invoke($2, `self-nonnullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:828
assert_trap(() => invoke($2, `self-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:830
assert_trap(() => invoke($2, `self-exact-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:831
assert_trap(() => invoke($2, `self-exact-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:832
assert_return(() => invoke($2, `self-exact-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:833
assert_return(() => invoke($2, `self-exact-nullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:834
assert_trap(() => invoke($2, `self-exact-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:836
assert_trap(() => invoke($2, `self-exact-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:837
assert_trap(() => invoke($2, `self-exact-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:838
assert_trap(() => invoke($2, `self-exact-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:839
assert_return(() => invoke($2, `self-exact-nonnullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:840
assert_trap(() => invoke($2, `self-exact-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:842
assert_trap(() => invoke($2, `down-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:843
assert_trap(() => invoke($2, `down-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:844
assert_return(() => invoke($2, `down-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:845
assert_return(() => invoke($2, `down-nullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:846
assert_trap(() => invoke($2, `down-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:848
assert_trap(() => invoke($2, `down-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:849
assert_trap(() => invoke($2, `down-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:850
assert_trap(() => invoke($2, `down-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:851
assert_return(() => invoke($2, `down-nonnullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:852
assert_trap(() => invoke($2, `down-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:854
assert_trap(() => invoke($2, `down-exact-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:855
assert_trap(() => invoke($2, `down-exact-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:856
assert_return(() => invoke($2, `down-exact-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:857
assert_return(() => invoke($2, `down-exact-nullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:858
assert_trap(() => invoke($2, `down-exact-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:860
assert_trap(() => invoke($2, `down-exact-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:861
assert_trap(() => invoke($2, `down-exact-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:862
assert_trap(() => invoke($2, `down-exact-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:863
assert_return(() => invoke($2, `down-exact-nonnullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:864
assert_trap(() => invoke($2, `down-exact-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:866
assert_trap(() => invoke($2, `up-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:867
assert_trap(() => invoke($2, `up-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:868
assert_return(() => invoke($2, `up-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:869
assert_return(() => invoke($2, `up-nullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:870
assert_trap(() => invoke($2, `up-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:872
assert_trap(() => invoke($2, `up-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:873
assert_trap(() => invoke($2, `up-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:874
assert_trap(() => invoke($2, `up-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:875
assert_return(() => invoke($2, `up-nonnullable-val-desc`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:876
assert_trap(() => invoke($2, `up-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:878
assert_trap(() => invoke($2, `up-exact-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:879
assert_trap(() => invoke($2, `up-exact-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:880
assert_return(() => invoke($2, `up-exact-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:881
assert_trap(() => invoke($2, `up-exact-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:883
assert_trap(() => invoke($2, `up-exact-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:884
assert_trap(() => invoke($2, `up-exact-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:885
assert_trap(() => invoke($2, `up-exact-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:886
assert_trap(() => invoke($2, `up-exact-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:888
assert_trap(() => invoke($2, `nodesc-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:889
assert_trap(() => invoke($2, `nodesc-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:890
assert_return(() => invoke($2, `nodesc-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:891
assert_trap(() => invoke($2, `nodesc-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:893
assert_trap(() => invoke($2, `nodesc-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:894
assert_trap(() => invoke($2, `nodesc-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:895
assert_trap(() => invoke($2, `nodesc-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:896
assert_trap(() => invoke($2, `nodesc-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:898
assert_trap(() => invoke($2, `nodesc-exact-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:899
assert_trap(() => invoke($2, `nodesc-exact-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:900
assert_return(() => invoke($2, `nodesc-exact-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:901
assert_trap(() => invoke($2, `nodesc-exact-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:903
assert_trap(() => invoke($2, `nodesc-exact-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:904
assert_trap(() => invoke($2, `nodesc-exact-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:905
assert_trap(() => invoke($2, `nodesc-exact-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:906
assert_trap(() => invoke($2, `nodesc-exact-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:908
assert_trap(() => invoke($2, `i31-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:909
assert_trap(() => invoke($2, `i31-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:910
assert_return(() => invoke($2, `i31-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:911
assert_trap(() => invoke($2, `i31-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:913
assert_trap(() => invoke($2, `i31-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:914
assert_trap(() => invoke($2, `i31-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:915
assert_trap(() => invoke($2, `i31-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:916
assert_trap(() => invoke($2, `i31-nonnullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:918
assert_trap(() => invoke($2, `i31-exact-nullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:919
assert_trap(() => invoke($2, `i31-exact-nullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:920
assert_return(() => invoke($2, `i31-exact-nullable-null-desc`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:921
assert_trap(() => invoke($2, `i31-exact-nullable-val-other`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:923
assert_trap(() => invoke($2, `i31-exact-nonnullable-null-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:924
assert_trap(() => invoke($2, `i31-exact-nonnullable-val-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:925
assert_trap(() => invoke($2, `i31-exact-nonnullable-null-desc`, []), `descriptor cast failure`);

// ./test/core/custom-descriptors/ref_cast_desc_eq.wast:926
assert_trap(() => invoke($2, `i31-exact-nonnullable-val-other`, []), `descriptor cast failure`);
