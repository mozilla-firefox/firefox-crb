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

// ./test/core/custom-descriptors/struct_new_desc.wast

// ./test/core/custom-descriptors/struct_new_desc.wast:3
let $0 = instantiate(`(module
  (rec
    (type \$empty (descriptor \$empty.desc) (struct))
    (type \$one (descriptor \$one.desc) (struct (field i32)))
    (type \$pair (descriptor \$pair.desc) (struct (field i32 i64)))
    (type \$empty.desc (describes \$empty) (struct))
    (type \$one.desc (describes \$one) (struct))
    (type \$pair.desc (describes \$pair) (struct))
  )

  (func (param (ref null (exact \$empty.desc))) (result (ref (exact \$empty)))
    (struct.new_desc \$empty (local.get 0))
  )
  (func (param (ref null (exact \$empty.desc))) (result (ref (exact \$empty)))
    (struct.new_default_desc \$empty (local.get 0))
  )
  (func (param (ref (exact \$empty.desc))) (result (ref (exact \$empty)))
    (struct.new_desc \$empty (local.get 0))
  )
  (func (param (ref (exact \$empty.desc))) (result (ref (exact \$empty)))
    (struct.new_default_desc \$empty (local.get 0))
  )
  (func (result (ref (exact \$empty)))
    (struct.new_desc \$empty (ref.null none))
  )
  (func (result (ref (exact \$empty)))
    (struct.new_default_desc \$empty (ref.null none))
  )
  (func (result (ref (exact \$empty)))
    (struct.new_desc \$empty (unreachable))
  )
  (func (result (ref (exact \$empty)))
    (struct.new_default_desc \$empty (unreachable))
  )

  (func (param (ref null (exact \$one.desc))) (result (ref (exact \$one)))
    (struct.new_desc \$one (i32.const 0) (local.get 0))
  )
  (func (param (ref null (exact \$one.desc))) (result (ref (exact \$one)))
    (struct.new_default_desc \$one (local.get 0))
  )
  (func (param (ref (exact \$one.desc))) (result (ref (exact \$one)))
    (struct.new_desc \$one (i32.const 0) (local.get 0))
  )
  (func (param (ref (exact \$one.desc))) (result (ref (exact \$one)))
    (struct.new_default_desc \$one (local.get 0))
  )
  (func (result (ref (exact \$one)))
    (struct.new_desc \$one (i32.const 0) (ref.null none))
  )
  (func (result (ref (exact \$one)))
    (struct.new_default_desc \$one (ref.null none))
  )
  (func (result (ref (exact \$one)))
    (struct.new_desc \$one (i32.const 0) (unreachable))
  )
  (func (result (ref (exact \$one)))
    (struct.new_default_desc \$one (unreachable))
  )

  (func (param (ref null (exact \$pair.desc))) (result (ref (exact \$pair)))
    (struct.new_desc \$pair (i32.const 1) (i64.const 2) (local.get 0))
  )
  (func (param (ref null (exact \$pair.desc))) (result (ref (exact \$pair)))
    (struct.new_default_desc \$pair (local.get 0))
  )
  (func (param (ref (exact \$pair.desc))) (result (ref (exact \$pair)))
    (struct.new_desc \$pair (i32.const 1) (i64.const 2) (local.get 0))
  )
  (func (param (ref (exact \$pair.desc))) (result (ref (exact \$pair)))
    (struct.new_default_desc \$pair (local.get 0))
  )
  (func (result (ref (exact \$pair)))
    (struct.new_desc \$pair (i32.const 1) (i64.const 2) (ref.null none))
  )
  (func (result (ref (exact \$pair)))
    (struct.new_default_desc \$pair (ref.null none))
  )
  (func (result (ref (exact \$pair)))
    (struct.new_desc \$pair (i32.const 1) (i64.const 2) (unreachable))
  )
  (func (result (ref (exact \$pair)))
    (struct.new_default_desc \$pair (unreachable))
  )
)`);

// ./test/core/custom-descriptors/struct_new_desc.wast:89
let $1 = instantiate(`(module
  (rec
    (type \$a (descriptor \$b) (struct))
    (type \$b (describes \$a) (descriptor \$c) (struct))
    (type \$c (describes \$b) (descriptor \$d) (struct))
    (type \$d (describes \$c) (struct))
  )

  (global \$d (ref (exact \$d)) (struct.new \$d))
  (global \$c (ref (exact \$c)) (struct.new_desc \$c (global.get \$d)))
  (global \$b (ref (exact \$b)) (struct.new_desc \$b (global.get \$c)))
  (global \$a (ref (exact \$a)) (struct.new_desc \$a (global.get \$b)))

  (func (result (ref (exact \$a)))
    (struct.new_desc \$a
      (struct.new_desc \$b
        (struct.new_desc \$c
          (struct.new \$d)
        )
      )
    )
  )
)`);

// ./test/core/custom-descriptors/struct_new_desc.wast:113
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Missing descriptor and wrong allocation.
    (func (result anyref)
      (struct.new \$a (i32.const 0))
    )
  )`),
  `type with descriptor requires descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:127
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Missing descriptor with correct allocation.
    (func (result anyref)
      (struct.new_desc \$a (i32.const 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:141
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Wrong allocation.
    (func (result anyref)
      (struct.new \$a (i32.const 0) (ref.null none))
    )
  )`),
  `type with descriptor requires descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:155
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Missing descriptor and wrong allocation.
    (func (result anyref)
      (struct.new_default \$a)
    )
  )`),
  `type with descriptor requires descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:169
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Missing descriptor with correct allocation.
    (func (result anyref)
      (struct.new_default_desc \$a)
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:183
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Wrong allocation.
    (func (result anyref)
      (struct.new_default \$a (ref.null none))
    )
  )`),
  `type with descriptor requires descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:197
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$struct (struct (field i32)))
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor provided when allocating a type without a descriptor.
    (func (result anyref)
      (struct.new \$struct (i32.const 0) (struct.new \$b))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:212
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$struct (struct (field i32)))
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor provided and wrong allocation for a type without a descriptor.
    (func (result anyref)
      (struct.new_desc \$struct (i32.const 0) (struct.new \$b))
    )
  )`),
  `type without descriptor requires non-descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:227
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$struct (struct (field i32)))
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Wrong allocation for a type without a descriptor.
    (func (result anyref)
      (struct.new_desc \$struct (i32.const 0))
    )
  )`),
  `type without descriptor requires non-descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:242
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$struct (struct (field i32)))
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor provided when allocating a type without a descriptor.
    (func (result anyref)
      (struct.new_default \$struct (struct.new \$b))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:257
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$struct (struct (field i32)))
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor provided and wrong allocation for a type without a descriptor.
    (func (result anyref)
      (struct.new_default_desc \$struct (struct.new \$b))
    )
  )`),
  `type without descriptor requires non-descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:272
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$struct (struct (field i32)))
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Wrong allocation for a type without a descriptor.
    (func (result anyref)
      (struct.new_default_desc \$struct)
    )
  )`),
  `type without descriptor requires non-descriptor allocation`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:287
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor does not have expected type.
    (func (param (ref struct)) (result anyref)
      (struct.new_desc \$a (i32.const 0) (local.get 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:301
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Descriptor must be exact.
    (func (param (ref \$b)) (result anyref)
      (struct.new_desc \$a (i32.const 0) (local.get 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:315
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; Allocated type cannot be used as descriptor.
    (func (param (ref (exact \$a))) (result anyref)
      (struct.new_desc \$a (i32.const 0) (local.get 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:329
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
      (type \$c (descriptor \$d) (struct))
      (type \$d (describes \$c) (struct))
    )
    ;; Unrelated descriptor cannot be used as desciptor.
    (func (param (ref (exact \$d))) (result anyref)
      (struct.new_desc \$a (i32.const 0) (local.get 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:345
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct (field i32))))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct (field i32))))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Subtype descriptor cannot be used as desciptor.
    (func (param (ref (exact \$d))) (result anyref)
      (struct.new_desc \$a (i32.const 0) (local.get 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:361
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub (descriptor \$b) (struct (field i32))))
      (type \$b (sub (describes \$a) (struct)))
      (type \$c (sub \$a (descriptor \$d) (struct (field i32))))
      (type \$d (sub \$b (describes \$c) (struct)))
    )
    ;; Supertype descriptor cannot be used as desciptor.
    (func (param (ref (exact \$b))) (result anyref)
      (struct.new_desc \$c (i32.const 0) (local.get 0))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:377
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct (field i32)))
      (type \$b (describes \$a) (struct))
    )
    ;; The correct descriptor is supplied, but the fields are missing.
    (func (result anyref)
      (struct.new_desc \$a (struct.new \$b))
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:393
let $2 = instantiate(`(module
  (rec
    (type \$a (descriptor \$b) (struct))
    (type \$b (describes \$a) (struct))
  )
  (rec
    (type \$pair (descriptor \$pair.desc) (struct (field i32 i64)))
    (type \$pair.desc (describes \$pair) (struct (field f32)))
  )
  (rec
    (type \$one (descriptor \$two) (struct))
    (type \$two (describes \$one) (descriptor \$three) (struct))
    (type \$three (describes \$two) (struct))
  )

  (global \$b (export "b") (ref null (exact \$b)) (struct.new \$b))
  (global \$a (export "a") (ref (exact \$a)) (struct.new_desc \$a (global.get \$b)))

  (global \$null-b (ref null (exact \$b)) (ref.null none))

  (func (export "new-new") (result (ref (exact \$a)))
    (struct.new_desc \$a (struct.new \$b))
  )

  (func (export "new-global") (result (ref (exact \$a)))
    (struct.new_desc \$a (global.get \$b))
  )

  (func (export "new-call") (result (ref (exact \$a)))
    (struct.new_desc \$a (call \$new-b))
  )

  (func \$new-b (result (ref null (exact \$b)))
    (struct.new \$b)
  )

  (func (export "new-pair") (result (ref (exact \$pair)))
    (struct.new_desc \$pair
      (i32.const 0)
      (i64.const 1)
      (struct.new \$pair.desc
        (f32.const 2)
      )
    )
  )

  (func (export "new-chain") (result (ref (exact \$one)))
    (struct.new_desc \$one
      (struct.new_desc \$two
        (struct.new \$three)
      )
    )
  )

  (func (export "new-null") (result (ref (exact \$a)))
    (struct.new_desc \$a (ref.null none))
  )

  (func (export "new-null-global") (result (ref (exact \$a)))
    (struct.new_desc \$a (global.get \$null-b))
  )

  (func (export "new-null-call") (result (ref (exact \$a)))
    (struct.new_desc \$a (call \$null))
  )

  (func \$null (result (ref null (exact \$b)))
    (ref.null none)
  )

  (func (export "new-null-pair") (result (ref (exact \$pair)))
    (struct.new_desc \$pair
      (i32.const 0)
      (i64.const 1)
      (ref.null (exact \$pair.desc))
    )
  )

  (func (export "new-null-chain-1") (result (ref (exact \$one)))
    (struct.new_desc \$one
      (ref.null (exact \$two))
    )
  )

  (func (export "new-null-chain-2") (result (ref (exact \$one)))
    (struct.new_desc \$one
      (struct.new_desc \$two
        (ref.null (exact \$three))
      )
    )
  )
)`);

// ./test/core/custom-descriptors/struct_new_desc.wast:486
assert_return(() => get($2, `b`), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:487
assert_return(() => invoke($2, `new-new`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:488
assert_return(() => invoke($2, `new-global`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:489
assert_return(() => invoke($2, `new-call`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:490
assert_return(() => invoke($2, `new-pair`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:491
assert_return(() => invoke($2, `new-chain`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:492
assert_trap(() => invoke($2, `new-null`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:493
assert_trap(() => invoke($2, `new-null-global`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:494
assert_trap(() => invoke($2, `new-null-call`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:495
assert_trap(() => invoke($2, `new-null-pair`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:496
assert_trap(() => invoke($2, `new-null-chain-1`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:497
assert_trap(() => invoke($2, `new-null-chain-2`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:499
assert_trap(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    (global (ref (exact \$a)) (struct.new_desc \$a (ref.null none)))
  )`),
  `null descriptor reference`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:510
assert_trap(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    (global (ref (exact \$a)) (struct.new_desc \$a (ref.null (exact \$b))))
  )`),
  `null descriptor reference`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:521
assert_trap(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (describes \$a) (struct))
    )
    (global (ref null (exact \$b)) (ref.null none))
    (global (ref (exact \$a)) (struct.new_desc \$a (global.get 0)))
  )`),
  `null descriptor reference`,
);

// ./test/core/custom-descriptors/struct_new_desc.wast:535
let $3 = instantiate(`(module \$A
  (rec
    (type \$a (descriptor \$b) (struct))
    (type \$b (describes \$a) (struct))
  )

  (global (export "b") (ref null (exact \$b)) (struct.new \$b))

  (global (export "null-b") (ref null (exact \$b)) (ref.null none))

  (func (export "new-b") (result (ref null (exact \$b)))
    (struct.new \$b)
  )

  (func (export "new-null-b") (result (ref null (exact \$b)))
    (ref.null none)
  )
)`);
let $A = $3;

// ./test/core/custom-descriptors/struct_new_desc.wast:554
register($3, `A`);

// ./test/core/custom-descriptors/struct_new_desc.wast:556
let $4 = instantiate(`(module \$B
  ;; Add an extra type to make the type indices different between modules.
  (type \$other (func))
  (rec
    (type \$a (descriptor \$b) (struct))
    (type \$b (describes \$a) (struct))
  )

  (import "A" "b" (global \$b (ref null (exact \$b))))
  (import "A" "null-b" (global \$null-b (ref null (exact \$b))))
  (import "A" "new-b" (func \$new-b (result (ref null (exact \$b)))))
  (import "A" "new-null-b" (func \$new-null-b (result (ref null (exact \$b)))))

  (global (export "a") (ref (exact \$a)) (struct.new_desc \$a (global.get \$b)))

  (func (export "new-global") (result (ref (exact \$a)))
    (struct.new_desc \$a (global.get \$b))
  )

  (func (export "new-call") (result (ref (exact \$a)))
    (struct.new_desc \$a (call \$new-b))
  )

  (func (export "null-global") (result (ref (exact \$a)))
    (struct.new_desc \$a (global.get \$null-b))
  )

  (func (export "null-call") (result (ref (exact \$a)))
    (struct.new_desc \$a (call \$new-null-b))
  )
)`);
let $B = $4;

// ./test/core/custom-descriptors/struct_new_desc.wast:588
assert_return(() => get($4, `a`), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:589
assert_return(() => invoke($4, `new-global`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:590
assert_return(() => invoke($4, `new-call`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/struct_new_desc.wast:591
assert_trap(() => invoke($4, `null-global`, []), `null descriptor reference`);

// ./test/core/custom-descriptors/struct_new_desc.wast:592
assert_trap(() => invoke($4, `null-call`, []), `null descriptor reference`);
