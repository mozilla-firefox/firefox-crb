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

// ./test/core/custom-descriptors/exact-casts.wast

// ./test/core/custom-descriptors/exact-casts.wast:4
let $0 = instantiate(`(module
  (type \$super (sub (struct)))
  (type \$sub (sub \$super (struct)))

  (global \$super anyref (struct.new \$super))
  (global \$sub anyref (struct.new \$sub))

  (func \$super (result anyref) (struct.new \$super))
  (func \$sub (result anyref) (struct.new \$sub))

  (func (export "self-nullable") (result anyref)
    (ref.cast (ref null (exact \$super)) (struct.new \$super))
  )
  (func (export "self-nullable-global") (result anyref)
    (ref.cast (ref null (exact \$super)) (global.get \$super))
  )
  (func (export "self-nullable-call") (result anyref)
    (ref.cast (ref null (exact \$super)) (call \$super))
  )
  (func (export "self-nullable-null") (result anyref)
    (ref.cast (ref null (exact \$super)) (ref.null \$super))
  )

  (func (export "self-nonnullable") (result anyref)
    (ref.cast (ref (exact \$super)) (struct.new \$super))
  )
  (func (export "self-nonnullable-global") (result anyref)
    (ref.cast (ref (exact \$super)) (global.get \$super))
  )
  (func (export "self-nonnullable-call") (result anyref)
    (ref.cast (ref (exact \$super)) (call \$super))
  )
  (func (export "self-nonnullable-null") (result anyref)
    (ref.cast (ref (exact \$super)) (ref.null \$super))
  )

  (func (export "sub-nullable") (result anyref)
    (ref.cast (ref null (exact \$super)) (struct.new \$sub))
  )
  (func (export "sub-nullable-global") (result anyref)
    (ref.cast (ref null (exact \$super)) (global.get \$sub))
  )
  (func (export "sub-nullable-call") (result anyref)
    (ref.cast (ref null (exact \$super)) (call \$sub))
  )
  (func (export "sub-nullable-null") (result anyref)
    (ref.cast (ref null (exact \$super)) (ref.null \$sub))
  )

  (func (export "sub-nonnullable") (result anyref)
    (ref.cast (ref (exact \$super)) (struct.new \$sub))
  )
  (func (export "sub-nonnullable-global") (result anyref)
    (ref.cast (ref (exact \$super)) (global.get \$sub))
  )
  (func (export "sub-nonnullable-call") (result anyref)
    (ref.cast (ref (exact \$super)) (call \$sub))
  )
  (func (export "sub-nonnullable-null") (result anyref)
    (ref.cast (ref (exact \$super)) (ref.null \$sub))
  )

  (func (export "super-nullable") (result anyref)
    (ref.cast (ref null (exact \$sub)) (struct.new \$super))
  )
  (func (export "super-nullable-global") (result anyref)
    (ref.cast (ref null (exact \$sub)) (global.get \$super))
  )
  (func (export "super-nullable-call") (result anyref)
    (ref.cast (ref null (exact \$sub)) (call \$super))
  )
  (func (export "super-nullable-null") (result anyref)
    (ref.cast (ref null (exact \$sub)) (ref.null \$super))
  )

  (func (export "super-nonnullable") (result anyref)
    (ref.cast (ref (exact \$sub)) (struct.new \$super))
  )
  (func (export "super-nonnullable-global") (result anyref)
    (ref.cast (ref (exact \$sub)) (global.get \$super))
  )
  (func (export "super-nonnullable-call") (result anyref)
    (ref.cast (ref (exact \$sub)) (call \$super))
  )
  (func (export "super-nonnullable-null") (result anyref)
    (ref.cast (ref (exact \$sub)) (ref.null \$super))
  )

  (func (export "yes-br-on-cast-val")
    (block (result anyref)
      (br_on_cast 0 anyref (ref (exact \$super)) (global.get \$super))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-val")
    (block (result anyref)
      (br_on_cast 0 anyref (ref (exact \$super)) (global.get \$sub))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-null")
    (block (result anyref)
      (br_on_cast 0 anyref (ref null (exact \$super)) (ref.null none))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-null")
    (block (result anyref)
      (br_on_cast 0 anyref (ref (exact \$super)) (ref.null none))
      (return)
    )
    (unreachable)
  )

  (func (export "no-br-on-cast-fail-val")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref (exact \$super)) (global.get \$super))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-fail-val")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref (exact \$super)) (global.get \$sub))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-fail-null")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref null (exact \$super)) (ref.null none))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-fail-null")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref (exact \$super)) (ref.null none))
      (unreachable)
    )
    (return)
  )

  (func (export "yes-ref-test-val") (result i32)
    (ref.test (ref (exact \$super)) (global.get \$super))
  )
  (func (export "no-ref-test-val") (result i32)
    (ref.test (ref (exact \$super)) (global.get \$sub))
  )
  (func (export "yes-ref-test-null") (result i32)
    (ref.test (ref null (exact \$super)) (ref.null none))
  )
  (func (export "no-ref-test-null") (result i32)
    (ref.test (ref (exact \$super)) (ref.null none))
  )
)`);

// ./test/core/custom-descriptors/exact-casts.wast:170
assert_return(() => invoke($0, `self-nullable`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/exact-casts.wast:171
assert_return(() => invoke($0, `self-nullable-global`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/exact-casts.wast:172
assert_return(() => invoke($0, `self-nullable-call`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/exact-casts.wast:173
assert_return(() => invoke($0, `self-nullable-null`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:175
assert_return(() => invoke($0, `self-nonnullable`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/exact-casts.wast:176
assert_return(() => invoke($0, `self-nonnullable-global`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/exact-casts.wast:177
assert_return(() => invoke($0, `self-nonnullable-call`, []), [new RefWithType('structref')]);

// ./test/core/custom-descriptors/exact-casts.wast:178
assert_trap(() => invoke($0, `self-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:180
assert_trap(() => invoke($0, `sub-nullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:181
assert_trap(() => invoke($0, `sub-nullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:182
assert_trap(() => invoke($0, `sub-nullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:183
assert_return(() => invoke($0, `sub-nullable-null`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:185
assert_trap(() => invoke($0, `sub-nonnullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:186
assert_trap(() => invoke($0, `sub-nonnullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:187
assert_trap(() => invoke($0, `sub-nonnullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:188
assert_trap(() => invoke($0, `sub-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:190
assert_trap(() => invoke($0, `super-nullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:191
assert_trap(() => invoke($0, `super-nullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:192
assert_trap(() => invoke($0, `super-nullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:193
assert_return(() => invoke($0, `super-nullable-null`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:195
assert_trap(() => invoke($0, `super-nonnullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:196
assert_trap(() => invoke($0, `super-nonnullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:197
assert_trap(() => invoke($0, `super-nonnullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:198
assert_trap(() => invoke($0, `super-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:200
assert_return(() => invoke($0, `yes-br-on-cast-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:201
assert_return(() => invoke($0, `no-br-on-cast-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:202
assert_return(() => invoke($0, `yes-br-on-cast-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:203
assert_return(() => invoke($0, `no-br-on-cast-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:205
assert_return(() => invoke($0, `no-br-on-cast-fail-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:206
assert_return(() => invoke($0, `yes-br-on-cast-fail-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:207
assert_return(() => invoke($0, `no-br-on-cast-fail-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:208
assert_return(() => invoke($0, `yes-br-on-cast-fail-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:210
assert_return(() => invoke($0, `yes-ref-test-val`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-casts.wast:211
assert_return(() => invoke($0, `no-ref-test-val`, []), [value("i32", 0)]);

// ./test/core/custom-descriptors/exact-casts.wast:212
assert_return(() => invoke($0, `yes-ref-test-null`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-casts.wast:213
assert_return(() => invoke($0, `no-ref-test-null`, []), [value("i32", 0)]);

// ./test/core/custom-descriptors/exact-casts.wast:216
let $1 = instantiate(`(module
  (type \$super (sub (array i8)))
  (type \$sub (sub \$super (array i8)))

  (global \$super anyref (array.new_fixed \$super 0))
  (global \$sub anyref (array.new_fixed \$sub 0))

  (func \$super (result anyref) (array.new_fixed \$super 0))
  (func \$sub (result anyref) (array.new_fixed \$sub 0))

  (func (export "self-nullable") (result anyref)
    (ref.cast (ref null (exact \$super)) (array.new_fixed \$super 0))
  )
  (func (export "self-nullable-global") (result anyref)
    (ref.cast (ref null (exact \$super)) (global.get \$super))
  )
  (func (export "self-nullable-call") (result anyref)
    (ref.cast (ref null (exact \$super)) (call \$super))
  )
  (func (export "self-nullable-null") (result anyref)
    (ref.cast (ref null (exact \$super)) (ref.null \$super))
  )

  (func (export "self-nonnullable") (result anyref)
    (ref.cast (ref (exact \$super)) (array.new_fixed \$super 0))
  )
  (func (export "self-nonnullable-global") (result anyref)
    (ref.cast (ref (exact \$super)) (global.get \$super))
  )
  (func (export "self-nonnullable-call") (result anyref)
    (ref.cast (ref (exact \$super)) (call \$super))
  )
  (func (export "self-nonnullable-null") (result anyref)
    (ref.cast (ref (exact \$super)) (ref.null \$super))
  )

  (func (export "sub-nullable") (result anyref)
    (ref.cast (ref null (exact \$super)) (array.new_fixed \$sub 0))
  )
  (func (export "sub-nullable-global") (result anyref)
    (ref.cast (ref null (exact \$super)) (global.get \$sub))
  )
  (func (export "sub-nullable-call") (result anyref)
    (ref.cast (ref null (exact \$super)) (call \$sub))
  )
  (func (export "sub-nullable-null") (result anyref)
    (ref.cast (ref null (exact \$super)) (ref.null \$sub))
  )

  (func (export "sub-nonnullable") (result anyref)
    (ref.cast (ref (exact \$super)) (array.new_fixed \$sub 0))
  )
  (func (export "sub-nonnullable-global") (result anyref)
    (ref.cast (ref (exact \$super)) (global.get \$sub))
  )
  (func (export "sub-nonnullable-call") (result anyref)
    (ref.cast (ref (exact \$super)) (call \$sub))
  )
  (func (export "sub-nonnullable-null") (result anyref)
    (ref.cast (ref (exact \$super)) (ref.null \$sub))
  )

  (func (export "super-nullable") (result anyref)
    (ref.cast (ref null (exact \$sub)) (array.new_fixed \$super 0))
  )
  (func (export "super-nullable-global") (result anyref)
    (ref.cast (ref null (exact \$sub)) (global.get \$super))
  )
  (func (export "super-nullable-call") (result anyref)
    (ref.cast (ref null (exact \$sub)) (call \$super))
  )
  (func (export "super-nullable-null") (result anyref)
    (ref.cast (ref null (exact \$sub)) (ref.null \$super))
  )

  (func (export "super-nonnullable") (result anyref)
    (ref.cast (ref (exact \$sub)) (array.new_fixed \$super 0))
  )
  (func (export "super-nonnullable-global") (result anyref)
    (ref.cast (ref (exact \$sub)) (global.get \$super))
  )
  (func (export "super-nonnullable-call") (result anyref)
    (ref.cast (ref (exact \$sub)) (call \$super))
  )
  (func (export "super-nonnullable-null") (result anyref)
    (ref.cast (ref (exact \$sub)) (ref.null \$super))
  )

  (func (export "yes-br-on-cast-val")
    (block (result anyref)
      (br_on_cast 0 anyref (ref (exact \$super)) (global.get \$super))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-val")
    (block (result anyref)
      (br_on_cast 0 anyref (ref (exact \$super)) (global.get \$sub))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-null")
    (block (result anyref)
      (br_on_cast 0 anyref (ref null (exact \$super)) (ref.null none))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-null")
    (block (result anyref)
      (br_on_cast 0 anyref (ref (exact \$super)) (ref.null none))
      (return)
    )
    (unreachable)
  )

  (func (export "no-br-on-cast-fail-val")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref (exact \$super)) (global.get \$super))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-fail-val")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref (exact \$super)) (global.get \$sub))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-fail-null")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref null (exact \$super)) (ref.null none))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-fail-null")
    (block (result anyref)
      (br_on_cast_fail 0 anyref (ref (exact \$super)) (ref.null none))
      (unreachable)
    )
    (return)
  )

  (func (export "yes-ref-test-val") (result i32)
    (ref.test (ref (exact \$super)) (global.get \$super))
  )
  (func (export "no-ref-test-val") (result i32)
    (ref.test (ref (exact \$super)) (global.get \$sub))
  )
  (func (export "yes-ref-test-null") (result i32)
    (ref.test (ref null (exact \$super)) (ref.null none))
  )
  (func (export "no-ref-test-null") (result i32)
    (ref.test (ref (exact \$super)) (ref.null none))
  )
)`);

// ./test/core/custom-descriptors/exact-casts.wast:382
assert_return(() => invoke($1, `self-nullable`, []), [new RefWithType('arrayref')]);

// ./test/core/custom-descriptors/exact-casts.wast:383
assert_return(() => invoke($1, `self-nullable-global`, []), [new RefWithType('arrayref')]);

// ./test/core/custom-descriptors/exact-casts.wast:384
assert_return(() => invoke($1, `self-nullable-call`, []), [new RefWithType('arrayref')]);

// ./test/core/custom-descriptors/exact-casts.wast:385
assert_return(() => invoke($1, `self-nullable-null`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:387
assert_return(() => invoke($1, `self-nonnullable`, []), [new RefWithType('arrayref')]);

// ./test/core/custom-descriptors/exact-casts.wast:388
assert_return(() => invoke($1, `self-nonnullable-global`, []), [new RefWithType('arrayref')]);

// ./test/core/custom-descriptors/exact-casts.wast:389
assert_return(() => invoke($1, `self-nonnullable-call`, []), [new RefWithType('arrayref')]);

// ./test/core/custom-descriptors/exact-casts.wast:390
assert_trap(() => invoke($1, `self-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:392
assert_trap(() => invoke($1, `sub-nullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:393
assert_trap(() => invoke($1, `sub-nullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:394
assert_trap(() => invoke($1, `sub-nullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:395
assert_return(() => invoke($1, `sub-nullable-null`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:397
assert_trap(() => invoke($1, `sub-nonnullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:398
assert_trap(() => invoke($1, `sub-nonnullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:399
assert_trap(() => invoke($1, `sub-nonnullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:400
assert_trap(() => invoke($1, `sub-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:402
assert_trap(() => invoke($1, `super-nullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:403
assert_trap(() => invoke($1, `super-nullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:404
assert_trap(() => invoke($1, `super-nullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:405
assert_return(() => invoke($1, `super-nullable-null`, []), [value('nullref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:407
assert_trap(() => invoke($1, `super-nonnullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:408
assert_trap(() => invoke($1, `super-nonnullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:409
assert_trap(() => invoke($1, `super-nonnullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:410
assert_trap(() => invoke($1, `super-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:412
assert_return(() => invoke($1, `yes-br-on-cast-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:413
assert_return(() => invoke($1, `no-br-on-cast-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:414
assert_return(() => invoke($1, `yes-br-on-cast-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:415
assert_return(() => invoke($1, `no-br-on-cast-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:417
assert_return(() => invoke($1, `no-br-on-cast-fail-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:418
assert_return(() => invoke($1, `yes-br-on-cast-fail-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:419
assert_return(() => invoke($1, `no-br-on-cast-fail-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:420
assert_return(() => invoke($1, `yes-br-on-cast-fail-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:422
assert_return(() => invoke($1, `yes-ref-test-val`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-casts.wast:423
assert_return(() => invoke($1, `no-ref-test-val`, []), [value("i32", 0)]);

// ./test/core/custom-descriptors/exact-casts.wast:424
assert_return(() => invoke($1, `yes-ref-test-null`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-casts.wast:425
assert_return(() => invoke($1, `no-ref-test-null`, []), [value("i32", 0)]);

// ./test/core/custom-descriptors/exact-casts.wast:428
let $2 = instantiate(`(module
  (type \$super (sub (func (result funcref))))
  (type \$sub (sub \$super (func (result funcref))))

  (global \$super funcref (ref.func \$super))
  (global \$sub funcref (ref.func \$sub))

  (func \$super (type \$super) (ref.func \$super))
  (func \$sub (type \$sub) (ref.func \$sub))

  (func (export "self-nullable") (result funcref)
    (ref.cast (ref null (exact \$super)) (ref.func \$super))
  )
  (func (export "self-nullable-global") (result funcref)
    (ref.cast (ref null (exact \$super)) (global.get \$super))
  )
  (func (export "self-nullable-call") (result funcref)
    (ref.cast (ref null (exact \$super)) (call \$super))
  )
  (func (export "self-nullable-null") (result funcref)
    (ref.cast (ref null (exact \$super)) (ref.null \$super))
  )

  (func (export "self-nonnullable") (result funcref)
    (ref.cast (ref (exact \$super)) (ref.func \$super))
  )
  (func (export "self-nonnullable-global") (result funcref)
    (ref.cast (ref (exact \$super)) (global.get \$super))
  )
  (func (export "self-nonnullable-call") (result funcref)
    (ref.cast (ref (exact \$super)) (call \$super))
  )
  (func (export "self-nonnullable-null") (result funcref)
    (ref.cast (ref (exact \$super)) (ref.null \$super))
  )

  (func (export "sub-nullable") (result funcref)
    (ref.cast (ref null (exact \$super)) (ref.func \$sub))
  )
  (func (export "sub-nullable-global") (result funcref)
    (ref.cast (ref null (exact \$super)) (global.get \$sub))
  )
  (func (export "sub-nullable-call") (result funcref)
    (ref.cast (ref null (exact \$super)) (call \$sub))
  )
  (func (export "sub-nullable-null") (result funcref)
    (ref.cast (ref null (exact \$super)) (ref.null \$sub))
  )

  (func (export "sub-nonnullable") (result funcref)
    (ref.cast (ref (exact \$super)) (ref.func \$sub))
  )
  (func (export "sub-nonnullable-global") (result funcref)
    (ref.cast (ref (exact \$super)) (global.get \$sub))
  )
  (func (export "sub-nonnullable-call") (result funcref)
    (ref.cast (ref (exact \$super)) (call \$sub))
  )
  (func (export "sub-nonnullable-null") (result funcref)
    (ref.cast (ref (exact \$super)) (ref.null \$sub))
  )

  (func (export "super-nullable") (result funcref)
    (ref.cast (ref null (exact \$sub)) (ref.func \$super))
  )
  (func (export "super-nullable-global") (result funcref)
    (ref.cast (ref null (exact \$sub)) (global.get \$super))
  )
  (func (export "super-nullable-call") (result funcref)
    (ref.cast (ref null (exact \$sub)) (call \$super))
  )
  (func (export "super-nullable-null") (result funcref)
    (ref.cast (ref null (exact \$sub)) (ref.null \$super))
  )

  (func (export "super-nonnullable") (result funcref)
    (ref.cast (ref (exact \$sub)) (ref.func \$super))
  )
  (func (export "super-nonnullable-global") (result funcref)
    (ref.cast (ref (exact \$sub)) (global.get \$super))
  )
  (func (export "super-nonnullable-call") (result funcref)
    (ref.cast (ref (exact \$sub)) (call \$super))
  )
  (func (export "super-nonnullable-null") (result funcref)
    (ref.cast (ref (exact \$sub)) (ref.null \$super))
  )

  (func (export "yes-br-on-cast-val")
    (block (result funcref)
      (br_on_cast 0 funcref (ref (exact \$super)) (global.get \$super))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-val")
    (block (result funcref)
      (br_on_cast 0 funcref (ref (exact \$super)) (global.get \$sub))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-null")
    (block (result funcref)
      (br_on_cast 0 funcref (ref null (exact \$super)) (ref.null nofunc))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-null")
    (block (result funcref)
      (br_on_cast 0 funcref (ref (exact \$super)) (ref.null nofunc))
      (return)
    )
    (unreachable)
  )

  (func (export "no-br-on-cast-fail-val")
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref (exact \$super)) (global.get \$super))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-fail-val")
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref (exact \$super)) (global.get \$sub))
      (unreachable)
    )
    (return)
  )

  (func (export "no-br-on-cast-fail-null")
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref null (exact \$super)) (ref.null nofunc))
      (return)
    )
    (unreachable)
  )

  (func (export "yes-br-on-cast-fail-null")
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref (exact \$super)) (ref.null nofunc))
      (unreachable)
    )
    (return)
  )

  (func (export "yes-ref-test-val") (result i32)
    (ref.test (ref (exact \$super)) (global.get \$super))
  )
  (func (export "no-ref-test-val") (result i32)
    (ref.test (ref (exact \$super)) (global.get \$sub))
  )
  (func (export "yes-ref-test-null") (result i32)
    (ref.test (ref null (exact \$super)) (ref.null nofunc))
  )
  (func (export "no-ref-test-null") (result i32)
    (ref.test (ref (exact \$super)) (ref.null nofunc))
  )
)`);

// ./test/core/custom-descriptors/exact-casts.wast:594
assert_return(() => invoke($2, `self-nullable`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-casts.wast:595
assert_return(() => invoke($2, `self-nullable-global`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-casts.wast:596
assert_return(() => invoke($2, `self-nullable-call`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-casts.wast:597
assert_return(() => invoke($2, `self-nullable-null`, []), [value('nullfuncref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:599
assert_return(() => invoke($2, `self-nonnullable`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-casts.wast:600
assert_return(() => invoke($2, `self-nonnullable-global`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-casts.wast:601
assert_return(() => invoke($2, `self-nonnullable-call`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-casts.wast:602
assert_trap(() => invoke($2, `self-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:604
assert_trap(() => invoke($2, `sub-nullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:605
assert_trap(() => invoke($2, `sub-nullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:606
assert_trap(() => invoke($2, `sub-nullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:607
assert_return(() => invoke($2, `sub-nullable-null`, []), [value('nullfuncref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:609
assert_trap(() => invoke($2, `sub-nonnullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:610
assert_trap(() => invoke($2, `sub-nonnullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:611
assert_trap(() => invoke($2, `sub-nonnullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:612
assert_trap(() => invoke($2, `sub-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:614
assert_trap(() => invoke($2, `super-nullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:615
assert_trap(() => invoke($2, `super-nullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:616
assert_trap(() => invoke($2, `super-nullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:617
assert_return(() => invoke($2, `super-nullable-null`, []), [value('nullfuncref', null)]);

// ./test/core/custom-descriptors/exact-casts.wast:619
assert_trap(() => invoke($2, `super-nonnullable`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:620
assert_trap(() => invoke($2, `super-nonnullable-global`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:621
assert_trap(() => invoke($2, `super-nonnullable-call`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:622
assert_trap(() => invoke($2, `super-nonnullable-null`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-casts.wast:624
assert_return(() => invoke($2, `yes-br-on-cast-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:625
assert_return(() => invoke($2, `no-br-on-cast-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:626
assert_return(() => invoke($2, `yes-br-on-cast-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:627
assert_return(() => invoke($2, `no-br-on-cast-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:629
assert_return(() => invoke($2, `no-br-on-cast-fail-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:630
assert_return(() => invoke($2, `yes-br-on-cast-fail-val`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:631
assert_return(() => invoke($2, `no-br-on-cast-fail-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:632
assert_return(() => invoke($2, `yes-br-on-cast-fail-null`, []), []);

// ./test/core/custom-descriptors/exact-casts.wast:634
assert_return(() => invoke($2, `yes-ref-test-val`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-casts.wast:635
assert_return(() => invoke($2, `no-ref-test-val`, []), [value("i32", 0)]);

// ./test/core/custom-descriptors/exact-casts.wast:636
assert_return(() => invoke($2, `yes-ref-test-null`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-casts.wast:637
assert_return(() => invoke($2, `no-ref-test-null`, []), [value("i32", 0)]);
