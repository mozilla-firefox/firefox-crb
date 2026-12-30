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

// ./test/core/custom-descriptors/descriptors.wast

// ./test/core/custom-descriptors/descriptors.wast:3
let $0 = instantiate(`(module
  (rec
    (type (descriptor 1) (struct))
    (type (describes 0) (struct))
  )
  (rec
    (type \$a (descriptor \$b) (struct))
    (type \$b (describes \$a) (struct))
  )
  (rec
    (type \$c (sub (descriptor \$d) (struct)))
    (type \$d (sub (describes \$c) (struct)))
  )
  (rec
    (type \$e (sub final (descriptor \$f) (struct)))
    (type \$f (sub final (describes \$e) (struct)))
  )
  (rec
    (type \$g (sub \$c (descriptor \$h) (struct)))
    (type \$h (sub \$d (describes \$g) (struct)))
  )
  (rec
    (type \$i (sub final \$g (descriptor \$j) (struct (field i32))))
    (type \$j (sub final \$h (describes \$i) (struct (field f32))))
  )
  (rec
    (type \$k (descriptor \$l) (struct))
    (type \$l (describes \$k) (descriptor \$m) (struct))
    (type \$m (describes \$l) (struct))
  )
)`);

// ./test/core/custom-descriptors/descriptors.wast:37
assert_malformed(
  () => instantiate(`(rec   (type \$a (descriptor \$b) (struct))   (type \$b (descriptor \$c) (describes \$a) (struct))   (type \$c (describes \$b) (struct)) ) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/descriptors.wast:49
assert_malformed(
  () => instantiate(`(rec   (type \$a (descriptor \$b) (descriptor \$b) (struct))   (type \$b (describes \$a) (struct)) ) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/descriptors.wast:60
assert_malformed(
  () => instantiate(`(rec   (type \$a (descriptor \$b) (struct))   (type \$b (describes \$a) (describes \$a) (struct)) ) `),
  `unexpected token`,
);

// ./test/core/custom-descriptors/descriptors.wast:72
assert_invalid(
  () => instantiate(`(module
    (type (descriptor 1) (struct))
  )`),
  `descriptor type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:79
assert_invalid(
  () => instantiate(`(module
    (type (describes 1) (struct))
  )`),
  `described type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:86
assert_invalid(
  () => instantiate(`(module
    (type (descriptor 1) (struct))
    (type (struct))
  )`),
  `descriptor type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:94
assert_invalid(
  () => instantiate(`(module
    (type (describes 1) (struct))
    (type (struct))
  )`),
  `described type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:102
assert_invalid(
  () => instantiate(`(module
    (type (struct))
    (type (descriptor 0) (struct))
  )`),
  `descriptor type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:110
assert_invalid(
  () => instantiate(`(module
    (type (struct))
    (type (describes 0) (struct))
  )`),
  `described type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:118
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (struct))
      (type (struct))
    )
  )`),
  `type is not described by its descriptor`,
);

// ./test/core/custom-descriptors/descriptors.wast:128
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (struct))
      (type (describes 0) (struct))
    )
  )`),
  `described type is not described by descriptor`,
);

// ./test/core/custom-descriptors/descriptors.wast:138
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (describes 1) (struct))
      (type (descriptor 0) (struct))
    )
  )`),
  `forward use of described type`,
);

// ./test/core/custom-descriptors/descriptors.wast:148
assert_invalid(
  () => instantiate(`(module
    (type (describes 0) (descriptor 0) (struct))
  )`),
  `forward use of described type`,
);

// ./test/core/custom-descriptors/descriptors.wast:155
assert_invalid(
  () => instantiate(`(module
    (type (descriptor 1) (struct))
    (type (describes 0) (struct))
  )`),
  `descriptor type is outside rec group`,
);

// ./test/core/custom-descriptors/descriptors.wast:163
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (func))
      (type (describes 0) (struct))
    )
  )`),
  `descriptor type must be a struct`,
);

// ./test/core/custom-descriptors/descriptors.wast:173
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (struct))
      (type (describes 0) (func))
    )
  )`),
  `described type must be a struct`,
);

// ./test/core/custom-descriptors/descriptors.wast:183
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (func))
      (type (describes 0) (func))
    )
  )`),
  `descriptor type must be a struct`,
);

// ./test/core/custom-descriptors/descriptors.wast:193
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (array i8))
      (type (describes 0) (struct))
    )
  )`),
  `descriptor type must be a struct`,
);

// ./test/core/custom-descriptors/descriptors.wast:203
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (struct))
      (type (describes 0) (array i8))
    )
  )`),
  `described type must be a struct`,
);

// ./test/core/custom-descriptors/descriptors.wast:213
assert_invalid(
  () => instantiate(`(module
    (rec
      (type (descriptor 1) (array i8))
      (type (describes 0) (array i8))
    )
  )`),
  `descriptor type must be a struct`,
);

// ./test/core/custom-descriptors/descriptors.wast:224
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (sub final (descriptor \$b) (struct)))
      (type \$b (sub (describes \$a) (struct)))
    )
  )`),
  `descriptor and described types have mismatched finality`,
);

// ./test/core/custom-descriptors/descriptors.wast:233
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$x (sub (descriptor \$y) (struct)))
      (type \$y (sub final (describes \$x) (struct)))
    )
  )`),
  `descriptor and described types have mismatched finality`,
);

// ./test/core/custom-descriptors/descriptors.wast:242
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$a (descriptor \$b) (struct))
      (type \$b (sub (describes \$a) (struct)))
    )
  )`),
  `descriptor and described types have mismatched finality`,
);

// ./test/core/custom-descriptors/descriptors.wast:251
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$x (sub (descriptor \$y) (struct)))
      (type \$y (describes \$x) (struct))
    )
  )`),
  `descriptor and described types have mismatched finality`,
);

// ./test/core/custom-descriptors/descriptors.wast:263
let $1 = instantiate(`(module
  (rec
    (type \$A (sub (descriptor \$A.desc) (struct)))
    (type \$A.desc (sub (describes \$A) (struct)))
    (type \$B (sub \$A (descriptor \$B.desc) (struct)))
    (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
  )
)`);

// ./test/core/custom-descriptors/descriptors.wast:272
let $2 = instantiate(`(module
  (rec
    (type \$A (sub (descriptor \$A.desc) (struct)))
    (type \$B (sub \$A (descriptor \$B.desc) (struct)))
    (type \$A.desc (sub (describes \$A) (struct)))
    (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
  )
)`);

// ./test/core/custom-descriptors/descriptors.wast:281
let $3 = instantiate(`(module
  (rec
    (type \$A (sub (descriptor \$A.desc) (struct)))
    (type \$A.desc (sub (describes \$A) (struct)))
  )
  (rec
    (type \$B (sub \$A (descriptor \$B.desc) (struct)))
    (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
  )
)`);

// ./test/core/custom-descriptors/descriptors.wast:292
let $4 = instantiate(`(module
  (rec
    (type \$A1 (sub (descriptor \$A1.desc) (struct)))
    (type \$A1.desc (sub (describes \$A1) (struct)))
  )
  (rec
    (type \$A2 (sub (descriptor \$A2.desc) (struct)))
    (type \$A2.desc (sub (describes \$A2) (struct)))
  )
  (rec
    (type \$B (sub \$A1 (descriptor \$B.desc) (struct)))
    (type \$B.desc (sub \$A2.desc (describes \$B) (struct)))
  )
)`);

// ./test/core/custom-descriptors/descriptors.wast:309
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct)))
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub (describes \$B) (struct)))
    )
  )`),
  `sub type 1 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:319
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct)))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub (describes \$B) (struct)))
    )
  )`),
  `sub type 1 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:333
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
      (type \$B (sub \$A (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:343
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B (sub \$A (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:359
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A.desc (sub (struct)))
      (type \$B (sub (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:369
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A.desc (sub (struct)))
    )
    (rec
      (type \$B (sub (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:384
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
      (type \$B.desc (sub \$A.desc (struct)))
    )
  )`),
  `sub type 2 does not match super type 1`,
);

// ./test/core/custom-descriptors/descriptors.wast:394
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B.desc (sub \$A.desc (struct)))
    )
  )`),
  `sub type 2 does not match super type 1`,
);

// ./test/core/custom-descriptors/descriptors.wast:408
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub (describes \$B) (struct))) ;; Not a subtype of A.desc.
    )
  )`),
  `descriptor type 3 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:419
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub (describes \$B) (struct))) ;; Not a subtype of A.desc.
    )
  )`),
  `descriptor type 3 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:436
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
      (type \$B (sub (descriptor \$B.desc) (struct))) ;; Not a subtype of A.
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `described type 2 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:447
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B (sub (descriptor \$B.desc) (struct))) ;; Not a subtype of A.
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `described type 2 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:463
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct))) ;; Not described by A.desc.
      (type \$A.desc (sub (struct))) ;; Does not describe A.
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:474
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct))) ;; Not described by A.desc.
      (type \$A.desc (sub (struct))) ;; Does not describe A.
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:487
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct))) ;; Not described by A.desc.
    )
    (rec
      (type \$A.desc (sub (struct))) ;; Does not describe A.
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:505
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
      (type \$B (sub \$A (struct))) ;; Not described by B.desc.
      (type \$B.desc (sub \$A.desc (struct))) ;; Does not describe B.
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:516
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B (sub \$A (struct))) ;; Not described by B.desc.
      (type \$B.desc (sub \$A.desc (struct))) ;; Does not describe B.
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:529
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B (sub \$A (struct))) ;; Not described by B.desc.
    )
    (rec
      (type \$B.desc (sub \$A.desc (struct))) ;; Does not describe B.
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:546
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct (field i32))))
      (type \$A.desc (sub (describes \$A) (struct)))
      (type \$B (sub \$A (descriptor \$B.desc) (struct (field i64))))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:557
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct (field i32))))
      (type \$A.desc (sub (describes \$A) (struct)))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct (field i64))))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct)))
    )
  )`),
  `sub type 2 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:573
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct (field i32))))
      (type \$B (sub \$A (descriptor \$B.desc) (struct (field i64))))
      (type \$B.desc (sub (describes \$B) (struct)))
    )
  )`),
  `sub type 1 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:583
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (struct (field i32))))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct (field i64))))
      (type \$B.desc (sub (describes \$B) (struct)))
    )
  )`),
  `sub type 1 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:597
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct (field i32))))
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct (field i64))))
    )
  )`),
  `sub type 3 does not match super type 1`,
);

// ./test/core/custom-descriptors/descriptors.wast:608
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (struct (field i32))))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (struct (field i64))))
    )
  )`),
  `sub type 3 does not match super type 1`,
);

// ./test/core/custom-descriptors/descriptors.wast:624
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct)))
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub (describes \$B.desc) (struct))) ;; Should be sub \$A.meta
    )
  )`),
  `descriptor type 5 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:637
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct)))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub (describes \$B.desc) (struct))) ;; Should be sub \$A.meta
    )
  )`),
  `descriptor type 5 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:652
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct (field i32))))
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub \$A.meta (describes \$B.desc) (struct (field i64))))
    )
  )`),
  `sub type 5 does not match super type 2`,
);

// ./test/core/custom-descriptors/descriptors.wast:665
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct (field i32))))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct)))
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub \$A.meta (describes \$B.desc) (struct (field i64))))
    )
  )`),
  `sub type 5 does not match super type 2`,
);

// ./test/core/custom-descriptors/descriptors.wast:683
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct)))
      (type \$B (sub (descriptor \$B.desc) (struct))) ;; Should be sub \$A
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub \$A.meta (describes \$B.desc) (struct)))
    )
  )`),
  `described type 3 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:696
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct)))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct)))
    )
    (rec
      (type \$B (sub (descriptor \$B.desc) (struct))) ;; Should be sub \$A
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub \$A.meta (describes \$B.desc) (struct)))
    )
  )`),
  `described type 3 does not match`,
);

// ./test/core/custom-descriptors/descriptors.wast:711
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct (field i32))))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct)))
      (type \$B (sub \$A (descriptor \$B.desc) (struct (field i64))))
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub \$A.meta (describes \$B.desc) (struct)))
    )
  )`),
  `sub type 3 does not match super type 0`,
);

// ./test/core/custom-descriptors/descriptors.wast:724
assert_invalid(
  () => instantiate(`(module
    (rec
      (type \$A (sub (descriptor \$A.desc) (struct (field i32))))
      (type \$A.desc (sub (describes \$A) (descriptor \$A.meta) (struct)))
      (type \$A.meta (sub (describes \$A.desc) (struct)))
    )
    (rec
      (type \$B (sub \$A (descriptor \$B.desc) (struct (field i64))))
      (type \$B.desc (sub \$A.desc (describes \$B) (descriptor \$B.meta) (struct)))
      (type \$B.meta (sub \$A.meta (describes \$B.desc) (struct)))
    )
  )`),
  `sub type 3 does not match super type 0`,
);
