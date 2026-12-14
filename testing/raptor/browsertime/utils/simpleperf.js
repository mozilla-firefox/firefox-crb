/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { execFile, execSync, spawn } = require("child_process");
const { once } = require("events");
const { writeFile } = require("fs/promises");
const { join } = require("path");
const { setTimeout: delay } = require("timers/promises");
const { promisify } = require("util");

const adb = promisify(execFile);

async function startChromiumSimpleperf(context, name) {
  const { package: packageName, deviceSerial } = context.options.chrome.android;
  const serialArgs = deviceSerial ? ["-s", deviceSerial] : [];
  const runAdb = async (...args) => {
    const { stdout } = await adb("adb", [...serialArgs, ...args], {
      timeout: 15000,
    });
    return stdout.trim();
  };
  const runAsRoot = command => runAdb("shell", `su - root -c '${command}'`);
  const processList = await runAsRoot("ps -A -o PID,ARGS");
  const processes = processList
    .split("\n")
    .map(line => line.match(/^\s*(\d+)\s+(\S+)/))
    .filter(
      match =>
        match &&
        (match[2] === packageName || match[2].startsWith(`${packageName}:`))
    );
  if (
    !processes.some(match =>
      match[2].startsWith(`${packageName}:sandboxed_process`)
    )
  ) {
    throw new Error(`No Chromium renderer process found for ${packageName}`);
  }
  const pids = processes.map(match => match[1]).join(",");
  const destination = await context.storageManager.createSubDataDir(
    `${name}-${context.index}`
  );
  const directory = await runAdb(
    "shell",
    "mktemp -d /data/local/tmp/raptor-simpleperf.XXXXXX"
  );
  if (!/^\/data\/local\/tmp\/raptor-simpleperf\.\w+$/.test(directory)) {
    throw new Error(
      `Could not create a Simpleperf output directory: ${directory}`
    );
  }
  const recording = `${directory}/perf.data`;
  const binary = `${directory}/simpleperf`;
  try {
    await runAdb(
      "push",
      join(
        context.options.androidSimpleperf,
        "bin",
        "android",
        "arm64",
        "simpleperf"
      ),
      binary
    );
    await runAdb("shell", `chmod 755 ${binary}`);
  } catch (error) {
    await runAdb("shell", `rm -f ${binary}; rmdir ${directory}`).catch(
      cleanupError =>
        context.log.warn(
          `Failed to remove temporary Simpleperf files: ${cleanupError}`
        )
    );
    throw error;
  }
  const recordCommand =
    "echo RAPTOR_SIMPLEPERF_PID=$$; " +
    `exec ${binary} record --log debug -p ${pids} --clockid monotonic ` +
    "--call-graph fp --duration 240 -f 1000 --trace-offcpu -e cpu-clock " +
    `-o ${recording}`;
  const child = spawn(
    "adb",
    [...serialArgs, "shell", `su - root -c '${recordCommand}'`],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  let pid;
  let stdout = "";
  let output = "";
  let exit;
  child.stdout.setEncoding("utf8").on("data", chunk => {
    stdout = (stdout + chunk).slice(-16384);
    pid ??= stdout.match(/RAPTOR_SIMPLEPERF_PID=(\d+)\s/)?.[1];
  });
  child.stderr.setEncoding("utf8").on("data", chunk => {
    output = (output + chunk).slice(-16384);
  });
  child.on("error", error => {
    exit = error.message;
  });
  child.on("close", (code, signal) => {
    exit ??= signal ?? code;
  });
  const cleanup = async () => {
    try {
      if (exit === undefined && pid) {
        await runAsRoot(`kill -INT ${pid} 2>/dev/null || true`);
      }
      if (exit === undefined) {
        child.kill();
      }
      await runAsRoot(`rm -f ${recording} ${binary}; rmdir ${directory}`);
    } catch (error) {
      context.log.warn(`Failed to clean up Chromium Simpleperf: ${error}`);
    }
  };
  try {
    for (let attempt = 0; attempt < 60 && exit === undefined; attempt++) {
      if (
        pid &&
        (output + stdout).includes("command 'record' starts running")
      ) {
        context.log.info(`Simpleperf recording Chromium PIDs ${pids}`);
        return { destination, stop };
      }
      await delay(500);
    }
    throw new Error(
      `Simpleperf did not start (${exit ?? "timeout"}): ${stdout}${output}`
    );
  } catch (error) {
    await cleanup();
    throw error;
  }

  async function stop() {
    try {
      if (exit === undefined) {
        await runAsRoot(`kill -INT ${pid} 2>/dev/null || true`);
      }
      for (let attempt = 0; attempt < 60 && exit === undefined; attempt++) {
        await delay(500);
      }
      if (exit !== 0) {
        throw new Error(
          `Simpleperf did not finish (${exit ?? "timeout"}): ${stdout}${output}`
        );
      }
      await runAsRoot(`chmod 644 ${recording}`);
      await adb(
        "adb",
        [...serialArgs, "pull", recording, join(destination, "perf.data")],
        { timeout: 120000 }
      );
    } finally {
      await cleanup();
    }
  }
}

async function startChromiumTrace(commands, destination) {
  const client = commands.cdp.getRawClient();
  const { Profiler: profiler, Tracing: tracing } = client;
  const traceEvents = [];
  const collect = ({ value }) => {
    for (const event of value) {
      if (
        event.cat?.split(",").includes("blink.user_timing") ||
        event.name === "thread_name" ||
        event.name === "process_name"
      ) {
        traceEvents.push(event);
      }
    }
  };
  await profiler.enable();
  try {
    await profiler.setSamplingInterval({ interval: 500 });
    await profiler.start();
    await tracing.start({
      traceConfig: { includedCategories: ["blink.user_timing"] },
    });
    client.on("Tracing.dataCollected", collect);
  } catch (error) {
    await profiler.disable().catch(() => {});
    throw error;
  }

  return async () => {
    try {
      const [traceCapture, cpuCapture] = await Promise.allSettled([
        Promise.all([
          once(client, "Tracing.tracingComplete", {
            signal: AbortSignal.timeout(30000),
          }),
          tracing.end(),
        ]),
        profiler.stop(),
      ]);
      for (const result of [traceCapture, cpuCapture]) {
        if (result.status === "rejected") {
          throw result.reason;
        }
      }
      const [[completion]] = traceCapture.value;
      if (completion.dataLossOccurred) {
        throw new Error("Chromium UserTiming trace lost data");
      }
      await writeFile(
        join(destination, "chrome-user-timing.json"),
        JSON.stringify({ traceEvents, cpuProfile: cpuCapture.value.profile })
      );
    } finally {
      client.removeListener("Tracing.dataCollected", collect);
      await profiler.disable();
    }
  };
}

async function pullJitMarkerFiles(context, commands, dirname = "") {
  const packageName =
    context.options.browser === "firefox"
      ? context.options.firefox?.android?.package
      : context.options.chrome?.android?.package;
  if (!packageName) {
    context.log.warn("packageName is not defined");
  }
  const filesDir = `/storage/emulated/0/Android/data/${packageName}/files`;
  const destDir = dirname
    ? `${context.storageManager.directory}/${dirname}`
    : `${context.storageManager.directory}`;
  try {
    const timeoutMs = 15000;
    const listing = await commands.android.shell(
      `ls ${filesDir}/jit-*.dump ${filesDir}/marker-*.txt 2>/dev/null`
    );
    for (const file of listing.split("\n").filter(f => f.trim())) {
      const fileName = file.trim().split("/").pop();
      execSync(`adb pull "${file.trim()}" "${destDir}/${fileName}"`, {
        timeout: timeoutMs,
      });
    }
  } catch (e) {
    if (e.signal === "SIGTERM") {
      context.log.error("adb timed out");
    } else {
      context.log.error(`Failed to pull jit/marker files: ${e}`);
    }
  }
}

module.exports = {
  pullJitMarkerFiles,
  startChromiumSimpleperf,
  startChromiumTrace,
};
