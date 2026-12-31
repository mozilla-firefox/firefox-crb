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

// ./test/core/exceptions/cast.wast

// ./test/core/exceptions/cast.wast:1
let $0 = instantiate(`(module
  (tag \$e)

  (func \$mkexn (result exnref)
    (block \$h (result exnref)
      (try_table (catch_all_ref \$h) (throw \$e))
      (unreachable)
    )
  )

  (func (export "test") (result i32) (ref.test (ref exn) (call \$mkexn)))
  (func (export "cast") (result i32) (ref.is_null (ref.cast (ref exn) (call \$mkexn))))

  (global \$g (mut exnref) (ref.null exn))
  (table \$t 1 exnref)

  (func (export "global.set") (global.set \$g (call \$mkexn)))
  (func (export "table.set") (table.set \$t (i32.const 0) (call \$mkexn)))
)`);

// ./test/core/exceptions/cast.wast:21
assert_return(() => invoke($0, `test`, []), [value("i32", 1)]);

// ./test/core/exceptions/cast.wast:22
assert_return(() => invoke($0, `cast`, []), [value("i32", 0)]);

// ./test/core/exceptions/cast.wast:23
assert_return(() => invoke($0, `global.set`, []), []);

// ./test/core/exceptions/cast.wast:24
assert_return(() => invoke($0, `table.set`, []), []);
