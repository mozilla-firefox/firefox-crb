"use strict";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

const CONNECTION_COUNT = 20;

function collectSourcePorts(count) {
  const sts = Cc["@mozilla.org/network/socket-transport-service;1"].getService(
    Ci.nsISocketTransportService
  );
  const server = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket
  );
  server.init(-1, true, -1);

  const ports = [];
  const clients = [];
  const accepted = [];

  return new Promise(resolve => {
    server.asyncListen({
      onSocketAccepted(_socket, trans) {
        accepted.push(trans);
        ports.push(trans.getScriptablePeerAddr().port);
        if (ports.length < count) {
          connectNext();
          return;
        }
        for (let t of accepted) {
          t.close(Cr.NS_OK);
        }
        for (let c of clients) {
          c.transport.close(Cr.NS_OK);
        }
        server.close();
        resolve(ports);
      },
      onStopListening() {},
    });

    function connectNext() {
      let transport = sts.createTransport(
        [],
        "127.0.0.1",
        server.port,
        null,
        null
      );
      let output = transport.openOutputStream(0, 0, 0);
      clients.push({ transport, output });
    }

    connectNext();
  });
}

function countSmallDeltas(ports) {
  let small = 0;
  for (let i = 1; i < ports.length; i++) {
    if (Math.abs(ports[i] - ports[i - 1]) <= 10) {
      small++;
    }
  }
  return small;
}

add_task(async function test_randomized_source_ports() {
  Services.prefs.setBoolPref("network.tcp.randomize_source_port", true);
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("network.tcp.randomize_source_port");
  });

  let ports = await collectSourcePorts(CONNECTION_COUNT);
  info(`source ports: ${ports.join(", ")}`);
  Assert.equal(ports.length, CONNECTION_COUNT, "All connections succeeded");
  Assert.equal(
    new Set(ports).size,
    CONNECTION_COUNT,
    "Concurrent connections use distinct source ports"
  );

  let smallDeltas = countSmallDeltas(ports);
  let expectRandom =
    AppConstants.platform == "macosx" ||
    (AppConstants.platform == "win" &&
      parseInt(Services.sysinfo.getProperty("build")) >= 22621);
  if (expectRandom) {
    Assert.less(
      smallDeltas,
      (CONNECTION_COUNT - 1) / 2,
      "Consecutive source ports are not sequential"
    );
  } else {
    info(
      `Source port randomization is up to the OS here; ${smallDeltas} of ${
        CONNECTION_COUNT - 1
      } deltas were small`
    );
  }
});
