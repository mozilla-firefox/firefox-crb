# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# The files of each test archive.
#
# Ideally, the data in this file should be defined in moz.build files.
# It is defined inline because this was easiest to make test archive
# generation faster.

import itertools
import os

import mozpack.path as mozpath

TEST_HARNESS_BINS = [
    "BadCertAndPinningServer",
    "DelegatedCredentialsServer",
    "EncryptedClientHelloServer",
    "FaultyServer",
    "GenerateOCSPResponse",
    "OCSPStaplingServer",
    "SanctionsTestServer",
    "ZeroRttAcceptServer",
    "SmokeDMD",
    "certutil",
    "crashinject",
    "geckodriver",
    "http3server",
    "content_analysis_sdk_agent",
    "minidumpwriter",
    "pk12util",
    "screenshot",
    "screentopng",
    "ssltunnel",
    "test_stub_installer",
    "xpcshell",
    "plugin-container",
]

TEST_HARNESS_DLLS = ["crashinjectdll", "mozglue", "msvcp*", "vcruntime*"]

TRAIN_HOP_DLLS = [
    "xul",
    "nss3",
    "nssutil3",
    # Only exists as a separate library where MOZ_FOLD_LIBS is unset (Linux).
    "mozsqlite3",
    "gkcodecs",
    "lgpllibs",
    "mozinference",
]

GMP_TEST_PLUGIN_DIRS = ["gmp-fake/**", "gmp-fakeopenh264/**"]

MOCHITEST_TEST_ROOTS = ("tests", "browser", "chrome", "a11y")


def objdir_test_files(topobjdir):
    """The entries artifact builds use to re-construct an objdir with the
    appropriate generated support files."""
    return {
        "xpcshell": {
            "source": topobjdir,
            "base": "_tests/xpcshell",
            "pattern": "**",
            "dest": "xpcshell/tests",
        },
        "mochitest": {
            "source": topobjdir,
            "base": "_tests/testing",
            "pattern": "mochitest/**",
        },
    }


def archive_files(topsrcdir, topobjdir, substs):
    """The entries of each test archive, by archive name, for a
    configuration."""
    stage = mozpath.join(topobjdir, "dist", "test-stage")
    objdir_test = objdir_test_files(topobjdir)
    harness_dlls = [*TEST_HARNESS_DLLS]
    # NSS libraries needed by test servers (http3server, the TLS test servers).
    # On Windows they are shipped next to the servers because the application
    # directory can't be used to load them when testing MSIX packages.
    if substs.get("OS_ARCH") == "WINNT":
        harness_dlls += ["nss3", "softokn3", "freebl3"]

    files = {
        "common": [
            {
                "source": stage,
                "base": "",
                "pattern": "**",
                "ignore": [
                    "cppunittest/**",
                    "condprof/**",
                    "gtest/**",
                    "mochitest/**",
                    "reftest/**",
                    "talos/**",
                    "raptor/**",
                    "awsy/**",
                    "web-platform/**",
                    "web-platform-test262/**",
                    "xpcshell/**",
                    "updater-dep/**",
                    "jsreftest/**",
                    "jit-test/**",
                    "jittest/**",  # To make the ignore checker happy
                    "perftests/**",
                    "mochitest-perftest/**",  # To make the ignore checker happy
                    "fuzztest/**",
                    "trainhop/**",
                ],
            },
            {"source": topobjdir, "base": "_tests", "pattern": "modules/**"},
            {
                "source": topsrcdir,
                "base": "testing/marionette",
                "patterns": [
                    "client/**",
                    "harness/**",
                    "mach_test_package_commands.py",
                ],
                "dest": "marionette",
                "ignore": ["client/docs", "harness/marionette_harness/tests"],
            },
            {
                "source": topsrcdir,
                "base": "",
                "manifests": [
                    "testing/marionette/harness/marionette_harness/tests/unit-tests.toml"
                ],
                # We also need the manifests and harness_unit tests
                "pattern": "testing/marionette/harness/marionette_harness/tests/**",
                "dest": "marionette/tests",
            },
            # The http3server cert DB and CA, for netwerk/test/marionette.
            {
                "source": topsrcdir,
                "patterns": [
                    "netwerk/test/http3serverDB/**",
                    "netwerk/test/unit/http2-ca.pem",
                ],
                "dest": "marionette/tests",
            },
            {"source": topobjdir, "base": "_tests", "pattern": "mozbase/**"},
            {
                "source": topsrcdir,
                "base": "testing/performance",
                "patterns": [
                    "mozperfcommon/setup.py",
                    "mozperfcommon/mozperfcommon/**",
                ],
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "firefox-ui/**",
                "ignore": ["firefox-ui/tests"],
            },
            {
                "source": topsrcdir,
                "base": "",
                "pattern": "testing/firefox-ui/tests",
                "dest": "firefox-ui/tests",
            },
            {
                "source": topsrcdir,
                "base": "toolkit/components/telemetry/tests/marionette",
                "pattern": "/**",
                "dest": "telemetry/marionette",
            },
            {"source": topsrcdir, "base": "testing", "pattern": "tps/**"},
            {
                "source": topsrcdir,
                "base": "services/sync/",
                "pattern": "tps/**",
            },
            {
                "source": topsrcdir,
                "base": "services/sync/tests/tps",
                "pattern": "**",
                "dest": "tps/tests",
            },
            {
                "source": topsrcdir,
                "base": "testing/web-platform/tests/tools/wptserve",
                "pattern": "**",
                "dest": "tools/wptserve",
            },
            {
                "source": topsrcdir,
                "base": "testing/web-platform/tests/tools/third_party",
                "pattern": "**",
                "dest": "tools/wpt_third_party",
            },
            {
                "source": topsrcdir,
                "base": "python/mozterm",
                "pattern": "**",
                "dest": "tools/mozterm",
            },
            {
                "source": topsrcdir,
                "base": "xpcom/geckoprocesstypes_generator",
                "pattern": "**",
                "dest": "tools/geckoprocesstypes_generator",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/six",
                "pattern": "**",
                "dest": "tools/six",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/distro",
                "pattern": "**",
                "dest": "tools/distro",
            },
            {"source": topobjdir, "base": "", "pattern": "mozinfo.json"},
            {
                "source": topobjdir,
                "base": "dist/bin",
                "patterns": [f"{f}{substs['BIN_SUFFIX']}" for f in TEST_HARNESS_BINS]
                + [
                    f"{substs['DLL_PREFIX']}{f}{substs['DLL_SUFFIX']}"
                    for f in harness_dlls
                ],
                "dest": "bin",
            },
            {
                "source": topobjdir,
                "base": "dist/bin",
                "patterns": GMP_TEST_PLUGIN_DIRS,
                "dest": "bin/plugins",
            },
            {
                "source": topobjdir,
                "base": "dist/bin",
                "patterns": ["dmd.py", "fix_stacks.py"],
                "dest": "bin",
            },
            {
                "source": topobjdir,
                "base": "dist/bin/components",
                "patterns": ["httpd.sys.mjs"],
                "dest": "bin/components",
            },
            {
                "source": topsrcdir,
                "base": "build/pgo/certs",
                "pattern": "**",
                "dest": "certs",
            },
            # Harness used by testing/mozharness/scripts/devtools_compat.py.
            {
                "source": topobjdir,
                "base": "_tests/testing",
                "pattern": "devtools_compat/**",
            },
        ],
        "cppunittest": [
            {"source": stage, "base": "", "pattern": "cppunittest/**"},
            # We don't ship these files if startup cache is disabled, which is
            # rare. But it shouldn't matter for test archives.
            {
                "source": topsrcdir,
                "base": "startupcache/test",
                "pattern": "TestStartupCacheTelemetry.*",
                "dest": "cppunittest",
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "runcppunittests.py",
                "dest": "cppunittest",
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "remotecppunittests.py",
                "dest": "cppunittest",
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "cppunittest.toml",
                "dest": "cppunittest",
            },
            {
                "source": topobjdir,
                "base": "",
                "pattern": "mozinfo.json",
                "dest": "cppunittest",
            },
        ],
        "gtest": [{"source": stage, "base": "", "pattern": "gtest/**"}],
        "mochitest": [
            objdir_test["mochitest"],
            {
                "source": topobjdir,
                "base": "_tests/testing",
                "pattern": "mochitest/**",
            },
            {
                "source": topobjdir,
                "base": "",
                "pattern": "mozinfo.json",
                "dest": "mochitest",
            },
            {
                "source": topobjdir,
                "base": "dist/xpi-stage",
                "pattern": "mochijar/**",
                "dest": "mochitest",
            },
            {
                "source": topobjdir,
                "base": "dist/xpi-stage",
                "pattern": "specialpowers/**",
                "dest": "mochitest/extensions",
            },
            # Needed by Windows a11y browser tests.
            {
                "source": topobjdir,
                "base": "accessible/interfaces/ia2",
                "pattern": "IA2Typelib.tlb",
                "dest": "mochitest",
            },
            {
                "source": topobjdir,
                "base": "dist/bin",
                "pattern": "IA2Marshal.dll",
                "dest": "mochitest",
            },
        ],
        "mozharness": [
            {
                "source": topsrcdir,
                "base": "testing/mozharness",
                "pattern": "**",
            },
            {
                "source": topsrcdir,
                "base": "",
                "patterns": [
                    "testing/performance/common/performance-artifact-schema.json",
                    "testing/performance/common/expected_changes.yml",
                ],
            },
            {
                "source": topsrcdir,
                "base": "",
                "pattern": "third_party/python/_venv/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/manifestparser",
                "pattern": "manifestparser/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozfile",
                "pattern": "mozfile/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozinfo",
                "pattern": "mozinfo/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozlog",
                "pattern": "mozlog/**",
            },
            {
                "source": topsrcdir,
                "base": "python/mozterm",
                "pattern": "mozterm/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozprocess",
                "pattern": "mozprocess/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozsystemmonitor",
                "pattern": "mozsystemmonitor/**",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/pyyaml/lib",
                "pattern": "yaml/**",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/six",
                "pattern": "six.py",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/toml",
                "pattern": "**",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/tomlkit",
                "pattern": "**",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/distro",
                "pattern": "distro/**",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/packaging",
                "pattern": "**",
            },
            {
                "source": topsrcdir,
                "base": "python/mozbuild/mozbuild/action",
                "pattern": "tooltool.py",
                "dest": "external_tools",
            },
        ],
        "reftest": [
            {"source": topobjdir, "base": "_tests", "pattern": "reftest/**"},
            {
                "source": topobjdir,
                "base": "",
                "pattern": "mozinfo.json",
                "dest": "reftest",
            },
            {
                "source": topsrcdir,
                "base": "",
                "manifests": [
                    "layout/reftests/reftest.list",
                    "layout/reftests/reftest-qr.list",
                    "testing/crashtest/crashtests.list",
                ],
                "dest": "reftest/tests",
            },
            {
                "source": topobjdir,
                "base": "dist/xpi-stage",
                "pattern": "reftest/**",
                "dest": "reftest",
            },
            {
                "source": topobjdir,
                "base": "dist/xpi-stage",
                "pattern": "specialpowers/**",
                "dest": "reftest",
            },
        ],
        "talos": [
            {"source": topsrcdir, "base": "testing", "pattern": "talos/**"},
            {
                "source": topsrcdir,
                "base": "testing/profiles",
                "pattern": "**",
                "dest": "talos/talos/profile_data",
            },
            {
                "source": topsrcdir,
                "base": "third_party/webkit/PerformanceTests",
                "pattern": "**",
                "dest": "talos/talos/tests/webkit/PerformanceTests/",
            },
        ],
        "perftests": [
            {"source": topsrcdir, "pattern": "testing/mozbase/**"},
            {"source": topsrcdir, "pattern": "testing/condprofile/**"},
            {"source": topsrcdir, "pattern": "testing/performance/**"},
            {"source": topsrcdir, "pattern": "third_party/python/**"},
            {"source": topsrcdir, "pattern": "tools/lint/eslint/**"},
            # Tests and support files of PERFTESTS_MANIFESTS, minus the generated
            # top-level manifest.
            {
                "source": topobjdir,
                "base": "_tests/testing/perf/perf",
                "pattern": "**",
                "ignore": ["perftest.toml"],
            },
            # The hooks of the mochitest flavored ML perftests, which the tasks pass
            # by source path: as support files, they would be installed under the
            # mochitest root.
            {
                "source": topsrcdir,
                "pattern": "toolkit/components/ml/tests/tools/hooks_*.py",
            },
            {"source": topsrcdir, "pattern": "build/autoconf/**"},
            {"source": topsrcdir, "pattern": "build/moz.configure/**"},
            {"source": topsrcdir, "pattern": "python/**"},
            {"source": topsrcdir, "pattern": "build/mach_initialize.py"},
            {
                "source": topsrcdir,
                "pattern": "testing/web-platform/tests/tools/third_party/certifi/**",
            },
            {"source": topsrcdir, "pattern": "testing/mozharness/**"},
            {"source": topsrcdir, "pattern": "browser/config/**"},
            # Certificates for the HTTP/2 server used by the mobile-startup tests.
            {
                "source": topsrcdir,
                "pattern": "testing/raptor/browsertime/utils/http2-cert.pem",
            },
            {
                "source": topsrcdir,
                "pattern": "testing/raptor/browsertime/utils/http2-cert.key",
            },
            {"source": topsrcdir, "pattern": "netwerk/test/unit/http2-ca.pem"},
            {
                "source": topobjdir,
                "base": "_tests/modules",
                "pattern": "**",
                "dest": "bin/modules",
            },
            {
                "source": topobjdir,
                "base": "dist/bin",
                "patterns": [
                    "browser/**",
                    "chrome/**",
                    "chrome.manifest",
                    "components/**",
                    "content_analysis_sdk_agent",
                    "http3server",
                    "*.ini",
                    "*.toml",
                    "localization/**",
                    "modules/**",
                    "default.locale",
                    "greprefs.js",
                ],
                "dest": "bin",
            },
            {
                "source": topsrcdir,
                "base": "netwerk/test/http3serverDB",
                "pattern": "**",
                "dest": "netwerk/test/http3serverDB",
            },
        ],
        "condprof": [
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "config/requirements-*.txt",
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "condprofile/**",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozfile",
                "pattern": "**",
                "dest": "condprofile/mozfile",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozprofile",
                "pattern": "**",
                "dest": "condprofile/mozprofile",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozdevice",
                "pattern": "**",
                "dest": "condprofile/mozdevice",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozlog",
                "pattern": "**",
                "dest": "condprofile/mozlog",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozversion",
                "pattern": "**",
                "dest": "condprofile/mozversion",
            },
            {
                "source": topsrcdir,
                "base": "testing/mozbase/mozsystemmonitor",
                "pattern": "**",
                "dest": "condprofile/mozsystemmonitor",
            },
            {
                "source": topsrcdir,
                "base": "python/mozterm",
                "pattern": "**",
                "dest": "condprofile/mozterm",
            },
            {
                "source": topsrcdir,
                "base": "third_party/python/virtualenv",
                "pattern": "**",
                "dest": "condprofile/virtualenv",
            },
        ],
        "raptor": [
            {"source": topsrcdir, "base": "testing", "pattern": "raptor/**"},
            {
                "source": topsrcdir,
                "base": "testing/profiles",
                "pattern": "**",
                "dest": "raptor/raptor/profile_data",
            },
            {
                "source": topsrcdir,
                "base": "third_party/webkit/PerformanceTests",
                "pattern": "**",
                "dest": "raptor/raptor/tests/webkit/PerformanceTests/",
            },
        ],
        "awsy": [{"source": topsrcdir, "base": "testing", "pattern": "awsy/**"}],
        "web-platform": [
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "web-platform/meta/**",
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "web-platform/mozilla/**",
            },
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "web-platform/tests/**",
                "ignore": [
                    "web-platform/tests/tools/wpt_third_party",
                    "web-platform/tests/third_party/test262",
                ],
            },
            {
                "source": topobjdir,
                "base": "_tests",
                "pattern": "web-platform/**",
            },
            {
                "source": topobjdir,
                "base": "",
                "pattern": "mozinfo.json",
                "dest": "web-platform",
            },
        ],
        "web-platform-test262": [
            {
                "source": topsrcdir,
                "base": "testing",
                "pattern": "web-platform/tests/third_party/test262/**",
            },
        ],
        "xpcshell": [
            objdir_test["xpcshell"],
            {
                "source": topsrcdir,
                "base": "testing/xpcshell",
                "patterns": [
                    "head.js",
                    "mach_test_package_commands.py",
                    "moz-http2/**",
                    "node-http2/**",
                    "node_ip/**",
                    "node-ws/**",
                    "dns-packet/**",
                    "remotexpcshelltests.py",
                    "runxpcshelltests.py",
                    "selftest.py",
                    "xpcshellcommandline.py",
                ],
                "dest": "xpcshell",
            },
            {
                "source": topobjdir,
                "base": "",
                "pattern": "mozinfo.json",
                "dest": "xpcshell",
            },
            {
                "source": topobjdir,
                "base": "build",
                "pattern": "automation.py",
                "dest": "xpcshell",
            },
            {
                "source": topsrcdir,
                "base": "testing/profiles",
                "pattern": "**",
                "dest": "xpcshell/profile_data",
            },
            {
                "source": topobjdir,
                "base": "dist/bin",
                "pattern": f"http3server{substs['BIN_SUFFIX']}",
                "dest": "xpcshell/http3server",
            },
            {
                "source": topsrcdir,
                "base": "netwerk/test/http3serverDB",
                "pattern": "**",
                "dest": "xpcshell/http3server/http3serverDB",
            },
        ],
        "updater-dep": [
            {
                "source": topobjdir,
                "base": "_tests/updater-dep",
                "pattern": "**",
                "dest": "updater-dep",
            },
            # Required by the updater on Linux
            {
                "source": topobjdir,
                "base": "config/external/sqlite",
                "pattern": "libmozsqlite3.so",
                "dest": "updater-dep",
            },
        ],
        "jsreftest": [
            # The manifests generated by jstests.py --make-manifests. The test
            # files come from the source directory, see jsreftest_entry().
            {
                "source": topobjdir,
                "base": "js/src/tests/jsreftest-manifests",
                "pattern": "**/jstests.list",
                "dest": "jsreftest/tests/js/src/tests",
            },
        ],
        "fuzztest": [{"source": topsrcdir, "pattern": "tools/fuzzing/smoke/**"}],
        "jittest": [
            {
                "source": topsrcdir,
                "base": "js/src",
                "pattern": "jit-test/**",
                "dest": "jit-test",
            },
            {
                "source": topsrcdir,
                "base": "js/src/tests",
                "pattern": "non262/shell.js",
                "dest": "jit-test/tests",
            },
            {
                "source": topsrcdir,
                "base": "js/src/tests",
                "pattern": "non262/Math/shell.js",
                "dest": "jit-test/tests",
            },
            {
                "source": topsrcdir,
                "base": "js/src/tests",
                "pattern": "non262/reflect-parse/Match.js",
                "dest": "jit-test/tests",
            },
            {
                "source": topsrcdir,
                "base": "js/src/tests",
                "pattern": "lib/**",
                "dest": "jit-test/tests",
            },
            {
                "source": topsrcdir,
                "base": "js/src",
                "pattern": "jsapi.h",
                "dest": "jit-test",
            },
        ],
        "trainhop": [
            {
                "source": topobjdir,
                "base": "dist/bin",
                "patterns": [f"{f}{substs['BIN_SUFFIX']}" for f in TEST_HARNESS_BINS]
                + [
                    f"{substs['DLL_PREFIX']}{f}{substs['DLL_SUFFIX']}"
                    for f in TRAIN_HOP_DLLS
                ],
                "dest": "bin",
            },
        ],
    }

    # The mochitest harness without the tests, for the mochitest flavored
    # mozperftest tests. find_files adds the tests from their perftest.toml
    # manifests.
    files["mochitest-perftest"] = [
        {
            "source": topobjdir,
            "base": "_tests/testing",
            "pattern": "mochitest/**",
            "ignore": [f"mochitest/{root}" for root in MOCHITEST_TEST_ROOTS],
        },
        {
            "source": topobjdir,
            "base": "_tests/testing",
            "pattern": "mochitest/tests/SimpleTest/**",
        },
    ] + [
        e
        for e in files["mochitest"]
        if e["source"] != topobjdir or e.get("base") != "_tests/testing"
    ]

    if substs.get("MOZ_CODE_COVERAGE"):
        files["common"].append({
            "source": topsrcdir,
            "base": "python/mozbuild/",
            "patterns": ["mozpack/**", "mozbuild/codecoverage/**"],
        })

    if substs.get("MOZ_ASAN") and substs.get("CC_TYPE") == "clang-cl":
        files["common"].append({
            "source": topobjdir,
            "base": "dist/bin",
            "pattern": os.path.basename(substs["MOZ_CLANG_RT_ASAN_LIB_PATH"]),
            "dest": "bin",
        })

    if commtopsrcdir := substs.get("commtopsrcdir"):
        files["mozharness"].append({
            "source": commtopsrcdir,
            "base": "testing/mozharness",
            "pattern": "**",
        })
        files["common"].append({
            "source": commtopsrcdir,
            "base": "",
            "manifest": "testing/marionette/unit-tests.toml",
            "dest": "marionette/tests/comm",
        })
        files["common"].append({
            "source": commtopsrcdir,
            "base": "testing/marionette",
            "pattern": "thunderbirdinstance.py",
            "dest": "marionette/client/marionette_driver",
        })

    # "common" is our catch all archive and it ignores things from other archives.
    # Verify nothing sneaks into the table without a corresponding exclusion
    # rule in the "common" archive.
    ignores = set(itertools.chain(*(e.get("ignore", []) for e in files["common"])))
    for k in files:
        # Skip mozharness because it isn't staged.
        if k in ("common", "mozharness"):
            continue
        if not any(p.startswith(f"{k}/") for p in ignores):
            raise Exception(f'"common" ignore list probably should contain {k}')

    return files
