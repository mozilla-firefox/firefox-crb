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

// ./test/core/custom-descriptors/binary-descriptors.wast

// ./test/core/custom-descriptors/binary-descriptors.wast:2
let $0 = instantiate(`(module binary
  "\\00asm" "\\01\\00\\00\\00"
  "\\01"  ;; Type section id
  "\\0b"  ;; Type section length
  "\\01"  ;; Types vector length
  "\\4e"  ;; Recursion group
  "\\02"  ;; Rec group size
  "\\4d"  ;; Descriptor
  "\\01"  ;; Descriptor type index
  "\\5f"  ;; Struct
  "\\00"  ;; Number of fields
  "\\4c"  ;; Describes
  "\\00"  ;; Describes type index
  "\\5f"  ;; Struct
  "\\00"  ;; Number of fields
)`);

// ./test/core/custom-descriptors/binary-descriptors.wast:20
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\0d"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\4e"  ;; Recursion group
    "\\02"  ;; Rec group size
    "\\4d"  ;; Descriptor
    "\\01"  ;; Descriptor type index
    "\\4d"  ;; Descriptor (repeated)
    "\\01"  ;; Descriptor type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
    "\\4c"  ;; Describes
    "\\00"  ;; Describes type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
  )`),
  `malformed definition type`,
);

// ./test/core/custom-descriptors/binary-descriptors.wast:43
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\0d"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\4e"  ;; Recursion group
    "\\02"  ;; Rec group size
    "\\4d"  ;; Descriptor
    "\\01"  ;; Descriptor type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
    "\\4c"  ;; Describes
    "\\00"  ;; Describes type index
    "\\4c"  ;; Describes (repeated)
    "\\00"  ;; Describes type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
  )`),
  `malformed definition type`,
);

// ./test/core/custom-descriptors/binary-descriptors.wast:66
let $1 = instantiate(`(module binary
  "\\00asm" "\\01\\00\\00\\00"
  "\\01"  ;; Type section id
  "\\11"  ;; Type section length
  "\\01"  ;; Types vector length
  "\\4e"  ;; Recursion group
  "\\03"  ;; Rec group size
  "\\4d"  ;; Descriptor
  "\\01"  ;; Descriptor type index
  "\\5f"  ;; Struct
  "\\00"  ;; Number of fields
  "\\4c"  ;; Describes
  "\\00"  ;; Describes type index
  "\\4d"  ;; Descriptor
  "\\02"  ;; Descriptor type index
  "\\5f"  ;; Struct
  "\\00"  ;; Number of fields
  "\\4c"  ;; Describes
  "\\01"  ;; Describes type index
  "\\5f"  ;; Struct
  "\\00"  ;; Number of fields
)`);

// ./test/core/custom-descriptors/binary-descriptors.wast:91
assert_malformed(
  () => instantiate(`(module binary
    "\\00asm" "\\01\\00\\00\\00"
    "\\01"  ;; Type section id
    "\\11"  ;; Type section length
    "\\01"  ;; Types vector length
    "\\4e"  ;; Recursion group
    "\\03"  ;; Rec group size
    "\\4d"  ;; Descriptor
    "\\01"  ;; Descriptor type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
    "\\4d"  ;; Descriptor - This is out of order
    "\\02"  ;; Descriptor type index
    "\\4c"  ;; Describes
    "\\00"  ;; Describes type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
    "\\4c"  ;; Describes
    "\\01"  ;; Describes type index
    "\\5f"  ;; Struct
    "\\00"  ;; Number of fields
  )`),
  `malformed definition type`,
);
