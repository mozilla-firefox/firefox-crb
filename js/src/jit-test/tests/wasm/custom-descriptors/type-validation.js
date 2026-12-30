// Subtyping and finality rules for types with descriptor and describes clauses.

// The described types and their descriptors form a complete square: if $sub is
// a subtype of $super, then their descriptors must be related the same way.
wasmValidateText(`(module
  (rec
    (type $super (sub (descriptor $super.desc) (struct)))
    (type $super.desc (sub (describes $super) (struct)))
    (type $sub (sub $super (descriptor $sub.desc) (struct)))
    (type $sub.desc (sub $super.desc (describes $sub) (struct)))
  )
)`);

wasmFailValidateText(`(module
  (rec
    (type $super (sub (struct)))
    (type $sub (sub $super (descriptor $sub.desc) (struct)))
    (type $sub.desc (sub (describes $sub) (struct)))
  )
)`, /sub type with descriptor must have super type with descriptor/);

wasmFailValidateText(`(module
  (rec
    (type $super (sub (descriptor $super.desc) (struct)))
    (type $super.desc (sub (describes $super) (struct)))
    (type $sub (sub $super (struct)))
  )
)`, /supertype of type without descriptor cannot have descriptor/);

// A described type and its descriptor must have matching finality.
wasmValidateText(`(module
  (rec
    (type $a (descriptor $a.desc) (struct))
    (type $a.desc (describes $a) (struct))
  )
)`);

wasmValidateText(`(module
  (rec
    (type $b (sub (descriptor $b.desc) (struct)))
    (type $b.desc (sub (describes $b) (struct)))
  )
)`);

wasmFailValidateText(`(module
  (rec
    (type $c (sub final (descriptor $c.desc) (struct)))
    (type $c.desc (sub (describes $c) (struct)))
  )
)`, /descriptor and described type must have the same finality/);

wasmFailValidateText(`(module
  (rec
    (type $d (sub (descriptor $d.desc) (struct)))
    (type $d.desc (sub final (describes $d) (struct)))
  )
)`, /descriptor and described type must have the same finality/);

// An exact heap type encodes its type index as a u32, not an s33, so indices
// whose encoding has the sign bit set must still be accepted.
function typesUpTo(n) {
  let types = [];
  for (let i = 0; i <= n; i++) {
    types.push(`(type $t${i} (struct (field i32)))`);
  }
  return types.join("\n  ");
}

for (let index of [0, 63, 64, 200]) {
  wasmValidateText(`(module
  ${typesUpTo(index)}
  (func (param (ref null (exact $t${index}))) (result i32)
    (struct.get $t${index} 0 (local.get 0))))`);
}
