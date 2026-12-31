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

// ./test/core/custom-descriptors/array_new_exact.wast

// ./test/core/custom-descriptors/array_new_exact.wast:1
let $0 = instantiate(`(module
  (type \$a1 (array i8))
  (type \$a2 (array (mut (ref null func))))

  (data "abc")
  (elem funcref)


  (func (result (ref (exact \$a1)))
    (array.new \$a1 (i32.const 0) (i32.const 0))
  )
  (func (result (ref (exact \$a1)))
    (array.new_default \$a1 (i32.const 0))
  )
  (func (result (ref (exact \$a1)))
    (array.new_fixed \$a1 3 (i32.const 0) (i32.const 1) (i32.const 2))
  )
  (func (result (ref (exact \$a1)))
    (array.new_data \$a1 0 (i32.const 0) (i32.const 0))
  )
  (func (result (ref (exact \$a2)))
    (array.new_elem \$a2 0 (i32.const 0) (i32.const 0))
  )
)`);
