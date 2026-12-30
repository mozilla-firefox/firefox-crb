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

// ./test/core/custom-descriptors/exact-func-import.wast

// ./test/core/custom-descriptors/exact-func-import.wast:1
let _anon_0 = module(`(module
  (type \$f (func))
  (import "" "" (func \$1 (exact (type 0))))
  ;; (import "" "" (func \$2 (exact (type \$f) (param) (result)))) ;; TODO: parser support
  (import "" "" (func \$2 (exact (type \$f))))
  (import "" "" (func \$3 (exact (type 1)))) ;; Implicitly defined next
  (import "" "" (func \$4 (exact (param i32) (result i64))))

  (func \$5 (import "" "") (exact (type 0)))
  ;; (func \$6 (import "" "") (exact (type \$f) (param) (result))) ;; TODO: parser support
  (func \$6 (import "" "") (exact (type \$f)))
  ;; (func \$7 (import "" "") (exact (type 2))) ;; Implicitly defined next
  ;; (func \$8 (import "" "") (exact (param i64) (result i32))) ;; TODO: parser support

  (global (ref (exact \$f)) (ref.func \$1))
  (global (ref (exact \$f)) (ref.func \$2))
  (global (ref (exact 1)) (ref.func \$3))
  (global (ref (exact 1)) (ref.func \$4))
  (global (ref (exact \$f)) (ref.func \$5))
  (global (ref (exact \$f)) (ref.func \$6))
  ;; (global (ref (exact 2)) (ref.func \$7))
  ;; (global (ref (exact 2)) (ref.func \$8))
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:27
assert_invalid(
  () => instantiate(`(module
    (type \$f (func))
    (import "" "" (func \$1 (type \$f)))
    (global (ref (exact \$f)) (ref.func \$1))
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/exact-func-import.wast:36
assert_invalid(
  () => instantiate(`(module
    (type \$f (func))
    (import "" "" (func \$1 (type \$f)))
    (elem declare func \$1)
    (func (result (ref (exact \$f)))
      (ref.func \$1)
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/exact-func-import.wast:50
let _anon_49 = module(`(module
  (type \$f (func))
  (import "" "" (func \$1 (type \$f)))
  (global (ref \$f) (ref.func \$1))
  (func (result (ref \$f))
    (ref.func \$1)
  )
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:60
let $0 = instantiate(`(module \$A
  (type \$f (func))
  (func (export "f") (type \$f))
)`);
let $A = $0;

// ./test/core/custom-descriptors/exact-func-import.wast:64
register($0, `A`);

// ./test/core/custom-descriptors/exact-func-import.wast:67
let $1 = instantiate(`(module \$B
  (type \$f (func))
  ;; (func (import "A" "f") (export "f") (type \$f))
  (func (import "A" "f") (type \$f))
  (export "f" (func 0))
)`);
let $B = $1;

// ./test/core/custom-descriptors/exact-func-import.wast:73
register($1, `B`);

// ./test/core/custom-descriptors/exact-func-import.wast:76
let $2 = instantiate(`(module
  (type \$f (func))
  (import "A" "f" (func (exact (type \$f))))
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:83
let $3 = instantiate(`(module
  (type \$f (func))
  (import "B" "f" (func (exact (type \$f))))
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:90
let $4 = instantiate(`(module
  (type \$f (func))
  (import "A" "f" (func \$1 (type \$f)))
  (elem declare func \$1)
  (func (export "exact-test") (result i32)
    (ref.test (ref (exact \$f)) (ref.func \$1))
  )
  (func (export "exact-cast") (result (ref (exact \$f)))
    (ref.cast (ref (exact \$f)) (ref.func \$1))
  )
  (func (export "exact-br-on-cast") (result funcref)
    (br_on_cast 0 funcref (ref (exact \$f)) (ref.func \$1))
    (unreachable)
  )
  (func (export "exact-br-on-cast-fail") (result funcref)
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref (exact \$f)) (ref.func \$1))
      (return)
    )
    (unreachable)
  )
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:113
assert_return(() => invoke($4, `exact-test`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-func-import.wast:114
assert_return(() => invoke($4, `exact-cast`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-func-import.wast:115
assert_return(() => invoke($4, `exact-br-on-cast`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-func-import.wast:116
assert_return(() => invoke($4, `exact-br-on-cast-fail`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-func-import.wast:119
let $5 = instantiate(`(module \$C
  (type \$super (sub (func)))
  (type \$sub (sub \$super (func)))
  (func (export "f") (type \$sub))
  (func (export "g") (type \$super))
)`);
let $C = $5;

// ./test/core/custom-descriptors/exact-func-import.wast:125
register($5, `C`);

// ./test/core/custom-descriptors/exact-func-import.wast:128
assert_unlinkable(
  () => instantiate(`(module
    (type \$super (sub (func)))
    (type \$sub (sub \$super (func)))
    (import "C" "f" (func (exact (type \$super))))
  )`),
  `incompatible import type`,
);

// ./test/core/custom-descriptors/exact-func-import.wast:138
let $6 = instantiate(`(module \$D
  (type \$super (sub (func)))
  (type \$sub (sub \$super (func)))
  (import "C" "f" (func (type \$super)))
  (export "f" (func 0))
)`);
let $D = $6;

// ./test/core/custom-descriptors/exact-func-import.wast:144
register($6, `D`);

// ./test/core/custom-descriptors/exact-func-import.wast:147
let $7 = instantiate(`(module
  (type \$super (sub (func)))
  (type \$sub (sub \$super (func)))
  (import "D" "f" (func (exact (type \$sub))))
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:155
let $8 = instantiate(`(module
  (type \$super (sub (func)))
  (type \$sub (sub \$super (func)))
  (import "C" "f" (func \$1 (type \$super)))
  (elem declare func \$1)
  (func (export "exact-test") (result i32)
    (ref.test (ref (exact \$sub)) (ref.func \$1))
  )
  (func (export "exact-cast") (result (ref (exact \$sub)))
    (ref.cast (ref (exact \$sub)) (ref.func \$1))
  )
  (func (export "exact-br-on-cast") (result funcref)
    (br_on_cast 0 funcref (ref (exact \$sub)) (ref.func \$1))
    (unreachable)
  )
  (func (export "exact-br-on-cast-fail") (result funcref)
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref (exact \$sub)) (ref.func \$1))
      (return)
    )
    (unreachable)
  )
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:179
assert_return(() => invoke($8, `exact-test`, []), [value("i32", 1)]);

// ./test/core/custom-descriptors/exact-func-import.wast:180
assert_return(() => invoke($8, `exact-cast`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-func-import.wast:181
assert_return(() => invoke($8, `exact-br-on-cast`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-func-import.wast:182
assert_return(() => invoke($8, `exact-br-on-cast-fail`, []), [new RefWithType('funcref')]);

// ./test/core/custom-descriptors/exact-func-import.wast:186
let $9 = instantiate(`(module
  (type \$super (sub (func)))
  (type \$sub (sub \$super (func)))
  (import "C" "g" (func \$1 (type \$super)))
  (elem declare func \$1)
  (func (export "exact-test") (result i32)
    (ref.test (ref (exact \$sub)) (ref.func \$1))
  )
  (func (export "exact-cast") (result (ref (exact \$sub)))
    (ref.cast (ref (exact \$sub)) (ref.func \$1))
  )
  (func (export "exact-br-on-cast") (result funcref)
    (br_on_cast 0 funcref (ref (exact \$sub)) (ref.func \$1))
    (unreachable)
  )
  (func (export "exact-br-on-cast-fail") (result funcref)
    (block (result funcref)
      (br_on_cast_fail 0 funcref (ref (exact \$sub)) (ref.func \$1))
      (return)
    )
    (unreachable)
  )
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:210
assert_return(() => invoke($9, `exact-test`, []), [value("i32", 0)]);

// ./test/core/custom-descriptors/exact-func-import.wast:211
assert_trap(() => invoke($9, `exact-cast`, []), `cast failure`);

// ./test/core/custom-descriptors/exact-func-import.wast:212
assert_trap(() => invoke($9, `exact-br-on-cast`, []), `unreachable`);

// ./test/core/custom-descriptors/exact-func-import.wast:213
assert_trap(() => invoke($9, `exact-br-on-cast-fail`, []), `unreachable`);

// ./test/core/custom-descriptors/exact-func-import.wast:219
let _anon_218 = module(`(module binary
  "\\00asm" "\\01\\00\\00\\00"
  "\\01"  ;; Type section id
  "\\04"  ;; Type section length
  "\\01"  ;; Types vector length
  "\\60"  ;; Function
  "\\00"  ;; Number of params
  "\\00"  ;; Number of results
  "\\02"  ;; Import section id
  "\\05"  ;; Import section length
  "\\01"  ;; Import vector length
  "\\00"  ;; Module name length
  "\\00"  ;; Base name length
  "\\20"  ;; Exact function
  "\\00"  ;; Type index
)`);

// ./test/core/custom-descriptors/exact-func-import.wast:237
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\04"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\60"  ;; Function
    "\\00"  ;; Number of params
    "\\00"  ;; Number of results
    "\\03"  ;; Function section id
    "\\02"  ;; Function section length
    "\\01"  ;; Function vector length
    "\\00"  ;; Type index
    "\\07"  ;; Export section id
    "\\04"  ;; Export section length
    "\\01"  ;; Export vector length
    "\\00"  ;; Name length
    "\\20"  ;; Exact func (malformed)
    "\\00"  ;; Function index
    "\\0a"  ;; Code section
    "\\04"  ;; Code section length
    "\\01"  ;; Code vector length
    "\\02"  ;; Function length
    "\\00"  ;; Type index
    "\\0b"  ;; End
  )`),
  `malformed export kind`,
);
