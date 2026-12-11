# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import re
import subprocess
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import mozunit
import pytest
from mozdevice import ADBDeviceFactory, ADBHost, version_codes

MOZ_AUTOMATION = bool(os.getenv("MOZ_AUTOMATION", "0") == "1")
MOZ_FETCHES_DIR = os.getenv("MOZ_FETCHES_DIR", "")
MOZ_UPLOAD_DIR = os.getenv("MOZ_UPLOAD_DIR", "")
ANDROID_SDK_ROOT = os.getenv("ANDROID_SDK_ROOT", "")

PKG = "org.mozilla.geckoview_example"
EMULATOR_SERIAL = "emulator-5554"
BOOT_TIMEOUT = 330
ASAN_LIB = "libclang_rt.asan"
CONTENT_PROCESS = re.compile(rf"{re.escape(PKG)}:(sandboxed_)?tab")
APP_LOG_PID = re.compile(r"[VDIWEFS]/GeckoViewActivity\s*\(\s*(\d+)\):")
CHILD_LOG = re.compile(
    r"/ServiceChildProcess\s*\(\s*(\d+)\): onCreate, process name: (\S+)"
)
NOISE = "No Compatibility callbacks set"
PAGE_TITLE = "fuzzing-smoke"
PAGE = f"<!DOCTYPE html><title>{PAGE_TITLE}</title><p>smoke</p>".encode()
FAILURE_PATTERNS = [
    "AddressSanitizer",
    "Fatal signal",
    "Hit MOZ_CRASH",
    "onLoadError",
]


def _adb_path():
    if ANDROID_SDK_ROOT:
        adb = Path(ANDROID_SDK_ROOT, "platform-tools", "adb")
        if adb.exists():
            return str(adb)
    return "adb"


def _connected_devices(adb):
    return [d for d in ADBHost(adb=adb).devices() if d["state"] == "device"]


def _emulator_log_path():
    from mozrunner.devices import android_device

    return Path(android_device.EMULATOR_HOME_DIR, "emulator.log")


def _fail_boot(reason):
    log = _emulator_log_path()
    if log.exists():
        print("\n".join(log.read_text(errors="replace").splitlines()[-200:]))
    pytest.fail(reason)


def _emulator_online(adb):
    return any(
        d["device_serial"] == EMULATOR_SERIAL and d["state"] == "device"
        for d in ADBHost(adb=adb).devices()
    )


def _boot_completed(adb):
    try:
        result = subprocess.run(
            [adb, "-s", EMULATOR_SERIAL, "shell", "getprop", "sys.boot_completed"],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
    except subprocess.TimeoutExpired:
        return False
    return result.stdout.strip() == "1"


def _check_boot_progress(emulator, deadline, waiting_for):
    if emulator.proc.poll() is not None:
        _fail_boot(f"Emulator exited with code {emulator.proc.returncode}")
    if time.monotonic() > deadline:
        _fail_boot(f"Timed out after {BOOT_TIMEOUT}s waiting for {waiting_for}")


def _wait_for_boot(emulator, adb):
    deadline = time.monotonic() + BOOT_TIMEOUT
    while not _emulator_online(adb):
        _check_boot_progress(emulator, deadline, f"{EMULATOR_SERIAL} to be online")
        time.sleep(5)
    while not _boot_completed(adb):
        _check_boot_progress(emulator, deadline, "sys.boot_completed")
        time.sleep(5)


def _stop_emulator(emulator):
    emulator.proc.terminate()
    try:
        emulator.proc.wait(timeout=30)
    except subprocess.TimeoutExpired:
        emulator.proc.kill()
        emulator.proc.wait()


def _start_emulator(adb):
    if MOZ_AUTOMATION:
        os.environ["MOZBUILD_STATE_PATH"] = MOZ_FETCHES_DIR
    os.environ["MOZ_HEADLESS"] = "1"

    from mozrunner.devices.android_device import AndroidEmulator

    emulator = AndroidEmulator("x86_64")
    if not emulator.is_available() or not emulator.check_avd():
        msg = "Android emulator or x86_64 AVD not found. Set ANDROID_SDK_ROOT"
        if MOZ_AUTOMATION:
            pytest.fail(msg)
        pytest.skip(msg)

    emulator.start(gpu_arg="swiftshader_indirect")
    try:
        _wait_for_boot(emulator, adb)
    except BaseException:
        _stop_emulator(emulator)
        raise
    return emulator


def _app_logcat(device, uid):
    return device.command_output([
        "logcat",
        "-d",
        "-v",
        "time",
        f"--uid={uid}",
    ]).splitlines()


def _app_pids(device, uid):
    app_user = f"u0_a{int(uid) - 10000}"
    pids = []
    for line in device.shell_output("ps -A -o PID,USER").splitlines():
        fields = line.split()
        if len(fields) == 2 and fields[0].isdigit() and fields[1] == app_user:
            pids.append(int(fields[0]))
    return pids


def _alive(device, pid):
    return device.shell_bool(f"test -d /proc/{pid}")


def _first_parent(lines, previous):
    for line in lines:
        match = APP_LOG_PID.search(line)
        if match and int(match.group(1)) not in previous:
            return int(match.group(1))
    return None


def _content_pids(lines, previous):
    pids = []
    for line in lines:
        match = CHILD_LOG.search(line)
        if match and CONTENT_PROCESS.match(match.group(2)):
            pid = int(match.group(1))
            if pid not in previous and pid not in pids:
                pids.append(pid)
    return pids


def _wait_for_processes(device, uid, previous, timeout=60):
    deadline = time.monotonic() + timeout
    parent = None
    while True:
        lines = _app_logcat(device, uid)
        parent = parent or _first_parent(lines, previous)
        if parent:
            previous.add(parent)
        contents = _content_pids(lines, previous)
        if parent and contents:
            return parent, contents
        if time.monotonic() > deadline:
            pytest.fail(
                f"Timed out waiting for {PKG} processes. "
                f"App pids: {_app_pids(device, uid)}"
            )
        time.sleep(1)


class _PageHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(PAGE)))
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, format, *args):
        pass


def _wait_for_title(device, uid, timeout=30):
    expected = f"Content title changed to {PAGE_TITLE}"
    deadline = time.monotonic() + timeout
    while not any(expected in line for line in _app_logcat(device, uid)):
        if time.monotonic() > deadline:
            pytest.fail(f"Timed out waiting for '{expected}' in logcat")
        time.sleep(1)


def _launch(device, url):
    cmd = (
        f"am start -W -n {PKG}/{PKG}.GeckoViewActivity "
        "-a android.intent.action.MAIN --es env0 MOZ_IN_AUTOMATION=1 "
        f"-d {url}"
    )
    output = device.shell_output(cmd)
    print(output)
    problems = [
        line
        for line in output.splitlines()
        if line.strip().startswith(("Warning:", "Error:"))
    ]
    if "Status: ok" not in output or problems:
        pytest.fail(f"am start failed:\n{output}")


def _wait_for_app_exit(device, uid, timeout=30):
    deadline = time.monotonic() + timeout
    while _app_pids(device, uid):
        if time.monotonic() > deadline:
            pids = _app_pids(device, uid)
            print(f"WARNING: {PKG} still running after stop, killing {pids}")
            try:
                device.shell_output(f"kill -9 {' '.join(map(str, pids))}")
            except Exception as e:
                print(f"WARNING: failed to kill {pids}: {e}")
            return
        time.sleep(1)


def _dump_logs(device, uid, name):
    try:
        lines = _app_logcat(device, uid)
        shown = [line for line in lines if not ("W/System" in line and NOISE in line)]
        print("\n".join(shown[-200:]))
        if MOZ_UPLOAD_DIR:
            upload_dir = Path(MOZ_UPLOAD_DIR)
            Path(upload_dir, f"{name}-logcat.txt").write_text("\n".join(lines))
            all_logs = device.command_output([
                "logcat",
                "-d",
                "-v",
                "time",
                "-b",
                "all",
            ])
            Path(upload_dir, f"{name}-logcat-all.txt").write_text(all_logs)
            ps = device.shell_output("ps -A -o PID,PPID,USER,NAME,ARGS")
            Path(upload_dir, f"{name}-ps.txt").write_text(ps)
            ps_plain = device.shell_output("ps")
            Path(upload_dir, f"{name}-ps-plain.txt").write_text(ps_plain)
            am_processes = device.shell_output("dumpsys activity processes")
            Path(upload_dir, f"{name}-am-processes.txt").write_text(am_processes)
            log = _emulator_log_path()
            if log.exists():
                Path(upload_dir, f"{name}-emulator.log").write_bytes(log.read_bytes())
    except Exception as e:
        print(f"WARNING: failed to save logs for {name}: {e}")


@pytest.fixture(scope="module")
def apk():
    apk = os.getenv("GECKOVIEW_APK") or str(
        Path(MOZ_FETCHES_DIR, "geckoview_example.apk")
    )
    if MOZ_AUTOMATION:
        assert Path(apk).exists(), (
            "Missing geckoview_example.apk. Build it, or set GECKOVIEW_APK"
        )
    elif not Path(apk).exists():
        pytest.skip("Missing geckoview_example.apk. Build it, or set GECKOVIEW_APK")
    return apk


@pytest.fixture(scope="module")
def device(apk):
    if MOZ_UPLOAD_DIR:
        Path(MOZ_UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    adb = _adb_path()
    emulator = None
    if not _connected_devices(adb):
        emulator = _start_emulator(adb)
    try:
        device = ADBDeviceFactory(adb=adb)
        device.install_app(apk, replace=True)
        device.grant_runtime_permissions(PKG)
        if device.version >= version_codes.TIRAMISU:
            device.shell_output(f"pm grant {PKG} android.permission.POST_NOTIFICATIONS")
        yield device
    finally:
        if emulator:
            _stop_emulator(emulator)


@pytest.fixture(scope="module")
def page_url(device):
    server = ThreadingHTTPServer(("127.0.0.1", 0), _PageHandler)
    port = server.server_address[1]
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        device.reverse(f"tcp:{port}", f"tcp:{port}")
        yield f"http://127.0.0.1:{port}/smoke.html"
    finally:
        try:
            device.remove_reverses(f"tcp:{port}")
        except Exception as e:
            print(f"WARNING: failed to remove adb reverse: {e}")
        server.shutdown()
        server.server_close()


@pytest.fixture(scope="module")
def app_uid(device):
    output = device.shell_output(f"pm list packages -U {PKG}")
    match = re.search(r"uid:(\d+)", output)
    assert match, f"Could not find the uid of {PKG}: {output}"
    return match.group(1)


@pytest.fixture(scope="module")
def launched_pids():
    return set()


@pytest.mark.parametrize("launch", [1, 2, 3])
def test_android_startup(device, app_uid, launched_pids, page_url, launch):
    try:
        device.clear_logcat()
        _launch(device, page_url)
        parent, contents = _wait_for_processes(device, app_uid, launched_pids)
        launched_pids.update(contents)
        _wait_for_title(device, app_uid)

        environ = device.shell_output(f"run-as {PKG} cat /proc/{parent}/environ")
        preloads = [e for e in environ.split("\0") if e.startswith("LD_PRELOAD=")]
        assert any(ASAN_LIB in e for e in preloads), "AddressSanitizer not preloaded"

        maps = device.shell_output(f"run-as {PKG} cat /proc/{parent}/maps")
        assert ASAN_LIB in maps, "AddressSanitizer runtime not mapped"

        time.sleep(10)
        assert _alive(device, parent), "Parent process exited"
        assert any(_alive(device, pid) for pid in contents), "No content process alive"

        lines = _app_logcat(device, app_uid)
        for pattern in FAILURE_PATTERNS:
            assert not any(pattern in line for line in lines), (
                f"Found '{pattern}' in logcat"
            )
    except BaseException:
        _dump_logs(device, app_uid, f"launch-{launch}")
        raise
    finally:
        try:
            device.stop_application(PKG)
            _wait_for_app_exit(device, app_uid)
            device.shell_output("input keyevent KEYCODE_HOME")
        except Exception as e:
            print(f"WARNING: failed to stop {PKG}: {e}")


if __name__ == "__main__":
    mozunit.main()
