/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

add_task(async function test_archiveClearing() {
  await requestFinished(clear());

  const archive = getRelativeFile("storage/ls-archive.sqlite");
  const shadow = getRelativeFile("webappsstore.sqlite");
  if (!archive.parent.exists()) {
    archive.parent.create(Ci.nsIFile.DIRECTORY_TYPE, 0o0755);
  }

  function withConnection(callback) {
    const connection = Services.storage.openDatabase(archive);
    try {
      return callback(connection);
    } finally {
      connection.close();
    }
  }

  withConnection(connection => {
    connection.executeSimpleSQL(
      "CREATE TABLE webappsstore2 " +
        "(originAttributes TEXT, originKey TEXT, scope TEXT, key TEXT, value TEXT)"
    );
    connection.executeSimpleSQL("CREATE TABLE database (version INTEGER)");
    connection.executeSimpleSQL("INSERT INTO database VALUES (4)");
    connection.schemaVersion = 2;
    for (const [attributes, origin, key] of [
      ["", "moc.elpmaxe.:http:80", "origin"],
      ["^userContextId=7", "moc.elpmaxe.:http:80", "prefix"],
      ["^userContextId=7", "gro.elpmaxe.:http:80", "pattern"],
      ["^userContextId=8", "gro.elpmaxe.:http:80", "unrelated"],
    ]) {
      const statement = connection.createStatement(
        "INSERT INTO webappsstore2 VALUES (:attributes, :origin, '', :key, 'value')"
      );
      try {
        statement.params.attributes = attributes;
        statement.params.origin = origin;
        statement.params.key = key;
        statement.execute();
      } finally {
        statement.finalize();
      }
    }
  });

  function checkKeys(expected) {
    const keys = withConnection(connection => {
      const statement = connection.createStatement(
        "SELECT key FROM webappsstore2 ORDER BY key"
      );
      try {
        const result = [];
        while (statement.executeStep()) {
          result.push(statement.row.key);
        }
        return result;
      } finally {
        statement.finalize();
      }
    });
    Assert.deepEqual(
      keys,
      expected,
      "Only matching archive entries are removed"
    );
    ok(!shadow.exists(), "Archive clearing does not create WebAppsStore");
  }

  const principal = getPrincipal("http://example.com");
  await requestFinished(clearOrigin(principal, "default"));
  checkKeys(["pattern", "prefix", "unrelated"]);

  withConnection(connection => {
    connection.executeSimpleSQL(
      "CREATE TRIGGER fail_delete AFTER DELETE ON webappsstore2 " +
        "BEGIN SELECT RAISE(FAIL, 'failed archive deletion'); END"
    );
  });

  await requestFinished(clearOriginsByPrefix(principal, "default"));
  checkKeys(["pattern", "prefix", "unrelated"]);

  withConnection(connection => {
    connection.executeSimpleSQL("DROP TRIGGER fail_delete");
  });

  await requestFinished(clearOriginsByPrefix(principal, "default"));
  checkKeys(["pattern", "unrelated"]);

  await requestFinished(
    clearOriginsByPattern(JSON.stringify({ userContextId: 7 }))
  );
  checkKeys(["unrelated"]);

  await requestFinished(clear());
  ok(!shadow.exists(), "Clearing everything does not create WebAppsStore");
});
