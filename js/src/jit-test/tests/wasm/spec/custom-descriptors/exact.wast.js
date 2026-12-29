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

// ./test/core/custom-descriptors/exact.wast

// ./test/core/custom-descriptors/exact.wast:3
let $0 = instantiate(`(module
  (rec
    (type \$struct (struct (field (ref null (exact \$func)))))
    (type \$array (array (ref null (exact \$struct))))
    (type \$func (func (param (ref (exact \$struct))) (result (ref (exact \$array)))))
  )

  (global (ref null (exact 0)) (ref.null (exact \$struct)))

  (table 0 (ref null (exact \$array)))

  (elem (ref null \$func))

  (func \$f (param (ref (exact \$struct))) (result (ref (exact \$func)))
    (unreachable)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:22
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact any))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:28
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact eq))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:34
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact i31))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:40
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact struct))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:46
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact array))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:52
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact none))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:58
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact func))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:64
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact nofunc))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:70
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact extern))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:76
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact noextern))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:84
assert_malformed(
  () => instantiate(`(type (struct (field (ref (exact))))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:92
assert_malformed(
  () => instantiate(`(type (struct (field (ref exact 0)))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:100
assert_malformed(
  () => instantiate(`(type (struct (field (exact 0)))) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/exact.wast:111
let $1 = instantiate(`(module binary
  "\\00asm" "\\01\\00\\00\\00"
  "\\01"  ;; Type section id
  "\\07"  ;; Type section length
  "\\01"  ;; Types vector length
  "\\5f"  ;; Struct
  "\\01"  ;; Number of fields
  "\\64"  ;; Ref
  "\\62"  ;; Exact
  "\\00"  ;; Type index
  "\\00"  ;; Immutable
)`);

// ./test/core/custom-descriptors/exact.wast:125
let $2 = instantiate(`(module binary
  "\\00asm" "\\01\\00\\00\\00"
  "\\01"  ;; Type section id
  "\\07"  ;; Type section length
  "\\01"  ;; Types vector length
  "\\5f"  ;; Struct
  "\\01"  ;; Number of fields
  "\\63"  ;; Ref null
  "\\62"  ;; Exact
  "\\00"  ;; Type index
  "\\00"  ;; Immutable
)`);

// ./test/core/custom-descriptors/exact.wast:140
let $3 = instantiate(`(module binary
  "\\00asm" "\\01\\00\\00\\00"
  "\\01"      ;; Type section id
  "\\9a\\01"   ;; Type section length (154)
  "\\43"      ;; Types vector length (67)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 0..7: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 8..15: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 16..23: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 24..31: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 32..39: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 40..47: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 48..55: (struct)
  "\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00\\5f\\00"  ;; Types 56..63: (struct)
  "\\5f\\01\\7f\\00"                          ;; Type 64: (struct (field i32))
  "\\50\\00\\5f\\01\\64\\62\\c0\\80\\80\\80\\00\\01"  ;; Type 65: (sub (struct (field (mut (ref (exact 64))))))
  "\\4f\\01\\41\\5f\\01\\64\\62\\40\\01"           ;; Type 66: (sub final 65 (struct (field (mut (ref (exact 64))))))
)`);

// ./test/core/custom-descriptors/exact.wast:159
assert_invalid(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\0b"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\60"  ;; Func
    "\\01"  ;; Number of params
    "\\64"  ;; Ref
    "\\62"  ;; Exact
    "\\ff\\ff\\ff\\ff\\0f"  ;; Type index 0xffff_ffff (u32)
    "\\00"  ;; Number of results
  )`),
  `unknown type`,
);

// ./test/core/custom-descriptors/exact.wast:176
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\0b"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\60"  ;; Func
    "\\01"  ;; Number of params
    "\\64"  ;; Ref
    "\\62"  ;; Exact
    "\\80\\80\\80\\80\\10"  ;; Type index 2^32
    "\\00"  ;; Number of results
  )`),
  `integer too large`,
);

// ./test/core/custom-descriptors/exact.wast:193
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\0c"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\60"  ;; Func
    "\\01"  ;; Number of params
    "\\64"  ;; Ref
    "\\62"  ;; Exact
    "\\80\\80\\80\\80\\80\\00"  ;; Type index 0 in 6 bytes
    "\\00"  ;; Number of results
  )`),
  `integer representation too long`,
);

// ./test/core/custom-descriptors/exact.wast:210
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\06"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\5f"  ;; Struct
    "\\01"  ;; Number of fields
    "\\62"  ;; Exact (neither nullable nor non-nullable!)
    "\\00"  ;; Type index
    "\\00"  ;; Immutable
  )`),
  `malformed storage type`,
);

// ./test/core/custom-descriptors/exact.wast:226
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\08"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\5f"  ;; Struct
    "\\01"  ;; Number of fields
    "\\64"  ;; Ref
    "\\62"  ;; Exact
    "\\62"  ;; Exact (again!)
    "\\00"  ;; Type index
    "\\00"  ;; Immutable
  )`),
  `section size mismatch`,
);

// ./test/core/custom-descriptors/exact.wast:246
let $4 = instantiate(`(module
  (type (struct))
  (func (param (ref none)) (result (ref (exact 0)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:254
let $5 = instantiate(`(module
  (type (func))
  (func (param (ref nofunc)) (result (ref (exact 0)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:262
let $6 = instantiate(`(module
  (type (struct))
  (func (param (ref (exact 0))) (result (ref (exact 0)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:270
let $7 = instantiate(`(module
  (type (func))
  (func (param (ref (exact 0))) (result (ref (exact 0)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:278
let $8 = instantiate(`(module
  (type (struct))
  (type (struct))
  (type (struct (field (ref 0))))
  (type (struct (field (ref 1))))
  (func (param (ref (exact 2))) (result (ref (exact 3)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:289
let $9 = instantiate(`(module
  (type (struct))
  (type (struct))
  (type (func (param (ref 0))))
  (type (func (param (ref 1))))
  (func (param (ref (exact 3))) (result (ref (exact 2)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:300
let $10 = instantiate(`(module
  (type (struct))
  (func (param (ref (exact 0))) (result (ref 0))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:308
let $11 = instantiate(`(module
  (type (func))
  (func (param (ref (exact 0))) (result (ref 0))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:316
let $12 = instantiate(`(module
  (type (struct))
  (func (param (ref (exact 0))) (result (ref any))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:324
let $13 = instantiate(`(module
  (type (func))
  (func (param (ref (exact 0))) (result (ref func))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:332
let $14 = instantiate(`(module
  (type \$super (sub (struct)))
  (type \$sub (sub \$super (struct)))
  (func (param (ref (exact \$sub))) (result (ref \$super))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:341
let $15 = instantiate(`(module
  (type \$super (sub (func)))
  (type \$sub (sub \$super (func)))
  (func (param (ref (exact \$sub))) (result (ref \$super))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:350
assert_invalid(
  () => instantiate(`(module
    (type \$super (sub (struct)))
    (type \$sub (sub \$super (struct)))
    (func (param (ref \$sub)) (result (ref (exact \$super)))
      (local.get 0)
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/exact.wast:362
assert_invalid(
  () => instantiate(`(module
    (type \$super (sub (func)))
    (type \$sub (sub \$super (func)))
    (func (param (ref \$sub)) (result (ref (exact \$super)))
      (local.get 0)
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/exact.wast:374
assert_invalid(
  () => instantiate(`(module
    (type \$super (sub (struct)))
    (type \$sub (sub \$super (struct)))
    (func (param (ref (exact \$sub))) (result (ref (exact \$super)))
      (local.get 0)
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/exact.wast:386
assert_invalid(
  () => instantiate(`(module
    (type \$super (sub (func)))
    (type \$sub (sub \$super (func)))
    (func (param (ref (exact \$sub))) (result (ref (exact \$super)))
      (local.get 0)
    )
  )`),
  `type mismatch`,
);

// ./test/core/custom-descriptors/exact.wast:398
let $16 = instantiate(`(module
  (type (struct))
  (func (param (ref (exact 0))) (result (ref null (exact 0)))
    (local.get 0)
  )
)`);

// ./test/core/custom-descriptors/exact.wast:406
assert_invalid(
  () => instantiate(`(module
    (type (struct))
    (func (param (ref null (exact 0))) (result (ref (exact 0)))
      (local.get 0)
    )
  )`),
  `type mismatch`,
);
