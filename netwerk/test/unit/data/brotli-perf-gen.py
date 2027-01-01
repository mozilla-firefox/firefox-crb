# Deterministic input for test_brotli_decode_perf.js: 64 distinct JSON-like
# records of 400-600 bytes, concatenated in a seeded pseudo-random order to
# 4 MiB, so every quality compresses it well while qualities 0-3 still emit a
# metablock per 32-128 KiB of output.
#
# Run it in an empty directory to write brotli-perf.txt, then
#   brotli -q 1 --lgwin=22 -o brotli-perf-q1.br brotli-perf.txt
#   brotli -q 5 --lgwin=22 -o brotli-perf-q5.br brotli-perf.txt
# to produce the checked-in streams.
import random

random.seed(20261109)
words = [
    "alpha",
    "beta",
    "gamma",
    "delta",
    "epsilon",
    "zeta",
    "eta",
    "theta",
    "iota",
    "kappa",
    "lambda",
    "mu",
    "nu",
    "xi",
    "omicron",
    "pi",
    "rho",
    "sigma",
    "tau",
    "upsilon",
    "phi",
    "chi",
    "psi",
    "omega",
]


def record(i):
    tags = ",".join(
        '"%s"' % random.choice(words) for _ in range(random.randrange(4, 12))
    )
    notes = " ".join(random.choice(words) for _ in range(random.randrange(40, 70)))
    return '{"id":%d,"name":"%s-%s","tags":[%s],"score":%d.%02d,"notes":"%s"},\n' % (
        i,
        random.choice(words),
        random.choice(words),
        tags,
        random.randrange(100),
        random.randrange(100),
        notes,
    )


records = [record(i) for i in range(64)]
out = []
size = 0
while size < 4 * 1024 * 1024:
    r = records[random.randrange(64)]
    out.append(r)
    size += len(r)
data = "".join(out).encode()[: 4 * 1024 * 1024]
open("brotli-perf.txt", "wb").write(data)
print(len(data), "bytes")
