// |jit-test| --fast-warmup; --no-threads

for (let i = 0; i < 200; i++) {
  // Self-hosted generators use the default prototype.
  const mapped = [i, i + 1].values().map(v => v * 3);
  assertEq(mapped.next().value, i * 3);
  assertEq(mapped.next().value, i * 3 + 3);
}
